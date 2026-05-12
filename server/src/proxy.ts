import http from "node:http";
import https from "node:https";
import { URL } from "node:url";
import { env } from "./env.js";
import { getDb, insertCompletion, insertEvent } from "./db/index.js";
import { getListenHost, getRuntimeListenHost } from "./serverPrefs.js";
import { noteSseDataLine } from "./liveActivity.js";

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
    if (
      path.includes("chat/completions") ||
      path.includes("/completions")
    ) {
      insertEvent(getDb(), "http_error", {
        proxy: true,
        path,
        status: statusCode,
        snippet: bodyText.slice(0, 500),
      });
    }
    return;
  }
  if (!path.includes("chat/completions") && !path.includes("/completions")) {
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
  });
}

function parseSseUsage(buffer: string, path: string, statusCode: number): void {
  const lines = buffer.split("\n");
  let lastData: string | null = null;
  for (const line of lines) {
    if (line.startsWith("data: ")) {
      const payload = line.slice(6).trim();
      if (payload && payload !== "[DONE]") {
        lastData = payload;
      }
    }
  }
  if (!lastData) return;
  try {
    const chunk = JSON.parse(lastData) as Record<string, unknown>;
    const usage = chunk.usage as Record<string, unknown> | undefined;
    if (usage && typeof usage.total_tokens === "number") {
      const stats = (chunk.stats ?? {}) as Record<string, unknown>;
      const model = typeof chunk.model === "string" ? chunk.model : undefined;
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
        via_proxy: true,
        status_code: statusCode,
        path,
      });
    }
  } catch {
    /* ignore */
  }
}

export function startLmProxy(): http.Server {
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
        let buf = "";
        let lineCarry = "";
        clientRes.writeHead(status, outHeaders);
        upstreamRes.on("data", (c: Buffer) => {
          const s = lineCarry + c.toString("utf8");
          const parts = s.split("\n");
          lineCarry = parts.pop() ?? "";
          for (const line of parts) {
            if (line.startsWith("data: ")) noteSseDataLine(pathWithQuery, line);
          }
          buf += c.toString("utf8");
          clientRes.write(c);
        });
        upstreamRes.on("end", () => {
          if (lineCarry.startsWith("data: ")) noteSseDataLine(pathWithQuery, lineCarry);
          parseSseUsage(buf, pathWithQuery, status);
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
        insertEvent(getDb(), "http_error", {
          proxy: true,
          message: err.message,
        });
        if (!clientRes.headersSent) {
          clientRes.writeHead(502);
        }
        clientRes.end("Bad gateway");
      });
    });

    upstreamReq.on("error", (err) => {
      insertEvent(getDb(), "http_error", {
        proxy: true,
        upstream: true,
        message: err.message,
      });
      if (!clientRes.headersSent) {
        clientRes.writeHead(502);
      }
      clientRes.end("Bad gateway");
    });

    clientReq.pipe(upstreamReq);
  });

  const port = env.PROXY_PORT ?? 8788;
  const bindHost = getRuntimeListenHost() ?? getListenHost();
  server.listen(port, bindHost, () => {
    console.log(
      `LM proxy listening on http://${bindHost}:${port} -> ${env.LM_BASE_URL}`
    );
  });

  return server;
}
