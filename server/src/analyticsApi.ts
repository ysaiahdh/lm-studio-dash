import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { env } from "./env.js";
import { assertReadAuth } from "./auth.js";
import { getDb } from "./db/index.js";
import { getRuntimeListenHost, getListenHost, getLivePreviewMode } from "./serverPrefs.js";
import { effectiveProxyEnabled, effectiveProxyPort } from "./runtimeSettings.js";
import { effectiveSampleIntervalMs } from "./effectiveTelemetry.js";
import { getLiveActivitySnapshot } from "./liveActivity.js";
import { attachGpuFields } from "./gpuApiShape.js";
import { buildActiveModelsSnapshot } from "./activeModelsApi.js";

const rangeQuery = z.object({
  from: z.coerce.number(),
  to: z.coerce.number(),
  model: z.string().optional(),
  models: z.string().optional(),
  /** `lms_log` = LM diagnostics ingest only; `any` = all rows (default), including legacy null `ingest_channel`. */
  ingestChannel: z.enum(["any", "lms_log"]).optional().default("any"),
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

function ingestChannelClause(v: string): { sql: string; args: (string | number)[] } {
  if (v === "lms_log") return { sql: ` AND ingest_channel = 'lms_log'`, args: [] };
  return { sql: "", args: [] };
}

function pathPrefixClause(prefix: string | undefined): { sql: string; args: (string | number)[] } {
  if (!prefix?.trim()) return { sql: "", args: [] };
  return { sql: " AND path LIKE ?", args: [`${prefix.trim()}%`] };
}

/** Prefer UI thread id; else LM session id (diagnostics often omit `conversation_id`). */
const SQL_THREAD_OR_CONV = `COALESCE(NULLIF(TRIM(conversation_id), ''), NULLIF(TRIM(lm_studio_session_id), ''))`;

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
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...icf.args, ...pf.args];
    const row = db
      .prepare(
        `SELECT
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS total_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps,
           COALESCE(MAX(tps), 0) AS max_tps,
           COUNT(CASE WHEN tps IS NOT NULL THEN 1 END) AS tps_samples,
           COUNT(DISTINCT NULLIF(${SQL_THREAD_OR_CONV}, '')) AS unique_conversations,
           COUNT(CASE WHEN NULLIF(${SQL_THREAD_OR_CONV}, '') IS NOT NULL THEN 1 END) AS n_with_thread_id,
           CASE
             WHEN COUNT(DISTINCT NULLIF(${SQL_THREAD_OR_CONV}, '')) > 0 THEN
               CAST(COALESCE(SUM(completion_tokens), 0) AS REAL) / COUNT(DISTINCT NULLIF(${SQL_THREAD_OR_CONV}, ''))
             ELSE NULL
           END AS avg_completion_tokens_per_thread,
           COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS unique_lm_studio_sessions,
           COUNT(CASE WHEN lm_studio_session_id IS NOT NULL AND TRIM(lm_studio_session_id) != '' THEN 1 END) AS n_with_lm_studio_session_id,
           CASE
             WHEN COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) > 0 THEN
               CAST(COALESCE(SUM(completion_tokens), 0) AS REAL) / COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), ''))
             ELSE NULL
           END AS avg_completion_tokens_per_lm_session,
           COUNT(CASE WHEN prompt_cached_tokens IS NOT NULL THEN 1 END) AS n_with_api_cached,
           COALESCE(SUM(CASE WHEN prompt_cached_tokens IS NOT NULL THEN prompt_cached_tokens END), 0) AS sum_api_cached_tokens,
           COALESCE(SUM(CASE WHEN prompt_cached_tokens IS NOT NULL THEN prompt_tokens END), 0) AS sum_prompt_tokens_api_cached
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${icf.sql}${pf.sql}`
      )
      .get(...args) as {
      n: number;
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
      avg_tps: number;
      max_tps: number;
      tps_samples: number;
      unique_conversations: number;
      n_with_thread_id: number;
      avg_completion_tokens_per_thread: number | null;
      unique_lm_studio_sessions: number;
      n_with_lm_studio_session_id: number;
      avg_completion_tokens_per_lm_session: number | null;
      n_with_api_cached: number;
      sum_api_cached_tokens: number;
      sum_prompt_tokens_api_cached: number;
    };

    const errors = db
      .prepare(
        `SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND ts <= ? AND type = 'http_error'`
      )
      .get(from, to) as { c: number };

    const uniqModels = db
      .prepare(
        `SELECT COUNT(DISTINCT model) AS c FROM completion_observations
         WHERE ts >= ? AND ts <= ? AND model IS NOT NULL AND TRIM(model) != ''${mf.sql}${icf.sql}${pf.sql}`
      )
      .get(from, to, ...mf.args, ...icf.args, ...pf.args) as { c: number };

    const lmLogCache = db
      .prepare(
        `SELECT COUNT(*) AS n_events,
                COALESCE(SUM(used_tokens), 0) AS sum_used,
                COALESCE(SUM(budget_tokens), 0) AS sum_budget
         FROM cache_log_events
         WHERE ts >= ? AND ts <= ?`
      )
      .get(from, to) as {
      n_events: number;
      sum_used: number;
      sum_budget: number;
    };

    return {
      ...row,
      http_errors: errors.c,
      unique_models: uniqModels.c,
      lm_log_cache: {
        ...lmLogCache,
        note: "From lms log stream (server JSON). Not filtered by model/path/ingestChannel; approximate vs completions.",
      },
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
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();
    const args = [from, bucketMs, bucketMs, from, from, to, ...mf.args, ...icf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           COUNT(*) AS observation_n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps,
           COALESCE(MAX(tps), 0) AS max_tps,
           AVG(CASE WHEN time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS avg_ttft_ms,
           COUNT(CASE WHEN time_to_first_token_ms IS NOT NULL THEN 1 END) AS ttft_samples,
           COALESCE(SUM(CASE WHEN prompt_cached_tokens IS NOT NULL THEN prompt_cached_tokens END), 0) AS api_cached_tokens,
           COUNT(CASE WHEN prompt_cached_tokens IS NOT NULL THEN 1 END) AS api_cached_rows
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${icf.sql}${pf.sql}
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

  const timeseriesExtra = rangeQuery.merge(
    z.object({
      maxPoints: z.coerce.number().min(16).max(800).default(200),
      topModels: z.coerce.number().int().min(1).max(12).default(6),
    }),
  );

  app.get("/api/analytics/timeseries-by-model", async (req, reply) => {
    assertReadAuth(req);
    const q = timeseriesExtra.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, maxPoints, topModels } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const modelsFilter = parseModels(q.data);
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();

    let modelList: string[];
    if (modelsFilter?.length) {
      modelList = modelsFilter.slice(0, 12);
    } else {
      const topRows = db
        .prepare(
          `SELECT TRIM(model) AS model
           FROM completion_observations
           WHERE ts >= ? AND ts <= ?
             AND model IS NOT NULL AND TRIM(model) != ''
             ${icf.sql}${pf.sql}
           GROUP BY TRIM(model)
           ORDER BY SUM(completion_tokens) DESC
           LIMIT ?`
        )
        .all(from, to, ...icf.args, ...pf.args, topModels) as { model: string }[];
      modelList = topRows.map((r) => r.model).filter(Boolean);
    }

    if (!modelList.length) {
      return { bucketMs, models: [], rows: [] };
    }

    const ph = modelList.map(() => "?").join(", ");
    const args: (string | number)[] = [
      from,
      bucketMs,
      bucketMs,
      from,
      from,
      to,
      ...modelList,
      ...icf.args,
      ...pf.args,
    ];
    const rows = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           TRIM(model) AS model,
           COUNT(*) AS observation_n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           AVG(CASE WHEN tps IS NOT NULL AND tps >= 0 THEN tps END) AS avg_tps,
           AVG(CASE WHEN time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS avg_ttft_ms,
           AVG(CASE WHEN stream_elapsed_ms IS NOT NULL THEN stream_elapsed_ms END) AS avg_latency_ms,
           COUNT(CASE WHEN time_to_first_token_ms IS NOT NULL THEN 1 END) AS ttft_samples
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?
           AND TRIM(model) IN (${ph})${icf.sql}${pf.sql}
         GROUP BY bucket_ts, TRIM(model)
         ORDER BY bucket_ts ASC, model ASC`
      )
      .all(...args);
    return { bucketMs, models: modelList, rows };
  });

  app.get("/api/analytics/timeseries-sessions", async (req, reply) => {
    assertReadAuth(req);
    const q = timeseriesExtra.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, maxPoints } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const span = to - from;
    const bucketMs = Math.max(60_000, Math.floor(span / maxPoints));
    const db = getDb();
    const args: (string | number)[] = [from, bucketMs, bucketMs, from, from, to, ...mf.args, ...icf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           ((CAST(ts AS INTEGER) - ?) / ?) * ? + ? AS bucket_ts,
           COUNT(*) AS observation_n,
           COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS unique_lm_sessions,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           AVG(CASE WHEN tps IS NOT NULL AND tps >= 0 THEN tps END) AS avg_tps,
           AVG(CASE WHEN time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS avg_ttft_ms,
           COUNT(CASE WHEN time_to_first_token_ms IS NOT NULL THEN 1 END) AS ttft_samples
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${icf.sql}${pf.sql}
         GROUP BY bucket_ts
         ORDER BY bucket_ts ASC`
      )
      .all(...args);
    return { bucketMs, rows };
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
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT
           model,
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(AVG(tps), 0) AS avg_tps,
           AVG(CASE WHEN time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS avg_ttft_ms,
           COUNT(CASE WHEN time_to_first_token_ms IS NOT NULL THEN 1 END) AS ttft_samples,
           COUNT(CASE WHEN prompt_cached_tokens IS NOT NULL THEN 1 END) AS n_with_api_cached,
           COALESCE(SUM(CASE WHEN prompt_cached_tokens IS NOT NULL THEN prompt_cached_tokens END), 0) AS sum_api_cached_tokens,
           AVG(CASE WHEN stream_elapsed_ms IS NOT NULL THEN stream_elapsed_ms END) AS avg_latency_ms
         FROM completion_observations
         WHERE ts >= ? AND ts <= ? AND model IS NOT NULL AND TRIM(model) != ''${icf.sql}${pf.sql}
         GROUP BY model
         ORDER BY completion_tokens DESC
         LIMIT 40`
      )
      .all(from, to, ...icf.args, ...pf.args);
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
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const tail = ` AND model IS NOT NULL AND TRIM(model) != ''${mf.sql}${icf.sql}${pf.sql}`;
    const baseArgs = [from, to, ...mf.args, ...icf.args, ...pf.args];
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
    const byTtft = db
      .prepare(
        `SELECT model, AVG(time_to_first_token_ms) AS avg_ttft_ms, COUNT(*) AS n
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${tail} AND time_to_first_token_ms IS NOT NULL
         GROUP BY model HAVING COUNT(*) >= 3
         ORDER BY avg_ttft_ms ASC LIMIT 10`
      )
      .all(...baseArgs);
    return {
      topByCompletionTokens: byCompletion,
      topByPromptTokens: byPrompt,
      topByTotalTokens: byTotal,
      topByAvgTps: byTps,
      topByAvgTtft: byTtft,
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
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...icf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           strftime('%Y-%m-%d', datetime(CAST(ts AS REAL) / 1000, 'unixepoch')) AS day,
           COUNT(*) AS n,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${icf.sql}${pf.sql}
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
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...icf.args, ...pf.args];
    const rows = db
      .prepare(
        `SELECT
           CAST(strftime('%H', datetime(CAST(ts AS REAL) / 1000, 'unixepoch')) AS INTEGER) AS hour,
           CAST(strftime('%w', datetime(CAST(ts AS REAL) / 1000, 'unixepoch')) AS INTEGER) AS dow,
           COUNT(*) AS n,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COUNT(DISTINCT NULLIF(${SQL_THREAD_OR_CONV}, '')) AS uniq_conversations,
           COUNT(DISTINCT NULLIF(TRIM(model), '')) AS uniq_models,
           COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS uniq_lm_studio_sessions
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?${mf.sql}${icf.sql}${pf.sql}
         GROUP BY hour, dow`
      )
      .all(...args);
    return { rows };
  });

  const sessionsQuery = rangeQuery.merge(
    z.object({
      limit: z.coerce.number().int().min(1).max(500).default(150),
    })
  );

  app.get("/api/analytics/sessions", async (req, reply) => {
    assertReadAuth(req);
    const q = sessionsQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, limit } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...icf.args, ...pf.args, limit];
    const rows = db
      .prepare(
        `SELECT
           TRIM(lm_studio_session_id) AS lm_studio_session_id,
           COUNT(*) AS n,
           COALESCE(SUM(COALESCE(prompt_tokens, 0)), 0) AS prompt_tokens,
           COALESCE(SUM(COALESCE(completion_tokens, 0)), 0) AS completion_tokens,
           AVG(CASE WHEN tps IS NOT NULL AND tps >= 0 THEN tps END) AS avg_tps,
           MIN(ts) AS first_ts,
           MAX(ts) AS last_ts,
           (MAX(ts) - MIN(ts)) AS wall_span_ms,
           AVG(CASE WHEN time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS avg_ttft_ms,
           AVG(CASE WHEN stream_elapsed_ms IS NOT NULL THEN stream_elapsed_ms END) AS avg_stream_ms,
           COUNT(CASE WHEN prompt_cached_tokens IS NOT NULL THEN 1 END) AS n_with_api_cached,
           COALESCE(SUM(CASE WHEN prompt_cached_tokens IS NOT NULL THEN prompt_cached_tokens END), 0) AS sum_api_cached_tokens
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?
           AND lm_studio_session_id IS NOT NULL
           AND TRIM(lm_studio_session_id) != ''${mf.sql}${icf.sql}${pf.sql}
         GROUP BY TRIM(lm_studio_session_id)
         ORDER BY last_ts DESC
         LIMIT ?`
      )
      .all(...args);
    return { rows };
  });

  app.get("/api/analytics/conversations", async (req, reply) => {
    assertReadAuth(req);
    const q = sessionsQuery.safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const { from, to, limit } = q.data;
    if (to <= from) {
      reply.code(400);
      return { error: "Invalid time range" };
    }
    const models = parseModels(q.data);
    const mf = modelFilterClause(models);
    const icf = ingestChannelClause(q.data.ingestChannel);
    const pf = pathPrefixClause(q.data.pathPrefix);
    const db = getDb();
    const args: (string | number)[] = [from, to, ...mf.args, ...icf.args, ...pf.args, limit];
    const rows = db
      .prepare(
        `SELECT
           ${SQL_THREAD_OR_CONV} AS conversation_id,
           COUNT(*) AS n,
           COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS n_lm_sessions,
           COALESCE(SUM(COALESCE(prompt_tokens, 0)), 0) AS prompt_tokens,
           COALESCE(SUM(COALESCE(completion_tokens, 0)), 0) AS completion_tokens,
           AVG(CASE WHEN tps IS NOT NULL AND tps >= 0 THEN tps END) AS avg_tps,
           MIN(ts) AS first_ts,
           MAX(ts) AS last_ts,
           (MAX(ts) - MIN(ts)) AS wall_span_ms,
           AVG(CASE WHEN time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS avg_ttft_ms,
           AVG(CASE WHEN stream_elapsed_ms IS NOT NULL THEN stream_elapsed_ms END) AS avg_stream_ms,
           COUNT(CASE WHEN prompt_cached_tokens IS NOT NULL THEN 1 END) AS n_with_api_cached,
           COALESCE(SUM(CASE WHEN prompt_cached_tokens IS NOT NULL THEN prompt_cached_tokens END), 0) AS sum_api_cached_tokens
         FROM completion_observations
         WHERE ts >= ? AND ts <= ?
           AND NULLIF(${SQL_THREAD_OR_CONV}, '') IS NOT NULL${mf.sql}${icf.sql}${pf.sql}
         GROUP BY ${SQL_THREAD_OR_CONV}
         ORDER BY last_ts DESC
         LIMIT ?`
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
           AVG(power_platform_watts) AS power_platform_watts,
           AVG(power_cpu_watts) AS power_cpu_watts,
           AVG(power_gpu_watts) AS power_gpu_watts,
           AVG(hw_cpu_temp_c) AS hw_cpu_temp_c,
           AVG(hw_gpu_temp_c) AS hw_gpu_temp_c,
           AVG(gpu_mem_used_bytes) AS gpu_mem_used_bytes,
           AVG(gpu_mem_total_bytes) AS gpu_mem_total_bytes,
           AVG(total_gpu_vram_used_bytes) AS total_gpu_vram_used_bytes,
           AVG(total_gpu_vram_total_bytes) AS total_gpu_vram_total_bytes,
           AVG(total_gpu_power_watts) AS total_gpu_power_watts,
           AVG(avg_gpu_temp_c) AS avg_gpu_temp_c,
           MAX(gpu_count) AS gpu_count,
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

  app.get("/api/models/active", async (req, reply) => {
    assertReadAuth(req);
    const q = z
      .object({ windowMinutes: z.coerce.number().min(1).max(1440).optional() })
      .safeParse(req.query);
    if (!q.success) {
      reply.code(400);
      return { error: q.error.flatten() };
    }
    const windowMs =
      q.data.windowMinutes != null ? q.data.windowMinutes * 60_000 : undefined;
    return buildActiveModelsSnapshot(getDb(), { windowMs });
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
                power_platform_watts, power_cpu_watts, power_gpu_watts,
                hw_cpu_temp_c, hw_gpu_temp_c,
                gpu_mem_used_bytes, gpu_mem_total_bytes,
                gpus_json, gpu_count, total_gpu_vram_used_bytes, total_gpu_vram_total_bytes,
                total_gpu_power_watts, avg_gpu_temp_c, gpu_controllers_json,
                batt_power_in_w, batt_power_out_w,
                primary_loaded_model, loaded_model_count, active_models_json, lm_api_ok
         FROM metric_samples ORDER BY ts DESC LIMIT 1`
      )
      .get() as Record<string, unknown> | undefined;

    const sum1h = db
      .prepare(
        `SELECT COUNT(*) AS n, COALESCE(SUM(prompt_tokens),0) AS pt, COALESCE(SUM(completion_tokens),0) AS ct,
                COALESCE(AVG(tps),0) AS avg_tps
         FROM completion_observations WHERE ts >= ? AND ingest_channel = 'lms_log'`
      )
      .get(h1) as { n: number; pt: number; ct: number; avg_tps: number };

    const sum24h = db
      .prepare(
        `SELECT COUNT(*) AS n,
                COALESCE(SUM(prompt_tokens),0) AS pt,
                COALESCE(SUM(completion_tokens),0) AS ct,
                COALESCE(AVG(tps),0) AS avg_tps,
                COUNT(DISTINCT NULLIF(TRIM(model), '')) AS uniq_models,
                COUNT(DISTINCT NULLIF(${SQL_THREAD_OR_CONV}, '')) AS uniq_conversations,
                COUNT(DISTINCT NULLIF(TRIM(lm_studio_session_id), '')) AS uniq_lm_sessions
         FROM completion_observations WHERE ts >= ? AND ingest_channel = 'lms_log'`
      )
      .get(h24) as {
      n: number;
      pt: number;
      ct: number;
      avg_tps: number;
      uniq_models: number;
      uniq_conversations: number;
      uniq_lm_sessions: number;
    };

    const errorEvents24h = db
      .prepare(
        `SELECT COUNT(*) AS c FROM events
         WHERE ts >= ? AND type IN ('http_error','lms_error')`
      )
      .get(h24) as { c: number };

    const topModels = db
      .prepare(
        `SELECT model, SUM(completion_tokens) AS ct, COUNT(*) AS n
         FROM completion_observations WHERE ts >= ? AND model IS NOT NULL AND TRIM(model) != ''
           AND ingest_channel = 'lms_log'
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
         FROM completion_observations WHERE ts >= ? AND ts <= ? AND ingest_channel = 'lms_log'
         GROUP BY bucket_ts ORDER BY bucket_ts ASC`
      )
      .all(h24, 3600000, 3600000, h24, h24, now);

    return {
      latest: latest ? attachGpuFields(latest) : null,
      activeModels: buildActiveModelsSnapshot(db, { now }).models,
      completions1h: sum1h,
      completions24h: sum24h,
      errorEvents24h: errorEvents24h.c,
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
      livePreviewMode: getLivePreviewMode(),
    };
  });

  app.get("/api/live/activity", async (req) => {
    assertReadAuth(req);
    return {
      entries: getLiveActivitySnapshot(),
      mode: getLivePreviewMode(),
    };
  });
}
