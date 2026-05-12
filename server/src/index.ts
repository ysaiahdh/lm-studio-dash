import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { env } from "./env.js";
import { getDb } from "./db/index.js";
import { registerApiRoutes } from "./routes/api.js";
import { startSampler } from "./metricsSampler.js";
import { startLmProxy } from "./proxy.js";
import { getListenHost, setRuntimeListenHost } from "./serverPrefs.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function main(): Promise<void> {
  getDb();

  const app = Fastify({ logger: true });

  await app.register(cors, {
    origin: env.CORS_ORIGIN === "*" ? true : env.CORS_ORIGIN.split(","),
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
  await app.listen({ port: env.PORT, host: listenHost });

  const sampler = startSampler();

  let proxyServer: ReturnType<typeof startLmProxy> | null = null;
  if (env.PROXY_ENABLED) {
    proxyServer = startLmProxy();
  }

  const shutdown = () => {
    clearInterval(sampler);
    proxyServer?.close();
    void app.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
