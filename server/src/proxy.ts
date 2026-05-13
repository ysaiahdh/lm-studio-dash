import http from "node:http";
import https from "node:https";
import { URL } from "node:url";
import type { FastifyBaseLogger } from "fastify";
import { env } from "./env.js";
import {
  effectiveProxyNonSseRecordMaxBytes,
  effectiveProxySseLineCarryMaxChars,
} from "./effectiveAdvanced.js";
import { getDb, insertCompletion, insertEvent } from "./db/index.js";
import { enqueueCompletionWrite } from "./completionWriteQueue.js";
import {
  recordCompletionFromSseRollup,
  pickLmStudioSessionId,
  consumeSseUtf8ForFirstStreamedToken,
  extractPromptCachedTokensFromUsage,
  emptySseRollupState,
  ingestSseDataLineIntoRollup,
  type SseLineCarry,
} from "./sseCompletion.js";
import { getListenHost, getRuntimeListenHost } from "./serverPrefs.js";
import { noteSseDataLine } from "./liveActivity.js";
import { isLmCompletionPath } from "./lmCompletionPath.js";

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
  const promptCached = extractPromptCachedTokensFromUsage(usage);
  enqueueCompletionWrite(() => {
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
      prompt_cached_tokens: promptCached,
    });
  });
}

export function startLmProxy(
  listenPortOverride?: number,
  log?: FastifyBaseLogger,
): http.Server {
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
      let sseAborted = false;

      if (isSse) {
        const streamT0 = Date.now();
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
            noteSseDataLine(pathWithQuery, line, activityLineOrdinal);
            activityLineOrdinal += 1;
            ingestSseDataLineIntoRollup(line, rollup);
          }
        };

        const finalizeSse = (): void => {
          if (sseFinalized || sseAborted) return;
          sseFinalized = true;
          if (isLmCompletionPath(pathWithQuery) && lineCarry.startsWith("data: ")) {
            noteSseDataLine(pathWithQuery, lineCarry, activityLineOrdinal);
            activityLineOrdinal += 1;
            ingestSseDataLineIntoRollup(lineCarry, rollup);
          }
          clientRes.end();
          const elapsed = Date.now() - streamT0;
          recordCompletionFromSseRollup(
            rollup,
            pathWithQuery,
            status,
            true,
            null,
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
          flushUtf8Lines(chunkUtf8);
          const ok = clientRes.write(c);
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
          enqueueCompletionWrite(() => tryRecordCompletion(pathWithQuery, status, body, true));
        });
      }

      upstreamRes.on("error", (err) => {
        insertProxyHttpError({ message: err.message });
        if (isSse) {
          sseAborted = true;
        }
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
