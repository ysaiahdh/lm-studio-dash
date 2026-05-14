import fs from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp } from "./helpers/app.js";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});

afterAll(async () => {
  const { closeLmProxy } = await import("../src/proxyRuntime.ts");
  await closeLmProxy();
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
      listenPort?: number;
      lastSampleTs?: number | null;
      lmApiOk?: boolean | null;
      lastLmPollTs?: number | null;
      lmPollIntervalMs?: number;
      lmApiOkLastPoll?: boolean | null;
    };
    expect(body.ok).toBe(true);
    expect(body.lmBaseUrl).toMatch(/^http:\/\//);
    expect(body.listenPort).toBe(Number(process.env.PORT));
    expect(body).toHaveProperty("lastSampleTs");
    expect(body).toHaveProperty("lmApiOk");
    expect(body).toHaveProperty("lastLmPollTs");
    expect(body).toHaveProperty("lmPollIntervalMs");
    expect(body).toHaveProperty("lmApiOkLastPoll");
    expect([true, false, null]).toContain(body.lmApiOk ?? null);
  });
});

describe("GET /api/dashboard/logs", () => {
  it("returns lines array", async () => {
    const res = await app.inject({ method: "GET", url: "/api/dashboard/logs" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as { lines: unknown };
    expect(Array.isArray(body.lines)).toBe(true);
  });
});

describe("GET /api/dashboard/log-storage", () => {
  it("returns byte counts", async () => {
    const res = await app.inject({ method: "GET", url: "/api/dashboard/log-storage" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      bufferBytes: number;
      fileBytes: number | null;
      totalBytes: number;
      logFileConfigured: boolean;
    };
    expect(Number.isFinite(body.bufferBytes)).toBe(true);
    expect(body.bufferBytes).toBeGreaterThanOrEqual(0);
    expect(body.totalBytes).toBe(body.bufferBytes + (body.fileBytes ?? 0));
    expect(typeof body.logFileConfigured).toBe("boolean");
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
      disk_total_bytes: 500e9,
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
      disk_total_bytes: 500e9,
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
      ingest_channel: "lms_log",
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
        observation_n: number;
      }[];
    };
    expect(body.bucketMs).toBeGreaterThanOrEqual(60_000);
    expect(body.rows.length).toBeGreaterThan(0);
    const cpuVals = body.rows.map((r) => r.cpu_percent).filter((v) => v != null);
    expect(Math.max(...cpuVals)).toBeGreaterThanOrEqual(20);

    const tb = body.tokenBuckets.find((b) => b.observation_n > 0);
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

describe("POST /api/lm/chat-stream", () => {
  it("returns 401 without API key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/lm/chat-stream",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({
        model: "test-m",
        messages: [{ role: "user", content: "hi" }],
      }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("chat-stream forwards SSE and stores chat_turn_snapshot when conversation_id set", async () => {
    const chunk1 = { choices: [{ delta: { content: "Hi" } }] };
    const chunk2 = {
      choices: [{ delta: {} }],
      usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
      stats: { tokens_per_second: 42.25, cached_prompt_tokens: 40 },
      model: "m-mock",
    };
    const sse =
      `data: ${JSON.stringify(chunk1)}\n\n` +
      `data: ${JSON.stringify(chunk2)}\n\n` +
      `data: [DONE]\n\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sse));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "text/event-stream; charset=utf-8" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);
    const res = await app.inject({
      method: "POST",
      url: "/api/lm/chat-stream",
      headers: {
        "content-type": "application/json",
        "x-api-key": "vitest-api-key",
      },
      payload: JSON.stringify({
        model: "m-ext",
        messages: [{ role: "user", content: "hey" }],
        conversation_id: "conv-test-123456",
      }),
    });
    vi.unstubAllGlobals();
    expect(fetchMock).toHaveBeenCalled();
    const fetchOpts = fetchMock.mock.calls[0]?.[1] as { body?: string } | undefined;
    expect(fetchOpts?.body).toBeTruthy();
    const upstreamBody = JSON.parse(fetchOpts!.body!) as { stream_options?: { include_usage?: boolean } };
    expect(upstreamBody.stream_options?.include_usage).toBe(true);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain("Hi");
    await new Promise<void>((resolve) => setImmediate(resolve));
    const { getDb } = await import("../src/db/index.ts");
    const row = getDb()
      .prepare(
        `SELECT model, conversation_id, completion_tokens, tps, prompt_cached_tokens
         FROM chat_turn_snapshots WHERE conversation_id = ?`
      )
      .get("conv-test-123456") as
      | {
          model: string | null;
          conversation_id: string | null;
          completion_tokens: number | null;
          tps: number | null;
          prompt_cached_tokens: number | null;
        }
      | undefined;
    expect(row?.conversation_id).toBe("conv-test-123456");
    expect(row?.completion_tokens).toBe(2);
    expect(row?.tps).toBeCloseTo(42.25, 2);
    expect(row?.model).toBe("m-ext");
    expect(row?.prompt_cached_tokens).toBe(40);
  });
});

describe("GET /api/config", () => {
  it("includes dashboardLocalUrl and effective proxy fields", async () => {
    const res = await app.inject({ method: "GET", url: "/api/config" });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as {
      dashboardLocalUrl: string;
      listenPort: number;
      proxyEnabled: boolean;
      envProxyEnabled: boolean;
      dashboardLanIpv4: string[];
      dashboardLanUrls: string[];
      telemetryEnvDefaults: { sampleIntervalMs: number };
      telemetryPrefKeys: string[];
      trustPrivateNetworkForApiKey?: boolean;
    };
    expect(body.dashboardLocalUrl).toMatch(/^http:\/\//);
    expect(body.dashboardLocalUrl).toContain(String(process.env.PORT));
    expect(body.proxyEnabled).toBe(body.envProxyEnabled);
    expect(Array.isArray(body.dashboardLanIpv4)).toBe(true);
    expect(Array.isArray(body.dashboardLanUrls)).toBe(true);
    expect(body.dashboardLanUrls.length).toBe(body.dashboardLanIpv4.length);
    expect(typeof body.telemetryEnvDefaults?.sampleIntervalMs).toBe("number");
    expect(Array.isArray(body.telemetryPrefKeys)).toBe(true);
    expect(body.trustPrivateNetworkForApiKey).toBe(true);
    expect(body).toHaveProperty("liveActivityParseStride");
    expect(body).toHaveProperty("chatStreamSseLineCarryMaxChars");
    expect(body).toHaveProperty("logLevel");
    expect(body).toHaveProperty("advancedEnvDefaults");
    expect(body).toHaveProperty("advancedPrefKeys");
    expect(body).toHaveProperty("proxyBasicAuthEnabled");
    expect(body).toHaveProperty("proxyBasicUser");
    expect(body).toHaveProperty("proxyInboundKeyConfigured");
  });
});

describe("POST /api/settings/proxy", () => {
  const headers = {
    "content-type": "application/json",
    "x-api-key": "vitest-api-key",
  };

  it("rejects without API key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/proxy",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ proxyEnabled: true }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("enables proxy then follows environment defaults", async () => {
    const on = await app.inject({
      method: "POST",
      url: "/api/settings/proxy",
      headers,
      payload: JSON.stringify({ proxyEnabled: true }),
    });
    expect(on.statusCode).toBe(200);
    const onBody = JSON.parse(on.body) as { proxyEnabled: boolean; proxyPort: number };
    expect(onBody.proxyEnabled).toBe(true);
    expect(onBody.proxyPort).toBe(19998);

    const cfg = await app.inject({ method: "GET", url: "/api/config" });
    expect(JSON.parse(cfg.body).proxyEnabled).toBe(true);

    const off = await app.inject({
      method: "POST",
      url: "/api/settings/proxy",
      headers,
      payload: JSON.stringify({ followEnvironment: true }),
    });
    expect(off.statusCode).toBe(200);
    expect(JSON.parse(off.body).proxyEnabled).toBe(false);
  });
});

describe("POST /api/settings/advanced", () => {
  const headers = {
    "content-type": "application/json",
    "x-api-key": "vitest-api-key",
  };

  it("rejects without API key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/advanced",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ liveActivityParseStride: 2 }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("updates stride then resets to environment", async () => {
    const set = await app.inject({
      method: "POST",
      url: "/api/settings/advanced",
      headers,
      payload: JSON.stringify({ liveActivityParseStride: 2 }),
    });
    expect(set.statusCode).toBe(200);
    const setBody = JSON.parse(set.body) as { ok: boolean; liveActivityParseStride: number };
    expect(setBody.ok).toBe(true);
    expect(setBody.liveActivityParseStride).toBe(2);

    const cfg = await app.inject({ method: "GET", url: "/api/config" });
    expect(JSON.parse(cfg.body).liveActivityParseStride).toBe(2);

    const reset = await app.inject({
      method: "POST",
      url: "/api/settings/advanced",
      headers,
      payload: JSON.stringify({ resetToEnvironment: true }),
    });
    expect(reset.statusCode).toBe(200);
    const after = await app.inject({ method: "GET", url: "/api/config" });
    expect(JSON.parse(after.body).advancedPrefKeys).toEqual([]);
  });

  it("updates chat-stream SSE line carry override", async () => {
    const set = await app.inject({
      method: "POST",
      url: "/api/settings/advanced",
      headers,
      payload: JSON.stringify({ chatStreamSseLineCarryMaxChars: 50_000 }),
    });
    expect(set.statusCode).toBe(200);
    const setBody = JSON.parse(set.body) as {
      ok: boolean;
      chatStreamSseLineCarryMaxChars: number;
      advancedPrefKeys: string[];
    };
    expect(setBody.ok).toBe(true);
    expect(setBody.chatStreamSseLineCarryMaxChars).toBe(50_000);
    expect(setBody.advancedPrefKeys).toContain("chatStreamSseLineCarryMaxChars");

    const cfg = await app.inject({ method: "GET", url: "/api/config" });
    expect(JSON.parse(cfg.body).chatStreamSseLineCarryMaxChars).toBe(50_000);

    const reset = await app.inject({
      method: "POST",
      url: "/api/settings/advanced",
      headers,
      payload: JSON.stringify({ resetToEnvironment: true }),
    });
    expect(reset.statusCode).toBe(200);
  });
});

describe("POST /api/settings/clear-application-memory", () => {
  const headers = {
    "content-type": "application/json",
    "x-api-key": "vitest-api-key",
  };

  it("rejects without API key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/clear-application-memory",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ confirm: "DELETE ALL DASHBOARD DATA" }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("rejects wrong confirm phrase", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/clear-application-memory",
      headers,
      payload: JSON.stringify({ confirm: "wrong" }),
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("POST /api/settings/telemetry", () => {
  const headers = {
    "content-type": "application/json",
    "x-api-key": "vitest-api-key",
  };

  it("rejects without API key", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/settings/telemetry",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ sampleIntervalMs: 6000 }),
    });
    expect(res.statusCode).toBe(401);
  });

  it("updates sample interval then clears that pref key", async () => {
    const set = await app.inject({
      method: "POST",
      url: "/api/settings/telemetry",
      headers,
      payload: JSON.stringify({ sampleIntervalMs: 6000 }),
    });
    expect(set.statusCode).toBe(200);
    const setBody = JSON.parse(set.body) as {
      telemetry: { sampleIntervalMs: number };
      telemetryPrefKeys: string[];
    };
    expect(setBody.telemetry.sampleIntervalMs).toBe(6000);
    expect(setBody.telemetryPrefKeys).toContain("sampleIntervalMs");

    const clearOne = await app.inject({
      method: "POST",
      url: "/api/settings/telemetry",
      headers,
      payload: JSON.stringify({ clearTelemetryKeys: ["sampleIntervalMs"] }),
    });
    expect(clearOne.statusCode).toBe(200);
    const clearBody = JSON.parse(clearOne.body) as { telemetryPrefKeys: string[] };
    expect(clearBody.telemetryPrefKeys).not.toContain("sampleIntervalMs");
  });

  it("resetToEnvironment clears telemetry pref keys", async () => {
    await app.inject({
      method: "POST",
      url: "/api/settings/telemetry",
      headers,
      payload: JSON.stringify({ sampleIntervalMs: 6000 }),
    });
    const reset = await app.inject({
      method: "POST",
      url: "/api/settings/telemetry",
      headers,
      payload: JSON.stringify({ resetToEnvironment: true }),
    });
    expect(reset.statusCode).toBe(200);
    const b = JSON.parse(reset.body) as { telemetryPrefKeys: string[] };
    expect(b.telemetryPrefKeys.length).toBe(0);
  });
});

describe("POST /api/settings/lm-api-token", () => {
  const headers = {
    "content-type": "application/json",
    "x-api-key": "vitest-api-key",
  };

  it("stores trimmed token in prefs then clears via followEnvironment", async () => {
    const set = await app.inject({
      method: "POST",
      url: "/api/settings/lm-api-token",
      headers,
      payload: JSON.stringify({ lmApiToken: "  secret-token  " }),
    });
    expect(set.statusCode).toBe(200);
    const st = JSON.parse(set.body) as { hasLmToken: boolean; lmApiTokenFromPrefs: boolean };
    expect(st.hasLmToken).toBe(true);
    expect(st.lmApiTokenFromPrefs).toBe(true);

    const clear = await app.inject({
      method: "POST",
      url: "/api/settings/lm-api-token",
      headers,
      payload: JSON.stringify({ followEnvironment: true }),
    });
    expect(clear.statusCode).toBe(200);
    expect(JSON.parse(clear.body).lmApiTokenFromPrefs).toBe(false);
  });
});
