import type { FastifyRequest } from "fastify";
import { env } from "./env.js";

function extractKey(req: FastifyRequest): string | undefined {
  const header = req.headers["x-api-key"];
  if (typeof header === "string" && header.length > 0) return header;
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice("Bearer ".length).trim();
  return undefined;
}

export function assertReadAuth(req: FastifyRequest): void {
  if (!env.REQUIRE_API_KEY_FOR_READS) return;
  assertApiKey(req);
}

export function assertWriteAuth(req: FastifyRequest): void {
  if (!env.API_KEY || env.API_KEY.length === 0) {
    const err = new Error(
      "API_KEY is not set. Set API_KEY in the environment to allow model and server changes."
    );
    (err as { statusCode?: number }).statusCode = 503;
    throw err;
  }
  assertApiKey(req);
}

export function assertApiKey(req: FastifyRequest): void {
  const key = extractKey(req);
  if (!key || key !== env.API_KEY) {
    const err = new Error("Unauthorized");
    (err as { statusCode?: number }).statusCode = 401;
    throw err;
  }
}
