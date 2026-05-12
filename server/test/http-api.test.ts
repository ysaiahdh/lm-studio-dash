import fs from "node:fs";
import path from "node:path";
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
  const dbPath = process.env.DB_PATH!;
  for (const ext of ["", "-wal", "-shm"]) {
    try {
      fs.unlinkSync(dbPath + ext);
    } catch {
      /* */
    }
  }
  try {
    fs.unlinkSync(path.join(path.dirname(dbPath), "server-prefs.json"));
  } catch {
    /* */
  }
});

describe("GET /api/health", () => {
  it("returns ok and LM base URL", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      ok: boolean;
      lmBaseUrl: string;
      listenHost?: string;
      lastSampleTs?: number | null;
      lmApiOk?: boolean | null;
    };
    expect(body.ok).toBe(true);
    expect(body.lmBaseUrl).toMatch(/^http:\/\//);
    expect(body).toHaveProperty("lastSampleTs");
    expect(body).toHaveProperty("lmApiOk");
    expect([true, false, null]).toContain(body.lmApiOk ?? null);
  });
});

describe("GET /api/settings/appearance", () => {
  it("returns themeMode", async () => {
    const res = await app.inject({ method: "GET", url: "/api/settings/appearance" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { themeMode: string };
    expect(["system", "light", "dark"]).toContain(body.themeMode);
  });
});

describe("POST /api/settings/appearance", () => {
  it("rejects without API key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/appearance",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ themeMode: "dark" }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("updates theme with X-API-Key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/appearance",
      headers: {
        "content-type": "application/json",
        "x-api-key": "vitest-api-key",
      },
      payload: JSON.stringify({ themeMode: "light" }),
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { ok: boolean; themeMode: string };
    expect(body.ok).toBe(true);
    expect(body.themeMode).toBe("light");

    const g = await app.inject({ method: "GET", url: "/api/settings/appearance" });
    expect(JSON.parse(g.body).themeMode).toBe("light");
  });
});

describe("GET /api/metrics/chart", () => {
  it("returns bucketed rows for a valid range", async () => {
    const { getDb, insertMetricSample, insertCompletion } = await import("../src/db/index.ts");
    const db = getDb();
    const now = Date.now();
    const from = now - 3_600_000;
    insertMetricSample(db, {
      cpu_percent: 10,
      mem_used_bytes: 1e9,
      mem_total_bytes: 16e9,
      disk_free_bytes: 100e9,
      disk_path: "/",
      net_rx_bps: 1000,
      net_tx_bps: 500,
      gpu_util: null,
      ps_json: null,
      models_json: null,
      lm_api_ok: true,
    });
    db.prepare(`UPDATE metric_samples SET ts = ? WHERE id = (SELECT MAX(id) FROM metric_samples)`).run(
      from + 60_000
    );
    insertMetricSample(db, {
      cpu_percent: 30,
      mem_used_bytes: 2e9,
      mem_total_bytes: 16e9,
      disk_free_bytes: 99e9,
      disk_path: "/",
      net_rx_bps: 2000,
      net_tx_bps: 800,
      gpu_util: null,
      ps_json: null,
      models_json: null,
      lm_api_ok: true,
    });
    db.prepare(`UPDATE metric_samples SET ts = ? WHERE id = (SELECT MAX(id) FROM metric_samples)`).run(
      from + 120_000
    );
    insertCompletion(db, {
      model: "m",
      prompt_tokens: 4,
      completion_tokens: 8,
      total_tokens: 12,
      tps: 12,
      via_proxy: false,
      status_code: 200,
      path: "/v1/chat",
    });
    db.prepare(
      `UPDATE completion_observations SET ts = ? WHERE id = (SELECT MAX(id) FROM completion_observations)`
    ).run(from + 90_000);

    const q = new URLSearchParams({
      from: String(from),
      to: String(now),
      maxPoints: "120",
    });
    const res = await app.inject({ method: "GET", url: `/api/metrics/chart?${q}` });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      bucketMs: number;
      rows: { bucket_ts: number; cpu_percent: number | null }[];
      tokenBuckets: {
        bucket_ts: number;
        prompt_tokens: number;
        completion_tokens: number;
        completion_n: number;
      }[];
    };
    expect(body.bucketMs).toBeGreaterThanOrEqual(60_000);
    expect(body.rows.length).toBeGreaterThan(0);
    const cpuVals = body.rows.map((r) => r.cpu_percent).filter((v) => v != null);
    expect(Math.max(...cpuVals)).toBeGreaterThanOrEqual(20);

    const tb = body.tokenBuckets.find((b) => b.completion_n > 0);
    expect(tb?.prompt_tokens).toBe(4);
    expect(tb?.completion_tokens).toBe(8);
  });
});

describe("GET /api/metrics/summary", () => {
  it("aggregates completions in range", async () => {
    const from = Date.now() - 86_400_000;
    const to = Date.now();
    const res = await app.inject({
      method: "GET",
      url: `/api/metrics/summary?from=${from}&to=${to}`,
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      n: number;
      prompt_tokens: number;
      completion_tokens: number;
    };
    expect(body.n).toBeGreaterThanOrEqual(1);
    expect(body.prompt_tokens).toBeGreaterThanOrEqual(4);
    expect(body.completion_tokens).toBeGreaterThanOrEqual(8);
  });
});
