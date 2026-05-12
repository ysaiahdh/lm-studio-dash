import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "./env.js";
import { assertReadAuth } from "./auth.js";
import { getDb } from "./db/index.js";
import { loadServerPrefs, getRuntimeListenHost, getListenHost } from "./serverPrefs.js";
import { effectiveProxyEnabled, effectiveProxyPort } from "./runtimeSettings.js";
import { effectiveSampleIntervalMs } from "./effectiveTelemetry.js";
import { getLiveActivitySnapshot } from "./liveActivity.js";

const rangeQuery = z.object({
  from: z.coerce.number(),
  to: z.coerce.number(),
  model: z.string().optional(),
  models: z.string().optional(),
  viaProxy: z.enum(["true", "false", "any"]).optional().default("any"),
  pathPrefix: z.string().optional(),
});

function modelFilterClause(models: string[] | undefined): { sql: string; args: (string | number)[] } {
  if (!models?.length) return { sql: "", args: [] };
  const ph = models.map(() => "?").join(", ");
  return { sql: ` AND model IN (${ph})`, args: models };
}

function parseModels(q: z.infer<typeof rangeQuery>): string[] | undefined {
  const raw = q.models?.split(",").map((s) => s.trim()).filter(Boolean) ?? [];
  if (raw.length) return raw;
  if (q.model?.trim()) return [q.model.trim()];
  return undefined;
}

function viaProxyClause(v: string): { sql: string; args: (string | number)[] } {
  if (v === "true") return { sql: " AND via_proxy = 1", args: [] };
  if (v === "false") return { sql: " AND via_proxy = 0", args: [] };
  return { sql: "", args: [] };
}

function pathPrefixClause(prefix: string | undefined): { sql: string; args: (string | number)[] } {
  if (!prefix?.trim()) return { sql: "", args: [] };
  return { sql: " AND path LIKE ?", args: [`${prefix.trim()}%`] };
}

export function registerAnalyticsApi(app: FastifyInstance): void {
  app.get("/api/analytics/summary", async (req, reply) => {
    assertReadAuth(req);
    const q = rangeQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const vf = viaProxyClause(q.data.viaProxy);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...vf.args, ...pf.args];
    const row = db
      .prepare(
        `SELECT
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS total_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps,
           COALESCE(AVG(CASE WHEN tps IS NOT NULL THEN tps END), 0) AS avg_tps_nonempty,
           COALESCE(MAX(tps), 0) AS max_tps,
           COUNT(CASE WHEN tps IS NOT NULL THEN 1 END) AS tps_samples,
           COUNT(DISTINCT NULLIF(TRIM(conversation_id), '')) AS unique_conversations,
           COUNT(CASE WHEN conversation_id IS NOT NULL AND TRIM(conversation_id) != '' THEN 1 END) AS n_with_thread_id,
           CASE
             WHEN COUNT(DISTINCT NULLIF(TRIM(conversation_id), '')) > 0 THEN
               CAST(COALESCE(SUM(completion_tokens), 0) AS REAL) / COUNT(DISTINCT NULLIF(TRIM(conversation_id), ''))
             ELSE NULL
           END AS avg_completion_tokens_per_thread,
           COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS unique_lm_studio_sessions,
           COUNT(CASE WHEN lm_studio_session_id IS NOT NULL AND TRIM(lm_studio_session_id) != '' THEN 1 END) AS n_with_lm_studio_session_id,
           CASE
             WHEN COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) > 0 THEN
               CAST(COALESCE(SUM(completion_tokens), 0) AS REAL) / COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), ''))
             ELSE NULL
           END AS avg_completion_tokens_per_lm_session
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${vf.sql}${pf.sql}`
      )
      .get(...args) as {
      n: number;
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
      avg_tps: number;
      avg_tps_nonempty: number;
      max_tps: number;
      tps_samples: number;
      unique_conversations: number;
      n_with_thread_id: number;
      avg_completion_tokens_per_thread: number | null;
      unique_lm_studio_sessions: number;
      n_with_lm_studio_session_id: number;
      avg_completion_tokens_per_lm_session: number | null;
    };

    const errors = db
      .prepare(
        `SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND ts <= ? AND type = 'http_error'`
      )
      .get(from, to) as { c: number };

    const uniqModels = db
      .prepare(
        `SELECT COUNT(DISTINCT model) AS c FROM completion_observations
         WHERE ts >= ? AND ts <= ? AND model IS NOT NULL AND TRIM(model) != ''${mf.sql}${vf.sql}${pf.sql}`
      )
      .get(from, to, ...mf.args, ...vf.args, ...pf.args) as { c: number };

    return {
      ...row,
      median_tps: null as number | null,
      http_errors: errors.c,
      unique_models: uniqModels.c,
    };
  });

  app.get("/api/analytics/timeseries", async (req, reply) => {
    assertReadAuth(req);
    const q = rangeQuery
      .merge(
        z.object({
          maxPoints: z.coerce.number().min(16).max(800).default(200),
          throughputModel: z.string().optional(),
        })
      )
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
    const throughputModel = q.data.throughputModel?.trim();
    const models = parseModels(q.data);
    const mf = throughputModel
      ? { sql: " AND model = ?", args: [throughputModel] as (string | number)[] }
      : modelFilterClause(models);
    const vf = viaProxyClause(q.data.viaProxy);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();
    const args = [from, bucketMs, bucketMs, from, from, to, ...mf.args, ...vf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           COUNT(*) AS completion_n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps,
           COALESCE(MAX(tps), 0) AS max_tps
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${vf.sql}${pf.sql}
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
      )
      .all(...args);
    return {
      bucketMs,
      rows,
      throughputModel: throughputModel || null,
    };
  });

  app.get("/api/analytics/models", async (req, reply) => {
    assertReadAuth(req);
    const q = rangeQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const vf = viaProxyClause(q.data.viaProxy);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
           model,
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps
         FROM completion_observations
         WHERE ts >= ? AND ts <= ? AND model IS NOT NULL AND TRIM(model) != ''${vf.sql}${pf.sql}
         GROUP BY model
         ORDER BY completion_tokens DESC
         LIMIT 40`
      )
      .all(from, to, ...vf.args, ...pf.args);
    return { rows };
  });

  app.get("/api/analytics/leaderboards", async (req, reply) => {
    assertReadAuth(req);
    const q = rangeQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const vf = viaProxyClause(q.data.viaProxy);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const tail = ` AND model IS NOT NULL AND TRIM(model) != ''${mf.sql}${vf.sql}${pf.sql}`;
    const baseArgs = [from, to, ...mf.args, ...vf.args, ...pf.args];
    const db = getDb();
    const byCompletion = db
      .prepare(
        `SELECT model, SUM(completion_tokens) AS completion_tokens, COUNT(*) AS n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${tail}
         GROUP BY model ORDER BY completion_tokens DESC LIMIT 10`
      )
      .all(...baseArgs);
    const byPrompt = db
      .prepare(
        `SELECT model, SUM(prompt_tokens) AS prompt_tokens, COUNT(*) AS n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${tail}
         GROUP BY model ORDER BY prompt_tokens DESC LIMIT 10`
      )
      .all(...baseArgs);
    const byTotal = db
      .prepare(
        `SELECT model,
            SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)) AS total_tokens,
            COUNT(*) AS n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${tail}
         GROUP BY model ORDER BY total_tokens DESC LIMIT 10`
      )
      .all(...baseArgs);
    const byTps = db
      .prepare(
        `SELECT model, AVG(tps) AS avg_tps, COUNT(*) AS n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${tail} AND tps IS NOT NULL
         GROUP BY model HAVING COUNT(*) >= 3
         ORDER BY avg_tps DESC LIMIT 10`
      )
      .all(...baseArgs);
    return {
      topByCompletionTokens: byCompletion,
      topByPromptTokens: byPrompt,
      topByTotalTokens: byTotal,
      topByAvgTps: byTps,
    };
  });

  app.get("/api/analytics/daily", async (req, reply) => {
    assertReadAuth(req);
    const q = rangeQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const vf = viaProxyClause(q.data.viaProxy);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...vf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           strftime('%Y-%m-%d', datetime(CAST(ts AS REAL) / 1000, 'unixepoch')) AS day,
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${vf.sql}${pf.sql}
         GROUP BY day
         ORDER BY day ASC`
      )
      .all(...args);
    return { rows };
  });

  app.get("/api/analytics/calendar", async (req, reply) => {
    assertReadAuth(req);
    const q = rangeQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const vf = viaProxyClause(q.data.viaProxy);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...vf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           CAST(strftime('%H', datetime(CAST(ts AS REAL) / 1000, 'unixepoch')) AS INTEGER) AS hour,
           CAST(strftime('%w', datetime(CAST(ts AS REAL) / 1000, 'unixepoch')) AS INTEGER) AS dow,
           COUNT(*) AS n,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COUNT(DISTINCT NULLIF(TRIM(conversation_id), '')) AS uniq_conversations,
           COUNT(DISTINCT NULLIF(TRIM(model), '')) AS uniq_models,
           COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS uniq_lm_studio_sessions
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${vf.sql}${pf.sql}
         GROUP BY hour, dow`
      )
      .all(...args);
    return { rows };
  });

  app.get("/api/metrics/hardware", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({
        from: z.coerce.number(),
        to: z.coerce.number(),
        maxPoints: z.coerce.number().min(32).max(1200).default(480),
        modelKey: z.string().optional(),
      })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, maxPoints, modelKey } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();
    const mk = modelKey?.trim();
    const modelClause = mk
      ? ` AND (primary_loaded_model = ? OR EXISTS (SELECT 1 FROM json_each(COALESCE(active_models_json, '[]')) j WHERE j.value = ?))`
      : "";
    const args = mk ? [from, bucketMs, bucketMs, from, from, to, mk, mk] : [from, bucketMs, bucketMs, from, from, to];
    const sql = `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           AVG(cpu_percent) AS cpu_percent,
           AVG(cpu_perf_percent) AS cpu_perf_percent,
           AVG(cpu_eff_percent) AS cpu_eff_percent,
           AVG(mem_used_bytes) AS mem_used_bytes,
           AVG(mem_total_bytes) AS mem_total_bytes,
           AVG(net_rx_bps) AS net_rx_bps,
           AVG(net_tx_bps) AS net_tx_bps,
           AVG(disk_free_bytes) AS disk_free_bytes,
           AVG(disk_total_bytes) AS disk_total_bytes,
           AVG(gpu_util) AS gpu_util,
           AVG(gpu_fan_speed) AS gpu_fan_speed,
           MAX(gpu_fan_unit) AS gpu_fan_unit,
           AVG(power_system_watts) AS power_system_watts,
           AVG(power_cpu_watts) AS power_cpu_watts,
           AVG(power_gpu_watts) AS power_gpu_watts,
           AVG(hw_cpu_temp_c) AS hw_cpu_temp_c,
           AVG(hw_gpu_temp_c) AS hw_gpu_temp_c,
           AVG(batt_power_in_w) AS batt_power_in_w,
           AVG(batt_power_out_w) AS batt_power_out_w,
           MIN(lm_api_ok) AS lm_api_ok
         FROM metric_samples
         WHERE ts >= ? AND ts <= ?${modelClause}
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`;
    const rows = db.prepare(sql).all(...args);
    return { bucketMs, rows, modelKey: modelKey?.trim() ?? null };
  });

  app.get("/api/overview/dashboard", async (req) => {
    assertReadAuth(req);
    const now = Date.now();
    const h1 = now - 3600000;
    const h24 = now - 86400000;
    const db = getDb();

    const latest = db
      .prepare(
        `SELECT ts, cpu_percent, cpu_perf_percent, cpu_eff_percent, mem_used_bytes, mem_total_bytes,
                disk_free_bytes, disk_total_bytes, net_rx_bps, net_tx_bps, gpu_util, gpu_fan_speed, gpu_fan_unit,
                power_system_watts, power_cpu_watts, power_gpu_watts,
                hw_cpu_temp_c, hw_gpu_temp_c,
                batt_power_in_w, batt_power_out_w,
                primary_loaded_model, loaded_model_count, active_models_json, lm_api_ok
         FROM metric_samples ORDER BY ts DESC LIMIT 1`
      )
      .get();

    const sum1h = db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(prompt_tokens),0) AS pt, COALESCE(SUM(completion_tokens),0) AS ct,
                COALESCE(AVG(tps),0) AS avg_tps
         FROM completion_observations WHERE ts >= ?`
      )
      .get(h1) as { n: number; pt: number; ct: number; avg_tps: number };

    const sum24h = db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(prompt_tokens),0) AS pt, COALESCE(SUM(completion_tokens),0) AS ct,
                COALESCE(AVG(tps),0) AS avg_tps
         FROM completion_observations WHERE ts >= ?`
      )
      .get(h24) as { n: number; pt: number; ct: number; avg_tps: number };

    const topModels = db
      .prepare(
        `SELECT model, SUM(completion_tokens) AS ct, COUNT(*) AS n
         FROM completion_observations WHERE ts >= ? AND model IS NOT NULL AND TRIM(model) != ''
         GROUP BY model ORDER BY ct DESC LIMIT 5`
      )
      .all(h24);

    const recentErrors = db
      .prepare(
        `SELECT id, ts, type, payload FROM events
         WHERE ts >= ? AND type IN ('http_error','lms_error')
         ORDER BY ts DESC LIMIT 12`
      )
      .all(h24);

    const spark = db
      .prepare(
        `SELECT ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
                COALESCE(SUM(completion_tokens),0) AS completion_tokens
         FROM completion_observations WHERE ts >= ? AND ts <= ?
         GROUP BY bucket_ts ORDER BY bucket_ts ASC`
      )
      .all(h24, 3600000, 3600000, h24, h24, now);

    return {
      latest,
      completions1h: sum1h,
      completions24h: sum24h,
      topModels24h: topModels,
      recentErrors,
      spark24h: spark,
      psSummary: null,
      serverStatusText: "",
      listenHost: getRuntimeListenHost() ?? getListenHost(),
      listenPort: env.PORT,
      lmBaseUrl: env.LM_BASE_URL,
      proxyEnabled: effectiveProxyEnabled(),
      proxyPort: effectiveProxyEnabled() ? effectiveProxyPort() : null,
      sampleIntervalMs: effectiveSampleIntervalMs(),
      livePreviewMode: loadServerPrefs().livePreviewMode ?? "metadata",
    };
  });

  app.get("/api/live/activity", async (req) => {
    assertReadAuth(req);
    return {
      entries: getLiveActivitySnapshot(),
      mode: loadServerPrefs().livePreviewMode ?? "metadata",
    };
  });
}
