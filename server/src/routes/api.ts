import { PassThrough } from "node:stream";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "../env.js";
import { assertReadAuth, assertWriteAuth } from "../auth.js";
import { getDb, insertEvent, insertCompletion } from "../db/index.js";
import {
  loadServerPrefs,
  patchServerPrefs,
  getRuntimeListenHost,
  getListenHost,
  networkRestartPending,
} from "../serverPrefs.js";
import {
  lmsLsJson,
  lmsPsJson,
  lmsLoad,
  lmsUnload,
  lmsServerStart,
  lmsServerStop,
  lmsServerStatus,
  streamLmsGet,
  buildLoadArgs,
  runLms,
} from "../lmsRunner.js";

const loadBody = z.object({
  modelKey: z.string().min(1),
  gpu: z.string().optional(),
  contextLength: z.number().int().positive().optional(),
  parallel: z.number().int().positive().optional(),
  ttl: z.number().int().nonnegative().optional(),
  identifier: z.string().optional(),
  estimateOnly: z.boolean().optional(),
});

const unloadBody = z.object({
  modelKey: z.string().optional(),
  all: z.boolean().optional(),
});

export async function registerApiRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/health", async () => ({
    ok: true,
    time: Date.now(),
    lmBaseUrl: env.LM_BASE_URL,
    listenHost: getRuntimeListenHost() ?? getListenHost(),
  }));

  app.get("/api/config", async (req) => {
    assertReadAuth(req);
    return {
      lmBaseUrl: env.LM_BASE_URL,
      hasLmToken: Boolean(env.LM_API_TOKEN),
      sampleIntervalMs: env.SAMPLE_INTERVAL_MS,
      retentionDays: env.METRICS_RETENTION_DAYS,
      proxyEnabled: env.PROXY_ENABLED,
      proxyPort: env.PROXY_ENABLED ? (env.PROXY_PORT ?? 8788) : null,
      requireApiKeyForReads: env.REQUIRE_API_KEY_FOR_READS,
      mutationsRequireApiKey: Boolean(env.API_KEY?.length),
      serveOnLan: loadServerPrefs().serveOnLan,
      listenHost: getRuntimeListenHost() ?? getListenHost(),
      envHost: env.HOST,
      networkRestartPending: networkRestartPending(),
      themeMode: loadServerPrefs().themeMode,
    };
  });

  const networkBody = z.object({ serveOnLan: z.boolean() });

  app.post("/api/settings/network", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = networkBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    patchServerPrefs({ serveOnLan: parsed.data.serveOnLan });
    insertEvent(getDb(), "network_pref", {
      serveOnLan: parsed.data.serveOnLan,
    });
    return {
      ok: true,
      serveOnLan: parsed.data.serveOnLan,
      restartRequired: networkRestartPending(),
      message: networkRestartPending()
        ? "Restart the dashboard process (or Docker container) for the new bind address to take effect."
        : "Network setting matches the running server.",
    };
  });

  app.get("/api/settings/appearance", async () => ({
    themeMode: loadServerPrefs().themeMode,
  }));

  const appearanceBody = z.object({
    themeMode: z.enum(["system", "light", "dark"]),
  });

  app.post("/api/settings/appearance", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = appearanceBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const prefs = patchServerPrefs({ themeMode: parsed.data.themeMode });
    insertEvent(getDb(), "appearance_pref", { themeMode: prefs.themeMode });
    return { ok: true, themeMode: prefs.themeMode };
  });

  app.get("/api/lms/ls", async (req, reply) => {
    assertReadAuth(req);
    try {
      const data = await lmsLsJson();
      return { data };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      insertEvent(getDb(), "lms_error", { route: "ls", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/lms/ps", async (req, reply) => {
    assertReadAuth(req);
    try {
      const data = await lmsPsJson();
      return { data };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      insertEvent(getDb(), "lms_error", { route: "ps", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/lms/server/status", async (req, reply) => {
    assertReadAuth(req);
    try {
      const text = await lmsServerStatus();
      return { text };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/server/start", async (req, reply) => {
    assertWriteAuth(req);
    try {
      const res = await lmsServerStart();
      insertEvent(getDb(), "server_start", {
        code: res.code,
        stderr: res.stderr?.slice(0, 4000),
      });
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      insertEvent(getDb(), "lms_error", { route: "server/start", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/server/stop", async (req, reply) => {
    assertWriteAuth(req);
    try {
      const res = await lmsServerStop();
      insertEvent(getDb(), "server_stop", {
        code: res.code,
        stderr: res.stderr?.slice(0, 4000),
      });
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      insertEvent(getDb(), "lms_error", { route: "server/stop", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/load", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = loadBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const b = parsed.data;
    try {
      const res = await lmsLoad(b.modelKey, {
        gpu: b.gpu,
        contextLength: b.contextLength,
        parallel: b.parallel,
        ttl: b.ttl,
        identifier: b.identifier,
        estimateOnly: b.estimateOnly,
        yes: true,
      });
      insertEvent(getDb(), "load", {
        modelKey: b.modelKey,
        code: res.code,
        estimateOnly: b.estimateOnly,
      });
      if (res.code !== 0) {
        insertEvent(getDb(), "lms_error", {
          route: "load",
          message: res.stderr || res.stdout,
        });
        reply.code(500);
      }
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      insertEvent(getDb(), "lms_error", { route: "load", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lms/unload", async (req, reply) => {
    assertWriteAuth(req);
    const parsed = unloadBody.safeParse(req.body);
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.flatten() };
    }
    const b = parsed.data;
    try {
      const res = await lmsUnload(b.modelKey, b.all);
      insertEvent(getDb(), "unload", {
        modelKey: b.modelKey,
        all: b.all,
        code: res.code,
      });
      if (res.code !== 0) {
        reply.code(500);
      }
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/lms/load-estimate", async (req, reply) => {
    assertReadAuth(req);
    const q = z.object({ modelKey: z.string().min(1) }).safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    try {
      const args = buildLoadArgs(q.data.modelKey, { estimateOnly: true, yes: true });
      const res = await runLms(args, { timeoutMs: 120_000 });
      return { code: res.code, stdout: res.stdout, stderr: res.stderr };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/metrics/latest", async (req, reply) => {
    assertReadAuth(req);
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, ts, cpu_percent, mem_used_bytes, mem_total_bytes, disk_free_bytes,
                disk_path, net_rx_bps, net_tx_bps, gpu_util, lm_api_ok
         FROM metric_samples ORDER BY ts DESC LIMIT 1`
      )
      .get();
    return { row: row ?? null };
  });

  app.get("/api/metrics/samples", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        limit: z.coerce.number().min(1).max(5000).default(2000),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, limit } = q.data;
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, ts, cpu_percent, mem_used_bytes, mem_total_bytes, disk_free_bytes,
                disk_path, net_rx_bps, net_tx_bps, gpu_util, lm_api_ok
         FROM metric_samples WHERE ts >= ? AND ts <= ? ORDER BY ts ASC LIMIT ?`
      )
      .all(from, to, limit);
    return { rows };
  });

  app.get("/api/metrics/chart", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        maxPoints: z.coerce.number().min(32).max(1200).default(480),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, maxPoints } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           AVG(cpu_percent) AS cpu_percent,
           AVG(mem_used_bytes) AS mem_used_bytes,
           AVG(net_rx_bps) AS net_rx_bps,
           AVG(net_tx_bps) AS net_tx_bps,
           AVG(disk_free_bytes) AS disk_free_bytes,
           AVG(gpu_util) AS gpu_util,
           MIN(lm_api_ok) AS lm_api_ok
         FROM metric_samples
         WHERE ts >= ? AND ts <= ?
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
      )
      .all(from, bucketMs, bucketMs, from, from, to);
    const tokenBuckets = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COUNT(*) AS completion_n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
      )
      .all(from, bucketMs, bucketMs, from, from, to);
    return { bucketMs, rows, tokenBuckets };
  });

  app.get("/api/metrics/completions", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        limit: z.coerce.number().min(1).max(5000).default(1000),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, limit } = q.data;
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path
         FROM completion_observations WHERE ts >= ? AND ts <= ? ORDER BY ts DESC LIMIT ?`
      )
      .all(from, to, limit);
    return { rows };
  });

  app.get("/api/metrics/summary", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    const db = getDb();
    const agg = db
      .prepare(
        `SELECT
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps
         FROM completion_observations WHERE ts >= ? AND ts <= ?`
      )
      .get(from, to) as {
      n: number;
      prompt_tokens: number;
      completion_tokens: number;
      avg_tps: number;
    };
    const errors = db
      .prepare(
        `SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND ts <= ? AND type = 'http_error'`
      )
      .get(from, to) as { c: number };
    return { ...agg, http_errors: errors.c };
  });

  app.get("/api/metrics/rollups", async (req, reply) => {
    assertReadAuth(req);
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT day, prompt_tokens, completion_tokens, completion_count, http_errors, lms_errors
         FROM rollups_daily ORDER BY day DESC LIMIT 400`
      )
      .all();
    return { rows };
  });

  app.get("/api/hf/model", async (req, reply) => {
    assertReadAuth(req);
    const q = z.object({ id: z.string().min(1) }).safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const hfId = encodeURIComponent(q.data.id);
    const url = `https://huggingface.co/api/models/${hfId}`;
    try {
      const res = await fetch(url);
      const text = await res.text();
      if (!res.ok) {
        reply.code(res.status);
        return { error: text.slice(0, 2000) };
      }
      return JSON.parse(text) as unknown;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      reply.code(500);
      return { error: msg };
    }
  });

  app.post("/api/lm/chat-test", async (req, reply) => {
    assertWriteAuth(req);
    const body = z
      .object({
        model: z.string().min(1),
        message: z.string().min(1).default("Say OK in one word."),
        max_tokens: z.number().int().positive().max(512).default(16),
      })
      .safeParse(req.body);
    if (!body.success) {
      reply.code(400);
      return { error: body.error.flatten() };
    }
    const url = new URL("/api/v0/chat/completions", env.LM_BASE_URL).toString();
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (env.LM_API_TOKEN) {
      headers.Authorization = `Bearer ${env.LM_API_TOKEN}`;
    }
    const payload = {
      model: body.data.model,
      messages: [{ role: "user", content: body.data.message }],
      temperature: 0.1,
      max_tokens: body.data.max_tokens,
      stream: false,
    };
    try {
      const res = await fetch(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      let json: Record<string, unknown> | null = null;
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = null;
      }
      const usage = (json?.usage ?? {}) as Record<string, unknown>;
      const stats = (json?.stats ?? {}) as Record<string, unknown>;
      const pt = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined;
      const ct =
        typeof usage.completion_tokens === "number" ? usage.completion_tokens : undefined;
      const tt = typeof usage.total_tokens === "number" ? usage.total_tokens : undefined;
      const tps =
        typeof stats.tokens_per_second === "number" ? stats.tokens_per_second : undefined;
      insertCompletion(getDb(), {
        model: body.data.model,
        prompt_tokens: pt,
        completion_tokens: ct,
        total_tokens: tt,
        tps,
        via_proxy: false,
        status_code: res.status,
        path: "/api/v0/chat/completions",
      });
      if (!res.ok) {
        insertEvent(getDb(), "http_error", {
          path: "chat-test",
          status: res.status,
          text: text.slice(0, 2000),
        });
        reply.code(res.status);
      }
      return { status: res.status, body: json ?? text };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      insertEvent(getDb(), "http_error", { path: "chat-test", message: msg });
      reply.code(500);
      return { error: msg };
    }
  });

  app.get("/api/downloads/stream", async (req, reply) => {
    assertWriteAuth(req);
    const q = z
      .object({
        name: z.string().min(1),
        mlx: z.enum(["true", "false"]).optional(),
        gguf: z.enum(["true", "false"]).optional(),
        minFreeGb: z.coerce.number().nonnegative().optional(),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { name, minFreeGb } = q.data;
    const mlx = q.data.mlx === "true";
    const gguf = q.data.gguf === "true";

    if (minFreeGb != null) {
      const si = await import("systeminformation");
      const fsSizes = await si.fsSize();
      const diskPath = env.DISK_CHECK_PATH || "/";
      const match = fsSizes.find(
        (f) => f.mount === diskPath || f.mount.startsWith(diskPath)
      );
      const freeGb = (match?.available ?? fsSizes[0]?.available ?? 0) / 1e9;
      if (freeGb < minFreeGb) {
        reply.code(400);
        return {
          error: `Insufficient disk space: ${freeGb.toFixed(2)} GiB free, required ${minFreeGb} GiB`,
        };
      }
    }

    const stream = new PassThrough();
    reply
      .header("Content-Type", "text/event-stream")
      .header("Cache-Control", "no-cache")
      .header("Connection", "keep-alive");

    const send = (event: string, data: unknown) => {
      stream.write(`event: ${event}\n`);
      stream.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    void (async () => {
      try {
        send("start", { name, mlx, gguf });
        const result = await streamLmsGet(
          name,
          { yes: true, mlx, gguf },
          {
            onStdout: (chunk) => send("stdout", { chunk }),
            onStderr: (chunk) => send("stderr", { chunk }),
          }
        );
        insertEvent(getDb(), "download_finished", {
          name,
          code: result.code,
        });
        send("done", { code: result.code });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        insertEvent(getDb(), "lms_error", { route: "get/stream", message: msg });
        send("error", { message: msg });
      } finally {
        stream.end();
      }
    })();

    return reply.send(stream);
  });
}
