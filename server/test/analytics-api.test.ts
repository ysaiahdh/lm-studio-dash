/**
 * Manual QA (not automated): verify power_system_watts / power_cpu_watts / power_gpu_watts and
 * gpu_fan_speed + gpu_fan_unit on Apple Silicon (powermetrics with sudo and/or LM_DASH_HW_METRICS_FILE).
 * Also verify LM_DASH_HW_METRICS_FILE JSON overrides (gpu_util, gpu_fan_speed, gpu_fan_unit),
 * /api/health lastLmPollTs when LM_POLL_INTERVAL_MS > SAMPLE_INTERVAL_MS,
 * and truncated models_json/ps_json rows when responses exceed METRICS_JSON_MAX_CHARS.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp } from "./helpers/app.js";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

afterAll(async () => {
  await app.close();
  const { closeDb } = await import("../src/db/index.ts");
  closeDb();
});

describe("GET /api/analytics/summary", () => {
  it("aggregates completions for the time window", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    insertCompletion(getDb(), {
      model: "vitest-analytics-model",
      prompt_tokens: 3,
      completion_tokens: 9,
      total_tokens: 12,
      tps: 11,
      via_proxy: true,
      status_code: 200,
      path: "/v1/chat/completions",
    });
    const to = Date.now();
    const from = to - 3_600_000;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { n: number; completion_tokens: number };
    expect(body.n).toBeGreaterThanOrEqual(1);
    expect(body.completion_tokens).toBeGreaterThanOrEqual(9);
  });
});

describe("POST /api/models/remove-download", () => {
  it("rejects paths outside the resolved models directory", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/models/remove-download",
      headers: {
        "content-type": "application/json",
        "x-api-key": "vitest-api-key",
      },
      payload: JSON.stringify({ absolutePath: "/tmp" }),
    });
    expect(res.statusCode).toBe(403);
    const body = JSON.parse(res.body) as { error?: string };
    expect(String(body.error ?? "")).toMatch(/outside|models/i);
  });
});
