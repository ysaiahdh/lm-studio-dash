import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { env } from "./env.js";
import { getDb } from "./db/index.js";
import { registerApiRoutes } from "./routes/api.js";
import { maybeInjectTrustedLocalApiKey } from "./auth.js";
import { startSampler, stopSampler } from "./metricsSampler.js";
import { closeLmProxy, startProxyIfEnabled } from "./proxyRuntime.js";
import { getListenHost, setRuntimeListenHost } from "./serverPrefs.js";
import { appendDashboardLogChunk } from "./dashboardLogBuffer.js";
import { stopLmsCacheLogIngest, syncCacheLogIngestWithEffective } from "./lmsCacheLogIngest.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function createDashboardLoggerStream(): { write(msg: string): void } {
  return {
    write(msg: string) {
      process.stdout.write(msg);
      appendDashboardLogChunk(msg);
    },
  };
}

async function main(): Promise<void> {
  getDb();

  const app = Fastify({
    logger: { level: "info", stream: createDashboardLoggerStream() },
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN.split(","),
  });

  app.addHook("onRequest", async (req) => {
    if (req.url.startsWith("/api")) maybeInjectTrustedLocalApiKey(req);
  });

  app.setErrorHandler((err, _req, reply) => {
    const e = err as Error & { statusCode?: number };
    const status =
      typeof e.statusCode === "number" ? e.statusCode : 500;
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

  const sampler = startSampler();
  startProxyIfEnabled();
  syncCacheLogIngestWithEffective();

  const shutdown = async () => {
    stopSampler();
    stopLmsCacheLogIngest();
    await closeLmProxy();
    await app.close();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
