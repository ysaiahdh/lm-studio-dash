import http from "node:http";
import https from "node:https";
import { URL } from "node:url";
import { env } from "./env.js";
import { getDb, insertCompletion, insertEvent } from "./db/index.js";
import { recordCompletionFromSseBuffer, pickLmStudioSessionId } from "./sseCompletion.js";
import { getListenHost, getRuntimeListenHost } from "./serverPrefs.js";
import { noteSseDataLine } from "./liveActivity.js";
import { isLmCompletionPath } from "./lmCompletionPath.js";

function insertProxyHttpError(fields: Record<string, unknown>): void {
  insertEvent(getDb(), "http_error", { proxy: true, ...fields });
}

function endBadGateway(clientRes: http.ServerResponse): void {
  if (!clientRes.headersSent) {
    clientRes.writeHead(502);
  }
  clientRes.end("Bad gateway");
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

function tryRecordCompletion(
  path: string,
  statusCode: number,
  bodyText: string,
  viaProxy: boolean
): void {
  if (statusCode < 200 || statusCode >= 300) {
    if (isLmCompletionPath(path)) {
      insertProxyHttpError({
        path,
        status: statusCode,
        snippet: bodyText.slice(0, 500),
      });
    }
    return;
  }
  if (!isLmCompletionPath(path)) {
    return;
  }
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(bodyText) as Record<string, unknown>;
  } catch {
    return;
  }
  const usage = (json.usage ?? {}) as Record<string, unknown>;
  const stats = (json.stats ?? {}) as Record<string, unknown>;
  const model = typeof json.model === "string" ? json.model : undefined;
  const lmSid = pickLmStudioSessionId(json);
  insertCompletion(getDb(), {
    model,
    prompt_tokens:
      typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
    completion_tokens:
      typeof usage.completion_tokens === "number"
        ? usage.completion_tokens
        : undefined,
    total_tokens:
      typeof usage.total_tokens === "number" ? usage.total_tokens : undefined,
    tps:
      typeof stats.tokens_per_second === "number"
        ? stats.tokens_per_second
        : undefined,
    via_proxy: viaProxy,
    status_code: statusCode,
    path,
    lm_studio_session_id: lmSid ?? undefined,
  });
}

export function startLmProxy(listenPortOverride?: number): http.Server {
  const target = new URL(env.LM_BASE_URL);
  const agent = pickAgent(target);

  const server = http.createServer((clientReq, clientRes) => {
    const url = new URL(clientReq.url || "/", `http://localhost`);
    const pathWithQuery = url.pathname + (url.search || "");
    const headers: http.OutgoingHttpHeaders = { ...clientReq.headers };
    delete headers["host"];
    headers.host = target.host;

    const opts: http.RequestOptions = {
      protocol: target.protocol,
      hostname: target.hostname,
      port: target.port || (target.protocol === "https:" ? 443 : 80),
      method: clientReq.method,
      path: pathWithQuery,
      headers,
    };

    const upstreamReq = agent.request(opts, (upstreamRes) => {
      const status = upstreamRes.statusCode ?? 502;
      const outHeaders = stripHopByHop(upstreamRes.headers);
      const contentType = String(upstreamRes.headers["content-type"] || "");
      const isSse = contentType.includes("text/event-stream");

      if (isSse) {
        const streamT0 = Date.now();
        let buf = "";
        let lineCarry = "";
        clientRes.writeHead(status, outHeaders);
        upstreamRes.on("data", (c: Buffer) => {
          const chunk = c.toString("utf8");
          const s = lineCarry + chunk;
          const parts = s.split("\n");
          lineCarry = parts.pop() ?? "";
          for (const line of parts) {
            if (line.startsWith("data: ")) noteSseDataLine(pathWithQuery, line);
          }
          buf += chunk;
          clientRes.write(c);
        });
        upstreamRes.on("end", () => {
          if (lineCarry.startsWith("data: ")) noteSseDataLine(pathWithQuery, lineCarry);
          recordCompletionFromSseBuffer(buf, pathWithQuery, status, true, null, Date.now() - streamT0);
          clientRes.end();
        });
      } else {
        const chunks: Buffer[] = [];
        upstreamRes.on("data", (c: Buffer) => chunks.push(c));
        upstreamRes.on("end", () => {
          const body = Buffer.concat(chunks).toString("utf8");
          tryRecordCompletion(pathWithQuery, status, body, true);
          clientRes.writeHead(status, outHeaders);
          clientRes.end(body);
        });
      }

      upstreamRes.on("error", (err) => {
        insertProxyHttpError({ message: err.message });
        endBadGateway(clientRes);
      });
    });

    upstreamReq.on("error", (err) => {
      insertProxyHttpError({ upstream: true, message: err.message });
      endBadGateway(clientRes);
    });

    clientReq.pipe(upstreamReq);
  });

  const port = listenPortOverride ?? env.PROXY_PORT ?? 8788;
  const bindHost = getRuntimeListenHost() ?? getListenHost();
  server.listen(port, bindHost, () => {
    console.log(
      `LM proxy listening on http://${bindHost}:${port} -> ${env.LM_BASE_URL}`
    );
  });

  return server;
}
