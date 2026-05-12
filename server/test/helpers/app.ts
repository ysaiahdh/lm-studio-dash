import type { FastifyInstance } from "fastify";

export async function buildTestApp(): Promise<FastifyInstance> {
  const { default: Fastify } = await import("fastify");
  const { registerApiRoutes } = await import("../../src/routes/api.ts");
  const { getDb } = await import("../../src/db/index.ts");
  getDb();
  const app = Fastify({ logger: false });
  await registerApiRoutes(app);
  await app.ready();
  return app;
}
