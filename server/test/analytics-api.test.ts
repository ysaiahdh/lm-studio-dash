/**
 * Manual QA (not automated): verify power_platform_watts / power_cpu_watts / power_gpu_watts and
 * gpu_fan_speed + gpu_fan_unit on Apple Silicon (macmon + optional powermetrics with sudo).
 * Also verify /api/health lastLmPollTs when LM_POLL_INTERVAL_MS > SAMPLE_INTERVAL_MS,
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

  it("counts distinct threads and avg completion tokens per thread", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(
      `DELETE FROM completion_observations WHERE model IN ('vitest-sum-thread-a','vitest-sum-thread-b')`
    ).run();
    const ts = Date.now();
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(ts, "vitest-sum-thread-a", 1, 10, 11, 2, 1, 200, "/v1/chat/completions", "vitest-sum-conv-a");
    ins.run(ts, "vitest-sum-thread-b", 1, 20, 21, 2, 1, 200, "/v1/chat/completions", "vitest-sum-conv-b");
    const from = ts - 1;
    const to = ts + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-sum-thread-a,vitest-sum-thread-b`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      n: number;
      completion_tokens: number;
      unique_conversations: number;
      n_with_thread_id: number;
      avg_completion_tokens_per_thread: number | null;
    };
    expect(body.n).toBeGreaterThanOrEqual(2);
    expect(body.unique_conversations).toBeGreaterThanOrEqual(2);
    expect(body.n_with_thread_id).toBeGreaterThanOrEqual(2);
    expect(body.avg_completion_tokens_per_thread).toBeCloseTo(15, 5);
  });

  it("counts distinct LM Studio session ids and avg completion per session", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-lm-sess-model'`).run();
    const ts = Date.now() + 100;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(ts, "vitest-lm-sess-model", 1, 4, 5, 1, 1, 200, "/v1/x", null, "resp-shared-1");
    ins.run(ts, "vitest-lm-sess-model", 1, 8, 9, 1, 1, 200, "/v1/x", null, "resp-shared-1");
    const from = ts - 1;
    const to = ts + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-lm-sess-model`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      n: number;
      unique_lm_studio_sessions: number;
      n_with_lm_studio_session_id: number;
      avg_completion_tokens_per_lm_session: number | null;
    };
    expect(body.n).toBe(2);
    expect(body.unique_lm_studio_sessions).toBe(1);
    expect(body.n_with_lm_studio_session_id).toBe(2);
    expect(body.avg_completion_tokens_per_lm_session).toBeCloseTo(12, 5);
  });
});

describe("GET /api/analytics/calendar", () => {
  it("returns 400 when to <= from", async () => {
    const t = Date.now();
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/calendar?from=${t}&to=${t - 1}`,
    });
    expect(res.statusCode).toBe(400);
  });

  it("aggregates runs, distinct conversations, and distinct models per hour×dow", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(
      `DELETE FROM completion_observations WHERE path LIKE '/vitest-cal-iso/%'`
    ).run();
    const ts = Date.now();
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const p = "/vitest-cal-iso/chat";
    ins.run(ts, "vitest-cal-m1", 1, 5, 6, 1, 1, 200, p, "vitest-cal-conv-1", "chatcmpl-iso-a");
    ins.run(ts, "vitest-cal-m2", 1, 7, 8, 1, 1, 200, p, "vitest-cal-conv-1", "chatcmpl-iso-a");
    ins.run(ts, "vitest-cal-m2", 1, 3, 4, 1, 1, 200, p, "vitest-cal-conv-1", "chatcmpl-iso-b");
    const from = ts - 1;
    const to = ts + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/calendar?from=${from}&to=${to}&pathPrefix=${encodeURIComponent("/vitest-cal-iso")}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: {
        n: number;
        uniq_conversations: number;
        uniq_models: number;
        completion_tokens: number;
        uniq_lm_studio_sessions: number;
      }[];
    };
    const hit = body.rows.find((r) => r.n >= 3);
    expect(hit).toBeDefined();
    expect(hit!.uniq_conversations).toBe(1);
    expect(hit!.uniq_models).toBe(2);
    expect(hit!.uniq_lm_studio_sessions).toBe(2);
    expect(hit!.completion_tokens).toBe(15);
  });

  it("applies pathPrefix and models filters like other analytics routes", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    const ts = Date.now() + 7; // offset ms so row is distinct from parallel test inserts in same file run
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(ts, "vitest-cal-filter-model", 1, 1, 2, 1, 1, 200, "/v1/chat/completions", "cf-1");
    ins.run(ts, "vitest-cal-filter-model", 1, 1, 2, 1, 1, 200, "/other/path", "cf-2");
    const from = ts - 1;
    const to = ts + 1;
    const sumN = (rows: { n: number }[]) => rows.reduce((a, r) => a + r.n, 0);
    const all = await app.inject({
      method: "GET",
      url: `/api/analytics/calendar?from=${from}&to=${to}&models=vitest-cal-filter-model`,
    });
    const filtered = await app.inject({
      method: "GET",
      url: `/api/analytics/calendar?from=${from}&to=${to}&models=vitest-cal-filter-model&pathPrefix=/v1`,
    });
    expect(all.statusCode).toBe(200);
    expect(filtered.statusCode).toBe(200);
    const allRows = JSON.parse(all.body) as { rows: { n: number }[] };
    const filRows = JSON.parse(filtered.body) as { rows: { n: number }[] };
    expect(sumN(allRows.rows)).toBe(2);
    expect(sumN(filRows.rows)).toBe(1);
  });
});

describe("GET /api/analytics/daily", () => {
  it("groups prompt and completion tokens by calendar day", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-daily-model'`).run();
    const dayMs = 86_400_000;
    const t0 = Date.UTC(2024, 5, 10, 12, 0, 0, 0);
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path)
       VALUES (?, 'vitest-daily-model', 10, 20, 30, 1, 1, 200, '/v1')`
    );
    ins.run(t0);
    ins.run(t0 + 3_600_000);
    ins.run(t0 + dayMs);
    const from = t0 - 1;
    const to = t0 + dayMs + 86_400_000;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/daily?from=${from}&to=${to}&models=vitest-daily-model`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: { day: string; n: number; prompt_tokens: number; completion_tokens: number }[];
    };
    expect(body.rows.length).toBeGreaterThanOrEqual(2);
    const june10 = body.rows.find((r) => r.day === "2024-06-10");
    const june11 = body.rows.find((r) => r.day === "2024-06-11");
    expect(june10?.n).toBe(2);
    expect(june10?.prompt_tokens).toBe(20);
    expect(june10?.completion_tokens).toBe(40);
    expect(june11?.n).toBe(1);
  });
});

describe("GET /api/analytics/timeseries throughputModel", () => {
  it("filters series to a single model when throughputModel is set", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    const ts = Date.now() + 50_000;
    db.prepare(`DELETE FROM completion_observations WHERE model LIKE 'vitest-ts-m%'`).run();
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path)
       VALUES (?, ?, 1, 2, 3, 1, 1, 200, '/v1')`
    );
    ins.run(ts, "vitest-ts-m-a");
    ins.run(ts, "vitest-ts-m-b");
    const from = ts - 1;
    const to = ts + 1;
    const all = await app.inject({
      method: "GET",
      url: `/api/analytics/timeseries?from=${from}&to=${to}&maxPoints=50&models=vitest-ts-m-a,vitest-ts-m-b`,
    });
    const one = await app.inject({
      method: "GET",
      url: `/api/analytics/timeseries?from=${from}&to=${to}&maxPoints=50&models=vitest-ts-m-a,vitest-ts-m-b&throughputModel=vitest-ts-m-a`,
    });
    expect(all.statusCode).toBe(200);
    expect(one.statusCode).toBe(200);
    const allRows = JSON.parse(all.body) as { rows: { observation_n: number }[] };
    const oneRows = JSON.parse(one.body) as { rows: { observation_n: number }[]; throughputModel: string | null };
    const sumN = (rows: { observation_n: number }[]) => rows.reduce((a, r) => a + r.observation_n, 0);
    expect(sumN(allRows.rows)).toBe(2);
    expect(sumN(oneRows.rows)).toBe(1);
    expect(oneRows.throughputModel).toBe("vitest-ts-m-a");
  });
});

describe("GET /api/analytics/leaderboards extended", () => {
  it("returns prompt and total token leaderboards", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model LIKE 'vitest-lb-%'`).run();
    const ts = Date.now() + 60_000;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path)
       VALUES (?, ?, ?, ?, ?, 1, 1, 200, '/v1')`
    );
    ins.run(ts, "vitest-lb-a", 100, 1, 101);
    ins.run(ts, "vitest-lb-b", 1, 200, 201);
    const from = ts - 1;
    const to = ts + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/leaderboards?from=${from}&to=${to}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      topByPromptTokens: { model: string; prompt_tokens: number }[];
      topByTotalTokens: { model: string; total_tokens: number }[];
      topByCompletionTokens: { model: string; completion_tokens: number }[];
    };
    const pa = body.topByPromptTokens.find((r) => r.model === "vitest-lb-a");
    const tb = body.topByTotalTokens.find((r) => r.model === "vitest-lb-b");
    expect(pa?.prompt_tokens).toBe(100);
    expect(tb?.total_tokens).toBe(201);
    expect(body.topByCompletionTokens[0]?.model).toBe("vitest-lb-b");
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
