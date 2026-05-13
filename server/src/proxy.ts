import http from "node:http";
import https from "node:https";
import { URL } from "node:url";
import type { FastifyBaseLogger } from "fastify";
import { env } from "./env.js";
import {
  effectiveProxyNonSseRecordMaxBytes,
  effectiveProxySseLineCarryMaxChars,
  effectiveProxySseDataJsonMaxBytes,
} from "./effectiveAdvanced.js";
import { getDb, insertCompletion, insertEvent } from "./db/index.js";
import { enqueueCompletionWrite } from "./completionWriteQueue.js";
import {
  recordCompletionFromSseRollup,
  pickLmStudioSessionId,
  consumeSseUtf8ForFirstStreamedToken,
  extractPromptCachedTokensFromUsage,
  extractUsageFromSseChunk,
  emptySseRollupState,
  ingestSseChunkIntoRollup,
  type SseLineCarry,
} from "./sseCompletion.js";
import { getListenHost, getRuntimeListenHost } from "./serverPrefs.js";
import { noteSseDataLineFromChunk } from "./liveActivity.js";
import { isLmCompletionPath } from "./lmCompletionPath.js";
import {
  prepareProxyCompletionJsonBody,
  shouldInjectStreamUsageForProxyRequest,
  PROXY_COMPLETION_JSON_BODY_MAX_BYTES,
  stripProxyConversationIdHeader,
  effectiveProxyConversationIdForInsert,
} from "./proxyCompletionBody.js";

/** Max complete SSE lines processed per upstream `data` event (pathological newline flood guard). */
const SSE_LINES_PER_DATA_EVENT_CAP = 8000;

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

function tryRecordCompletion(
  path: string,
  statusCode: number,
  bodyText: string,
  viaProxy: boolean,
  explicitConversationId: string | null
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
  const parsed = extractUsageFromSseChunk(json);
  if (!parsed) return;
  const usageRoot = json.usage;
  const usageRootRec =
    usageRoot && typeof usageRoot === "object" ? (usageRoot as Record<string, unknown>) : null;
  const resp = json.response;
  const usageNested =
    resp && typeof resp === "object" ? ((resp as Record<string, unknown>).usage ?? null) : null;
  const usageNestedRec =
    usageNested && typeof usageNested === "object" ? (usageNested as Record<string, unknown>) : null;
  const lmSid = pickLmStudioSessionId(json);
  const promptCached =
    (usageRootRec ? extractPromptCachedTokensFromUsage(usageRootRec) : null) ??
    (usageNestedRec ? extractPromptCachedTokensFromUsage(usageNestedRec) : null) ??
    parsed.prompt_cached_tokens ??
    undefined;
  enqueueCompletionWrite(() => {
    insertCompletion(getDb(), {
      model: parsed.model,
      prompt_tokens: parsed.prompt_tokens,
      completion_tokens: parsed.completion_tokens,
      total_tokens: parsed.total_tokens,
      tps: parsed.tps,
      via_proxy: viaProxy,
      status_code: statusCode,
      path,
      conversation_id: effectiveProxyConversationIdForInsert(
        viaProxy,
        explicitConversationId,
        lmSid ?? null
      ),
      lm_studio_session_id: lmSid ?? undefined,
      prompt_cached_tokens: promptCached,
    });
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

export function startLmProxy(
  listenPortOverride?: number,
  log?: FastifyBaseLogger
): http.Server {
  const target = new URL(env.LM_BASE_URL);
  const agent = pickAgent(target);

  const server = http.createServer((clientReq, clientRes) => {
    const url = new URL(clientReq.url || "/", `http://localhost`);
    const pathWithQuery = url.pathname + (url.search || "");
    const method = clientReq.method || "GET";
    const contentType = String(clientReq.headers["content-type"] || "");

    const baseHeaders = stripHopByHop(clientReq.headers);
    delete baseHeaders["host"];
    baseHeaders.host = target.host;
    const { headers: fwdHeaders, conversationId: headerConversationId } =
      stripProxyConversationIdHeader(baseHeaders);

    const startUpstream = (
      outgoingHeaders: http.OutgoingHttpHeaders,
      body: Buffer | null,
      explicitConversationId: string | null
    ): void => {
      const attachUpstreamHandlers = (upstreamRes: http.IncomingMessage): void => {
      const status = upstreamRes.statusCode ?? 502;
      const outHeaders = stripHopByHop(upstreamRes.headers);
      const contentTypeRes = String(upstreamRes.headers["content-type"] || "");
      const isSse = contentTypeRes.includes("text/event-stream");
      let sseAborted = false;

      if (isSse) {
        const streamT0 = Date.now();
        const maxSseDataJsonBytes = effectiveProxySseDataJsonMaxBytes();
        const ttftCarry: SseLineCarry = { buf: "" };
        let firstTokenRelMs: number | null = null;
        const rollup = emptySseRollupState();
        let lineCarry = "";
        let activityLineOrdinal = 0;
        let sseFinalized = false;
        let clientAwaitingDrain = false;

        const onClientDrain = (): void => {
          clientAwaitingDrain = false;
          upstreamRes.resume();
        };

        const flushUtf8Lines = (utf8: string): void => {
          lineCarry += utf8;
          const maxCarry = effectiveProxySseLineCarryMaxChars();
          if (lineCarry.length > maxCarry) {
            lineCarry = lineCarry.slice(-maxCarry);
          }
          const parts = lineCarry.split("\n");
          lineCarry = parts.pop() ?? "";
          let complete = parts;
          if (complete.length > SSE_LINES_PER_DATA_EVENT_CAP) {
            const overflow = complete.slice(SSE_LINES_PER_DATA_EVENT_CAP);
            complete = complete.slice(0, SSE_LINES_PER_DATA_EVENT_CAP);
            lineCarry = overflow.join("\n") + "\n" + lineCarry;
          }
          if (!isLmCompletionPath(pathWithQuery)) return;
          for (const line of complete) {
            if (!line.startsWith("data: ")) continue;
            const payload = line.slice(6).trim().replace(/\r$/, "");
            if (!payload || payload === "[DONE]") {
              activityLineOrdinal += 1;
              continue;
            }
            if (Buffer.byteLength(payload, "utf8") > maxSseDataJsonBytes) {
              activityLineOrdinal += 1;
              continue;
            }
            let chunk: Record<string, unknown>;
            try {
              chunk = JSON.parse(payload) as Record<string, unknown>;
            } catch {
              activityLineOrdinal += 1;
              continue;
            }
            noteSseDataLineFromChunk(pathWithQuery, chunk, activityLineOrdinal);
            ingestSseChunkIntoRollup(chunk, rollup);
            activityLineOrdinal += 1;
          }
        };

        const finalizeSse = (): void => {
          if (sseFinalized || sseAborted) return;
          sseFinalized = true;
          if (isLmCompletionPath(pathWithQuery) && lineCarry.startsWith("data: ")) {
            const payload = lineCarry.slice(6).trim().replace(/\r$/, "");
            if (payload && payload !== "[DONE]") {
              if (Buffer.byteLength(payload, "utf8") <= maxSseDataJsonBytes) {
                try {
                  const chunk = JSON.parse(payload) as Record<string, unknown>;
                  noteSseDataLineFromChunk(pathWithQuery, chunk, activityLineOrdinal);
                  ingestSseChunkIntoRollup(chunk, rollup);
                } catch {
                  /* ignore */
                }
              }
            }
            activityLineOrdinal += 1;
          }
          clientRes.end();
          const elapsed = Date.now() - streamT0;
          recordCompletionFromSseRollup(
            rollup,
            pathWithQuery,
            status,
            true,
            explicitConversationId,
            elapsed,
            firstTokenRelMs
          );
        };

        clientRes.writeHead(status, outHeaders);
        upstreamRes.on("data", (c: Buffer) => {
          if (sseAborted) return;
          const chunkUtf8 = c.toString("utf8");
          if (
            firstTokenRelMs == null &&
            consumeSseUtf8ForFirstStreamedToken(ttftCarry, chunkUtf8)
          ) {
            firstTokenRelMs = Date.now() - streamT0;
          }
          const ok = clientRes.write(c);
          flushUtf8Lines(chunkUtf8);
          if (!ok && !clientAwaitingDrain) {
            clientAwaitingDrain = true;
            upstreamRes.pause();
            clientRes.once("drain", onClientDrain);
          }
        });
        upstreamRes.on("end", () => {
          finalizeSse();
        });
      } else {
        const recordChunks: Buffer[] = [];
        let recordBytes = 0;
        const maxRec = effectiveProxyNonSseRecordMaxBytes();
        let headersSent = false;
        const sendHead = (): void => {
          if (headersSent) return;
          headersSent = true;
          clientRes.writeHead(status, outHeaders);
        };
        upstreamRes.on("data", (c: Buffer) => {
          sendHead();
          clientRes.write(c);
          if (isLmCompletionPath(pathWithQuery) && recordBytes < maxRec) {
            const room = maxRec - recordBytes;
            if (room <= 0) return;
            const take = Math.min(c.length, room);
            recordBytes += take;
            recordChunks.push(take === c.length ? c : c.subarray(0, take));
          }
        });
        upstreamRes.on("end", () => {
          sendHead();
          clientRes.end();
          const body = Buffer.concat(recordChunks).toString("utf8");
          enqueueCompletionWrite(() =>
            tryRecordCompletion(pathWithQuery, status, body, true, explicitConversationId)
          );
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
          const explicitConversationId = headerConversationId ?? prep.bodyConversationId;
          const out = Buffer.from(prep.upstreamBodyUtf8, "utf8");
          const h: http.OutgoingHttpHeaders = { ...fwdHeaders };
          delete h["transfer-encoding"];
          h["content-length"] = String(out.length);
          startUpstream(h, out, explicitConversationId);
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

    startUpstream(fwdHeaders, null, headerConversationId);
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
