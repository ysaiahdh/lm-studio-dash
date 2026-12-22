import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { env } from "./env.js";
import { getDb } from "./db/index.js";
import { registerApiRoutes } from "./routes/api.js";
import { maybeInjectTrustedLocalApiKey } from "./auth.js";
import { setSamplerLogger, startSampler, stopSampler } from "./metricsSampler.js";
import { closeLmProxy, setProxyLogger, startProxyIfEnabled } from "./proxyRuntime.js";
import { getListenHost, setRuntimeListenHost } from "./serverPrefs.js";
import { createDashboardLogDestination, fastifyLoggerOptions } from "./logging.js";
import { stopLmsCacheLogIngest, syncCacheLogIngestWithEffective } from "./lmsCacheLogIngest.js";
import {
  stopLmsModelCompletionLogIngest,
  syncModelCompletionLogIngestWithEffective,
} from "./lmsModelCompletionLogIngest.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  getDb();

  const logDest = createDashboardLogDestination(env.LOG_FILE);
  const app = Fastify({
    logger: fastifyLoggerOptions(logDest.stream, env.LOG_LEVEL),
    requestIdHeader: "x-request-id",
    genReqId: (req) => {
      const raw = req.headers["x-request-id"];
      const fromHeader =
        typeof raw === "string"
          ? raw
          : Array.isArray(raw)
            ? raw[0]
            : undefined;
      return fromHeader && fromHeader.length > 0 ? fromHeader : randomUUID();
    },
    disableRequestLogging: false,
  });

  const corsOrigins = env.CORS_ORIGIN.split(",")
    .map((o) => o.trim())
    .filter((o) => o.length > 0);
  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : corsOrigins,
  });

  app.addHook("onRequest", async (req) => {
    if (req.url.startsWith("/api")) maybeInjectTrustedLocalApiKey(req);
    req.log.debug(
      { reqId: req.id, method: req.method, url: req.url },
      "request received",
    );
  });

  app.setErrorHandler((err, req, reply) => {
    const e = err as Error & { statusCode?: number };
    const status =
      typeof e.statusCode === "number" ? e.statusCode : 500;
    if (status >= 500) req.log.error({ err, status }, "request failed");
    else req.log.warn({ err: e.message, status }, "request rejected");
    reply.code(status).send({ error: e.message });
  });

  await registerApiRoutes(app);

  const clientDist = path.join(__dirname, "../../client/dist");
  if (fs.existsSync(clientDist)) {
    await app.register(fastifyStatic, {
      root: clientDist,
      prefix: "/",
    });

    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && !req.url.startsWith("/api")) {
        return reply.sendFile("index.html");
      }
      return reply.code(404).send({ error: "Not found" });
    });
  }

  const listenHost = getListenHost();
  setRuntimeListenHost(listenHost);
  try {
    await app.listen({ port: env.PORT, host: listenHost });
    app.log.info(
      { port: env.PORT, host: listenHost, logLevel: env.LOG_LEVEL, logFile: env.LOG_FILE ?? null },
      "server listening",
    );
  } catch (err: unknown) {
    const e = err as NodeJS.ErrnoException;
    if (e?.code === "EADDRINUSE") {
      console.error(
        `[lm-dash] Port ${env.PORT} (${listenHost}) is already in use. ` +
          "Another process (or an old dashboard) owns this port — the UI would show a misleading health check if something else responds on /api/health. " +
          "Free the port, set PORT in .env, or run `make down` if you started via Makefile.",
      );
    }
    throw err;
  }

  setSamplerLogger(app.log);
  setProxyLogger(app.log);
  startSampler();
  startProxyIfEnabled();
  syncCacheLogIngestWithEffective();
  syncModelCompletionLogIngestWithEffective();

  const shutdown = async () => {
    stopSampler();
    stopLmsCacheLogIngest();
    stopLmsModelCompletionLogIngest();
    await closeLmProxy();
    await app.close();
    await logDest.closeFile().catch(() => {});
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
