import http from "node:http";
import https from "node:https";
import { URL } from "node:url";
import type { FastifyBaseLogger } from "fastify";
import { env } from "./env.js";
import { getDb, insertEvent } from "./db/index.js";
import { getListenHost, getRuntimeListenHost, loadServerPrefs } from "./serverPrefs.js";
import { effectiveLmApiToken } from "./runtimeSettings.js";
import {
  checkProxyInboundAuth,
  PROXY_INBOUND_KEY_HEADER,
} from "./proxyInboundAuth.js";
import { isLmCompletionPath } from "./lmCompletionPath.js";
import {
  prepareProxyCompletionJsonBody,
  shouldInjectStreamUsageForProxyRequest,
  PROXY_COMPLETION_JSON_BODY_MAX_BYTES,
  stripProxyConversationIdHeader,
} from "./proxyCompletionBody.js";

function insertProxyHttpError(fields: Record<string, unknown>): void {
  setImmediate(() => {
    insertEvent(getDb(), "http_error", { proxy: true, ...fields });
  });
}

function endBadGateway(clientRes: http.ServerResponse): void {
  if (!clientRes.headersSent) {
    clientRes.writeHead(502);
  }
  clientRes.end("Bad gateway");
}

function readClientBodyWithLimit(
  req: http.IncomingMessage,
  maxBytes: number
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on("data", (c: Buffer) => {
      total += c.length;
      if (total > maxBytes) {
        req.destroy();
        reject(Object.assign(new Error("body_too_large"), { code: "BODY_TOO_LARGE" }));
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function pickAgent(url: URL): typeof http | typeof https {
  return url.protocol === "https:" ? https : http;
}

function stripHopByHop(
  headers: http.IncomingHttpHeaders
): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = { ...headers };
  delete out["transfer-encoding"];
  delete out["connection"];
  return out;
}

/**
 * HTTP forwarder to LM Studio: optional request-body rewrite for `stream_options` / usage,
 * streaming response copy with backpressure. Does not write `completion_observations` or
 * live-activity SSE parses (analytics come from `lms log stream` ingest).
 */
export function startLmProxy(
  listenPortOverride?: number,
  log?: FastifyBaseLogger
): http.Server {
  const target = new URL(env.LM_BASE_URL);
  const agent = pickAgent(target);

  const server = http.createServer((clientReq, clientRes) => {
    const runtime = loadServerPrefs().runtime;
    const inbound = checkProxyInboundAuth(clientReq.headers, runtime);
    if (!inbound.ok) {
      if (!clientRes.headersSent) {
        clientRes.writeHead(inbound.status, inbound.headers);
      }
      clientRes.end(inbound.body);
      return;
    }

    const url = new URL(clientReq.url || "/", `http://localhost`);
    const pathWithQuery = url.pathname + (url.search || "");
    const method = clientReq.method || "GET";
    const contentType = String(clientReq.headers["content-type"] || "");

    const baseHeaders = stripHopByHop(clientReq.headers);
    delete baseHeaders["host"];
    delete baseHeaders[PROXY_INBOUND_KEY_HEADER];
    if (inbound.stripClientAuthorization) {
      delete baseHeaders.authorization;
      const lmTok = effectiveLmApiToken();
      if (lmTok) {
        baseHeaders.authorization = `Bearer ${lmTok}`;
      }
    }
    baseHeaders.host = target.host;
    const { headers: fwdHeaders } = stripProxyConversationIdHeader(baseHeaders);

    const startUpstream = (
      outgoingHeaders: http.OutgoingHttpHeaders,
      body: Buffer | null
    ): void => {
      const attachUpstreamHandlers = (upstreamRes: http.IncomingMessage): void => {
        const status = upstreamRes.statusCode ?? 502;
        const outHeaders = stripHopByHop(upstreamRes.headers);
        const contentTypeRes = String(upstreamRes.headers["content-type"] || "");
        const isSse = contentTypeRes.includes("text/event-stream");
        let sseAborted = false;

        if (isSse) {
          let clientAwaitingDrain = false;
          const onClientDrain = (): void => {
            clientAwaitingDrain = false;
            upstreamRes.resume();
          };

          clientRes.writeHead(status, outHeaders);
          upstreamRes.on("data", (c: Buffer) => {
            if (sseAborted) return;
            const ok = clientRes.write(c);
            if (!ok && !clientAwaitingDrain) {
              clientAwaitingDrain = true;
              upstreamRes.pause();
              clientRes.once("drain", onClientDrain);
            }
          });
          upstreamRes.on("end", () => {
            clientRes.end();
          });
        } else {
          let headersSent = false;
          const sendHead = (): void => {
            if (headersSent) return;
            headersSent = true;
            clientRes.writeHead(status, outHeaders);
          };
          upstreamRes.on("data", (c: Buffer) => {
            sendHead();
            clientRes.write(c);
          });
          upstreamRes.on("end", () => {
            sendHead();
            clientRes.end();
            if ((status < 200 || status >= 300) && isLmCompletionPath(pathWithQuery)) {
              insertProxyHttpError({ path: pathWithQuery, status });
            }
          });
        }

        upstreamRes.on("error", (err) => {
          insertProxyHttpError({ message: err.message });
          if (isSse) {
            sseAborted = true;
          }
          endBadGateway(clientRes);
        });
      };

      const opts: http.RequestOptions = {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || (target.protocol === "https:" ? 443 : 80),
        method,
        path: pathWithQuery,
        headers: outgoingHeaders,
      };

      const upstreamReq = agent.request(opts, (upstreamRes) => {
        attachUpstreamHandlers(upstreamRes);
      });

      upstreamReq.on("error", (err) => {
        insertProxyHttpError({ upstream: true, message: err.message });
        endBadGateway(clientRes);
      });

      if (body) {
        upstreamReq.write(body);
        upstreamReq.end();
      } else {
        clientReq.pipe(upstreamReq);
      }
    };

    if (shouldInjectStreamUsageForProxyRequest(method, pathWithQuery, contentType)) {
      void readClientBodyWithLimit(clientReq, PROXY_COMPLETION_JSON_BODY_MAX_BYTES)
        .then((raw) => {
          const prep = prepareProxyCompletionJsonBody(raw.toString("utf8"));
          const out = Buffer.from(prep.upstreamBodyUtf8, "utf8");
          const h: http.OutgoingHttpHeaders = { ...fwdHeaders };
          delete h["transfer-encoding"];
          h["content-length"] = String(out.length);
          startUpstream(h, out);
        })
        .catch((err: NodeJS.ErrnoException & { code?: string }) => {
          if (err?.code === "BODY_TOO_LARGE") {
            if (!clientRes.headersSent) {
              clientRes.writeHead(413, { "content-type": "text/plain; charset=utf-8" });
            }
            clientRes.end("Request body too large for proxy rewrite");
            return;
          }
          insertProxyHttpError({ message: err?.message ?? String(err), phase: "read_body" });
          endBadGateway(clientRes);
        });
      return;
    }

    startUpstream(fwdHeaders, null);
  });

  const port = listenPortOverride ?? env.PROXY_PORT ?? 8788;
  const bindHost = getRuntimeListenHost() ?? getListenHost();
  server.listen(port, bindHost, () => {
    const msg = `LM proxy listening on http://${bindHost}:${port} -> ${env.LM_BASE_URL}`;
    if (log) {
      log.info(
        { bindHost, port, target: env.LM_BASE_URL, evt: "proxy_listen" },
        msg,
      );
    } else {
      console.log(msg);
    }
  });

  return server;
}
