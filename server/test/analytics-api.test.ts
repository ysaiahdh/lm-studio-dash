/**
 * Manual QA (not automated): verify power_platform_watts / power_cpu_watts / power_gpu_watts and
 * gpu_fan_speed + gpu_fan_unit on Apple Silicon (macmon + optional iSMC / powermetrics with privileges).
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
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "lms_diagnostics/llm.prediction.output",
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
    expect(body).toHaveProperty("lm_log_cache");
    const lc = body.lm_log_cache as { n_events?: number };
    expect(typeof lc?.n_events).toBe("number");
  });

  it("aggregates prompt_cached_tokens for lms_log rows", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-lms-cached'`).run();
    const ts = Date.now() + 800;
    insertCompletion(db, {
      ts,
      model: "vitest-lms-cached",
      prompt_tokens: 100,
      completion_tokens: 10,
      total_tokens: 110,
      tps: 20,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "lms_diagnostics/llm.prediction.output",
      prompt_cached_tokens: 40,
    });
    const from = ts - 1;
    const to = ts + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-lms-cached`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      n: number;
      n_with_api_cached: number;
      sum_api_cached_tokens: number;
    };
    expect(body.n).toBe(1);
    expect(body.n_with_api_cached).toBe(1);
    expect(body.sum_api_cached_tokens).toBe(40);
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-lms-cached'`).run();
  });

  it("ingestChannel=lms_log omits rows with null ingest_channel", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-null-ingest'`).run();
    const ts = Date.now() + 900;
    insertCompletion(db, {
      ts,
      model: "vitest-null-ingest",
      prompt_tokens: 1,
      completion_tokens: 2,
      total_tokens: 3,
      tps: 1,
      via_proxy: true,
      status_code: 200,
      path: "/v1/chat/completions",
    });
    const from = ts - 1;
    const to = ts + 1;
    const lmsOnly = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-null-ingest&ingestChannel=lms_log`,
    });
    const all = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-null-ingest`,
    });
    expect(lmsOnly.statusCode).toBe(200);
    expect(all.statusCode).toBe(200);
    expect((JSON.parse(lmsOnly.body) as { n: number }).n).toBe(0);
    expect((JSON.parse(all.body) as { n: number }).n).toBe(1);
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-null-ingest'`).run();
  });

  it("filters by ingestChannel=lms_log", async () => {
    const { getDb, insertCompletion } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-ingest-ch'`).run();
    const ts = Date.now();
    insertCompletion(db, {
      model: "vitest-ingest-ch",
      prompt_tokens: 1,
      completion_tokens: 100,
      total_tokens: 101,
      tps: 1,
      via_proxy: true,
      status_code: 200,
      path: "/v1/chat/completions",
    });
    insertCompletion(db, {
      model: "vitest-ingest-ch",
      prompt_tokens: 2,
      completion_tokens: 200,
      total_tokens: 202,
      tps: 2,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: 200,
      path: "lms_diagnostics/llm.prediction.output",
    });
    const from = ts - 1;
    const to = ts + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-ingest-ch&ingestChannel=lms_log`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { n: number; completion_tokens: number };
    expect(body.n).toBe(1);
    expect(body.completion_tokens).toBe(200);
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-ingest-ch'`).run();
  });

  it("aggregates lm_log_cache rows in the time window", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    const t = Date.now();
    db.prepare(
      `INSERT INTO cache_log_events (ts, source, model, used_tokens, budget_tokens, lms_timestamp_ms, raw_content)
       VALUES (?, 'server', NULL, 10, 20, ?, 'test')`
    ).run(t, t);
    const from = t - 1;
    const to = t + 1;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      lm_log_cache: { n_events: number; sum_used: number; sum_budget: number };
    };
    expect(body.lm_log_cache.n_events).toBeGreaterThanOrEqual(1);
    expect(body.lm_log_cache.sum_used).toBeGreaterThanOrEqual(10);
    expect(body.lm_log_cache.sum_budget).toBeGreaterThanOrEqual(20);
    db.prepare(`DELETE FROM cache_log_events WHERE raw_content = 'test'`).run();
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
    expect(body.unique_conversations).toBe(1);
  });

  it("treats lm_studio_session_id as conversation bucket when conversation_id is null", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-lm-only-conv'`).run();
    const ts = Date.now() + 300;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id, ingest_channel)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'lms_log')`
    );
    ins.run(ts, "vitest-lm-only-conv", 1, 2, 3, 1, 0, 200, "lms_diagnostics/x", null, "resp-only-a");
    ins.run(ts + 1, "vitest-lm-only-conv", 1, 3, 4, 1, 0, 200, "lms_diagnostics/x", null, "resp-only-b");
    const from = ts - 1;
    const to = ts + 5;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/summary?from=${from}&to=${to}&models=vitest-lm-only-conv&ingestChannel=lms_log`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { unique_conversations: number; n_with_thread_id: number };
    expect(body.unique_conversations).toBe(2);
    expect(body.n_with_thread_id).toBe(2);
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

  it("returns avg_ttft_ms per bucket when TTFT rows exist", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    const ts = Date.now() + 120_000;
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-ts-ttft'`).run();
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, time_to_first_token_ms)
       VALUES (?, 'vitest-ts-ttft', 1, 1, 2, 5, 1, 200, '/v1', ?)`
    );
    ins.run(ts, 100);
    ins.run(ts + 1, 300);
    const from = ts - 1;
    const to = ts + 600;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/timeseries?from=${from}&to=${to}&maxPoints=50&models=vitest-ts-ttft`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: { avg_ttft_ms: number | null; ttft_samples: number }[];
    };
    let ttftRows = 0;
    let weighted = 0;
    for (const r of body.rows) {
      const s = Number(r.ttft_samples) || 0;
      if (s <= 0 || r.avg_ttft_ms == null) continue;
      ttftRows += s;
      weighted += Number(r.avg_ttft_ms) * s;
    }
    expect(ttftRows).toBe(2);
    expect(weighted / ttftRows).toBeCloseTo(200, 3);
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

  it("returns topByAvgTtft ranked by lowest average TTFT", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model LIKE 'vitest-ttft-lb-%'`).run();
    const ts = Date.now() + 900;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, time_to_first_token_ms)
       VALUES (?, ?, 1, 1, 2, 1, 1, 200, '/v1', ?)`
    );
    for (let i = 0; i < 3; i++) ins.run(ts + i, "vitest-ttft-lb-fast", 100 + i * 5);
    for (let i = 0; i < 3; i++) ins.run(ts + 20 + i, "vitest-ttft-lb-slow", 500 + i * 5);
    const from = ts - 1;
    const to = ts + 30;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/leaderboards?from=${from}&to=${to}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      topByAvgTtft: { model: string; avg_ttft_ms: number }[];
    };
    expect(body.topByAvgTtft.length).toBeGreaterThanOrEqual(2);
    expect(body.topByAvgTtft[0]?.model).toBe("vitest-ttft-lb-fast");
    expect(body.topByAvgTtft[1]?.model).toBe("vitest-ttft-lb-slow");
  });
});

describe("GET /api/analytics/sessions", () => {
  it("aggregates completion rows by lm_studio_session_id", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-sess-m'`).run();
    const ts = Date.now() + 500;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id, stream_elapsed_ms, time_to_first_token_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(
      ts,
      "vitest-sess-m",
      4,
      8,
      12,
      15,
      1,
      200,
      "/v1/x",
      null,
      "vitest-shared-sid",
      2000,
      100
    );
    ins.run(
      ts + 100,
      "vitest-sess-m",
      1,
      2,
      3,
      20,
      1,
      200,
      "/v1/x",
      null,
      "vitest-shared-sid",
      3000,
      200
    );
    const from = ts - 1;
    const to = ts + 200;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/sessions?from=${from}&to=${to}&models=vitest-sess-m`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: {
        lm_studio_session_id: string;
        n: number;
        prompt_tokens: number;
        completion_tokens: number;
        avg_tps: number;
        wall_span_ms: number;
        avg_ttft_ms: number;
        avg_stream_ms: number;
      }[];
    };
    expect(body.rows).toHaveLength(1);
    const r = body.rows[0]!;
    expect(r.lm_studio_session_id).toBe("vitest-shared-sid");
    expect(r.n).toBe(2);
    expect(r.prompt_tokens).toBe(5);
    expect(r.completion_tokens).toBe(10);
    expect(r.avg_tps).toBeCloseTo(17.5, 5);
    expect(r.wall_span_ms).toBe(100);
    expect(r.avg_ttft_ms).toBeCloseTo(150, 5);
    expect(r.avg_stream_ms).toBeCloseTo(2500, 5);
  });
});

describe("GET /api/analytics/conversations", () => {
  it("aggregates completion rows by conversation_id and counts distinct LM ids", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-conv-m'`).run();
    const ts = Date.now() + 600;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id, stream_elapsed_ms, time_to_first_token_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(
      ts,
      "vitest-conv-m",
      10,
      20,
      30,
      10,
      1,
      200,
      "/dashboard/chat",
      "vitest-thread-abc",
      "lm-id-turn-1",
      1000,
      50,
    );
    ins.run(
      ts + 50,
      "vitest-conv-m",
      5,
      15,
      20,
      20,
      1,
      200,
      "/dashboard/chat",
      "vitest-thread-abc",
      "lm-id-turn-2",
      2000,
      100,
    );
    const from = ts - 1;
    const to = ts + 200;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/conversations?from=${from}&to=${to}&models=vitest-conv-m`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: {
        conversation_id: string;
        n: number;
        n_lm_sessions: number;
        prompt_tokens: number;
        completion_tokens: number;
        avg_tps: number;
        wall_span_ms: number;
      }[];
    };
    expect(body.rows).toHaveLength(1);
    const r = body.rows[0]!;
    expect(r.conversation_id).toBe("vitest-thread-abc");
    expect(r.n).toBe(2);
    expect(r.n_lm_sessions).toBe(2);
    expect(r.prompt_tokens).toBe(15);
    expect(r.completion_tokens).toBe(35);
    expect(r.avg_tps).toBeCloseTo(15, 5);
    expect(r.wall_span_ms).toBe(50);
  });

  it("groups analytics conversations by lm_studio_session_id when conversation_id is null", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-conv-lm-only'`).run();
    const ts = Date.now() + 800;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id, ingest_channel)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'lms_log')`
    );
    ins.run(ts, "vitest-conv-lm-only", 1, 2, 3, 1, 0, 200, "/x", null, "resp-agg-a");
    ins.run(ts + 10, "vitest-conv-lm-only", 1, 4, 5, 1, 0, 200, "/x", null, "resp-agg-b");
    const from = ts - 1;
    const to = ts + 50;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/conversations?from=${from}&to=${to}&models=vitest-conv-lm-only`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { rows: { conversation_id: string; n: number }[] };
    expect(body.rows).toHaveLength(2);
    const ids = body.rows.map((r) => r.conversation_id).sort();
    expect(ids).toEqual(["resp-agg-a", "resp-agg-b"]);
  });
});

describe("GET /api/analytics/models TTFT fields", () => {
  it("returns avg_ttft_ms and ttft_samples", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-models-ttft'`).run();
    const ts = Date.now() + 950;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, time_to_first_token_ms)
       VALUES (?, 'vitest-models-ttft', 1, 1, 2, 1, 1, 200, '/v1', ?)`
    );
    ins.run(ts, 100);
    ins.run(ts + 1, 200);
    const from = ts - 1;
    const to = ts + 2;
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/models?from=${from}&to=${to}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: { model: string; avg_ttft_ms: number; ttft_samples: number }[];
    };
    const row = body.rows.find((r) => r.model === "vitest-models-ttft");
    expect(row?.ttft_samples).toBe(2);
    expect(row?.avg_ttft_ms).toBeCloseTo(150, 3);
  });
});

describe("GET /api/analytics/timeseries-by-model", () => {
  it("returns bucketed rows per model and respects explicit models filter", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model LIKE 'vitest-ts-by-%'`).run();
    const from = Date.now() - 3_600_000;
    const to = Date.now() + 60_000;
    const ts = from + 120_000;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(ts, "vitest-ts-by-a", 1, 10, 11, 5, 1, 200, "/v1/chat/completions");
    ins.run(ts + 5_000, "vitest-ts-by-b", 2, 20, 22, 8, 1, 200, "/v1/chat/completions");
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/timeseries-by-model?from=${from}&to=${to}&models=vitest-ts-by-a,vitest-ts-by-b&maxPoints=200`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      bucketMs: number;
      models: string[];
      rows: { bucket_ts: number; model: string; completion_tokens: number; observation_n: number }[];
    };
    expect(body.models.sort()).toEqual(["vitest-ts-by-a", "vitest-ts-by-b"].sort());
    expect(body.rows.length).toBeGreaterThanOrEqual(1);
    const forA = body.rows.filter((r) => r.model === "vitest-ts-by-a");
    expect(forA.length).toBeGreaterThanOrEqual(1);
    expect(forA[0]!.completion_tokens).toBe(10);
    expect(forA[0]!.observation_n).toBe(1);
    db.prepare(`DELETE FROM completion_observations WHERE model LIKE 'vitest-ts-by-%'`).run();
  });
});

describe("GET /api/analytics/timeseries-sessions", () => {
  it("counts distinct lm_studio_session_id per bucket", async () => {
    const { getDb } = await import("../src/db/index.ts");
    const db = getDb();
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-ts-sess'`).run();
    const from = Date.now() - 3_600_000;
    const to = Date.now() + 60_000;
    const ts = from + 90_000;
    const ins = db.prepare(
      `INSERT INTO completion_observations
       (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, lm_studio_session_id)
       VALUES (?, 'vitest-ts-sess', ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    ins.run(ts, 1, 1, 2, 3, 1, 200, "/v1/chat/completions", "vitest-sid-x");
    ins.run(ts + 2_000, 1, 1, 2, 4, 1, 200, "/v1/chat/completions", "vitest-sid-x");
    ins.run(ts + 4_000, 1, 1, 2, 5, 1, 200, "/v1/chat/completions", "vitest-sid-y");
    const res = await app.inject({
      method: "GET",
      url: `/api/analytics/timeseries-sessions?from=${from}&to=${to}&maxPoints=200`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      rows: { observation_n: number; unique_lm_sessions: number }[];
    };
    const hit = body.rows.find((r) => r.observation_n === 3);
    expect(hit).toBeDefined();
    expect(hit!.unique_lm_sessions).toBe(2);
    db.prepare(`DELETE FROM completion_observations WHERE model = 'vitest-ts-sess'`).run();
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
