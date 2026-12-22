import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { env } from "../env.js";
import { migrate } from "./migrate.js";

let dbSingleton: Database.Database | null = null;

export function getDb(): Database.Database {
  if (dbSingleton) return dbSingleton;
  const resolved = path.resolve(env.DB_PATH);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const db = new Database(resolved);
  db.pragma("journal_mode = WAL");
  db.pragma(`busy_timeout = ${Math.max(0, env.SQLITE_BUSY_TIMEOUT_MS)}`);
  migrate(db);
  dbSingleton = db;
  return dbSingleton;
}

/** Close singleton (tests only). */
export function closeDb(): void {
  if (dbSingleton) {
    dbSingleton.close();
    dbSingleton = null;
  }
}

export function insertEvent(
  db: Database.Database,
  type: string,
  payload: Record<string, unknown>
): void {
  db.prepare(
    `INSERT INTO events (ts, type, payload) VALUES (?, ?, ?)`
  ).run(Date.now(), type, JSON.stringify(payload));
}

export type CompletionIngestChannel = "proxy" | "dashboard" | "lms_log";

export function insertCompletion(
  db: Database.Database,
  row: {
    /** Wall time for aggregates; defaults to ingest time. LM log lines should pass diagnostics `timestamp`. */
    ts?: number;
    model?: string;
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
    tps?: number;
    via_proxy: boolean;
    status_code?: number;
    path?: string;
    conversation_id?: string | null;
    /** LM-assigned id from response: native `response_id` (resp_…) when present, else OpenAI-compat root `id` (chatcmpl-…). */
    lm_studio_session_id?: string | null;
    /** Wall time from first upstream byte to stream end (SSE paths). */
    stream_elapsed_ms?: number | null;
    /** Wall time from stream start to first streamed output token chunk (SSE paths when detectable). */
    time_to_first_token_ms?: number | null;
    /** OpenAI-style `usage.prompt_tokens_details.cached_tokens` when LM Studio sends it. */
    prompt_cached_tokens?: number | null;
    /** Attribution: legacy proxy/dashboard rows may exist in DB; new rows use `lms_log` from `lms log` diagnostics. */
    ingest_channel?: CompletionIngestChannel | null;
  }
): void {
  const ch = row.ingest_channel ?? null;
  const now = Date.now();
  const rawTs = row.ts;
  const tsWall =
    typeof rawTs === "number" && Number.isFinite(rawTs)
      ? Math.min(Math.max(rawTs, now - 7 * 86_400_000), now + 120_000)
      : now;
  db.prepare(
    `INSERT INTO completion_observations
     (ts, model, prompt_tokens, completion_tokens, total_tokens, tps, via_proxy, status_code, path, conversation_id, lm_studio_session_id, stream_elapsed_ms, time_to_first_token_ms, prompt_cached_tokens, ingest_channel)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    tsWall,
    row.model ?? null,
    row.prompt_tokens ?? null,
    row.completion_tokens ?? null,
    row.total_tokens ?? null,
    row.tps ?? null,
    row.via_proxy ? 1 : 0,
    row.status_code ?? null,
    row.path ?? null,
    row.conversation_id ?? null,
    row.lm_studio_session_id ?? null,
    row.stream_elapsed_ms ?? null,
    row.time_to_first_token_ms ?? null,
    row.prompt_cached_tokens ?? null,
    ch
  );
}

export function insertChatTurnSnapshot(
  db: Database.Database,
  row: {
    ts: number;
    conversation_id: string;
    model: string;
    messages_json: string;
    assistant_text: string;
    prompt_tokens?: number | null;
    completion_tokens?: number | null;
    tps?: number | null;
    prompt_cached_tokens?: number | null;
  }
): void {
  db.prepare(
    `INSERT INTO chat_turn_snapshots
     (ts, conversation_id, model, messages_json, assistant_text, prompt_tokens, completion_tokens, tps, prompt_cached_tokens)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    row.ts,
    row.conversation_id.trim(),
    (row.model ?? "").trim() || null,
    row.messages_json,
    row.assistant_text,
    row.prompt_tokens ?? null,
    row.completion_tokens ?? null,
    row.tps ?? null,
    row.prompt_cached_tokens ?? null
  );
}

export function insertCacheLogEvent(
  db: Database.Database,
  row: {
    source?: string;
    model?: string | null;
    used_tokens: number;
    budget_tokens: number;
    lms_timestamp_ms?: number | null;
    raw_content?: string | null;
  }
): void {
  db.prepare(
    `INSERT INTO cache_log_events (ts, source, model, used_tokens, budget_tokens, lms_timestamp_ms, raw_content)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    Date.now(),
    row.source?.trim() || "server",
    row.model ?? null,
    row.used_tokens,
    row.budget_tokens,
    row.lms_timestamp_ms != null && Number.isFinite(row.lms_timestamp_ms)
      ? Math.round(row.lms_timestamp_ms)
      : null,
    row.raw_content ?? null
  );
}

/** Match server cache log lines to a diagnostics `timestamp` (seconds-scale skew tolerated). */
const CACHE_LOG_LMS_MATCH_BEFORE_MS = 120_000;
const CACHE_LOG_LMS_MATCH_AFTER_MS = 45_000;

/** Positive finite prompt cap for matching `used_tokens` to a completion (guards oversized log rows). */
function maxPromptTokensForCacheMatch(maxPromptTokens?: number | null): number | null {
  if (maxPromptTokens == null || !Number.isFinite(maxPromptTokens) || maxPromptTokens <= 0) {
    return null;
  }
  return Math.floor(maxPromptTokens);
}

function usedTokensFromCacheLogRow(row: unknown): number | null {
  const r = row as { used_tokens?: number } | undefined;
  if (!r || typeof r.used_tokens !== "number" || !Number.isFinite(r.used_tokens)) return null;
  return Math.max(0, Math.floor(r.used_tokens));
}

/**
 * Infer prompt KV cache usage when the HTTP `usage` object omits `cached_tokens`.
 * Matches `cache_log_events` rows (from `lms log stream` / server "Prompt cache: using X/Y…")
 * by server receipt time `ts` in `[windowStartTs, windowEndTs]`. Concurrent completions can
 * pick the wrong row; callers should use a tight window around stream end.
 */
export function lookupPromptCacheUsedFromLogEvents(
  db: Database.Database,
  opts: {
    windowStartTs: number;
    windowEndTs: number;
    maxPromptTokens?: number | null;
  }
): number | null {
  const { windowStartTs, windowEndTs, maxPromptTokens } = opts;
  const maxP = maxPromptTokensForCacheMatch(maxPromptTokens);
  const row = (
    maxP == null
      ? db
          .prepare(
            `SELECT used_tokens FROM cache_log_events
             WHERE ts >= ? AND ts <= ? AND used_tokens > 0
             ORDER BY ts DESC
             LIMIT 1`,
          )
          .get(windowStartTs, windowEndTs)
      : db
          .prepare(
            `SELECT used_tokens FROM cache_log_events
             WHERE ts >= ? AND ts <= ? AND used_tokens > 0
               AND used_tokens <= ? * 2 + 8
             ORDER BY ts DESC
             LIMIT 1`,
          )
          .get(windowStartTs, windowEndTs, maxP)
  );
  return usedTokensFromCacheLogRow(row);
}

/**
 * Same source as {@link lookupPromptCacheUsedFromLogEvents}, but matches **`cache_log_events.lms_timestamp_ms`**
 * (from server NDJSON `timestamp`) to the diagnostics event clock — often tighter than wall-clock **`ts`** alone.
 */
export function lookupPromptCacheUsedFromLogEventsNearLmsTimestamp(
  db: Database.Database,
  opts: { lmsEventMs: number; maxPromptTokens?: number | null }
): number | null {
  const { lmsEventMs, maxPromptTokens } = opts;
  if (!Number.isFinite(lmsEventMs)) return null;
  const lo = Math.floor(lmsEventMs - CACHE_LOG_LMS_MATCH_BEFORE_MS);
  const hi = Math.ceil(lmsEventMs + CACHE_LOG_LMS_MATCH_AFTER_MS);
  const maxP = maxPromptTokensForCacheMatch(maxPromptTokens);
  const row = (
    maxP == null
      ? db
          .prepare(
            `SELECT used_tokens FROM cache_log_events
             WHERE lms_timestamp_ms IS NOT NULL
               AND lms_timestamp_ms >= ? AND lms_timestamp_ms <= ?
               AND used_tokens > 0
             ORDER BY lms_timestamp_ms DESC
             LIMIT 1`,
          )
          .get(lo, hi)
      : db
          .prepare(
            `SELECT used_tokens FROM cache_log_events
             WHERE lms_timestamp_ms IS NOT NULL
               AND lms_timestamp_ms >= ? AND lms_timestamp_ms <= ?
               AND used_tokens > 0
               AND used_tokens <= ? * 2 + 8
             ORDER BY lms_timestamp_ms DESC
             LIMIT 1`,
          )
          .get(lo, hi, maxP)
  );
  return usedTokensFromCacheLogRow(row);
}

export type MetricSampleRow = {
  cpu_percent: number | null;
  cpu_perf_percent?: number | null;
  cpu_eff_percent?: number | null;
  mem_used_bytes: number | null;
  mem_total_bytes: number | null;
  disk_free_bytes: number | null;
  /** Volume capacity in bytes for the same mount as `disk_free_bytes` (systeminformation `size`). */
  disk_total_bytes?: number | null;
  disk_path: string | null;
  net_rx_bps: number | null;
  net_tx_bps: number | null;
  gpu_util: number | null;
  /** Fan telemetry: numeric value; meaning in `gpu_fan_unit` (rpm, percent, ambiguous). */
  gpu_fan_speed?: number | null;
  gpu_fan_unit?: string | null;
  /** macmon `sys_power` / `all_power` or root powermetrics — not the same as battery pack draw. */
  power_platform_watts?: number | null;
  power_cpu_watts?: number | null;
  power_gpu_watts?: number | null;
  active_models_json?: string | null;
  primary_loaded_model?: string | null;
  loaded_model_count?: number | null;
  gpu_controllers_json?: string | null;
  /** JSON array of per-GPU metrics (`GpuMetric[]`). */
  gpus_json?: string | null;
  gpu_count?: number | null;
  total_gpu_vram_used_bytes?: number | null;
  total_gpu_vram_total_bytes?: number | null;
  total_gpu_power_watts?: number | null;
  avg_gpu_temp_c?: number | null;
  /** Package / die CPU temp (°C) from macmon-style telemetry when available. */
  hw_cpu_temp_c?: number | null;
  /** GPU die temp (°C) from macmon-style telemetry when available. */
  hw_gpu_temp_c?: number | null;
  /** VRAM or framebuffer usage from `si.graphics()` primary controller when exposed (often null on Apple Silicon). */
  gpu_mem_used_bytes?: number | null;
  /** VRAM capacity from the same controller (`memoryTotal` / `vram` in MiB/MB from systeminformation). */
  gpu_mem_total_bytes?: number | null;
  /** Estimated power flowing into the battery pack (W), when current telemetry is valid. */
  batt_power_in_w?: number | null;
  /** Estimated power drawn from the battery pack (W), when current telemetry is valid. */
  batt_power_out_w?: number | null;
  ps_json: string | null;
  ls_json?: string | null;
  models_json: string | null;
  lm_api_ok: boolean;
};

export function insertMetricSample(db: Database.Database, row: MetricSampleRow): void {
  db.prepare(
    `INSERT INTO metric_samples
     (ts, cpu_percent, cpu_perf_percent, cpu_eff_percent, mem_used_bytes, mem_total_bytes,
      disk_free_bytes, disk_total_bytes, disk_path, net_rx_bps, net_tx_bps, gpu_util, gpu_fan_speed, gpu_fan_unit,
      power_platform_watts, power_cpu_watts, power_gpu_watts,
      active_models_json, primary_loaded_model, loaded_model_count, gpu_controllers_json,
      gpus_json, gpu_count, total_gpu_vram_used_bytes, total_gpu_vram_total_bytes,
      total_gpu_power_watts, avg_gpu_temp_c,
      hw_cpu_temp_c, hw_gpu_temp_c,
      gpu_mem_used_bytes, gpu_mem_total_bytes,
      batt_power_in_w, batt_power_out_w,
      ps_json, ls_json, models_json, lm_api_ok)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    Date.now(),
    row.cpu_percent,
    row.cpu_perf_percent ?? null,
    row.cpu_eff_percent ?? null,
    row.mem_used_bytes,
    row.mem_total_bytes,
    row.disk_free_bytes,
    row.disk_total_bytes ?? null,
    row.disk_path,
    row.net_rx_bps,
    row.net_tx_bps,
    row.gpu_util,
    row.gpu_fan_speed ?? null,
    row.gpu_fan_unit ?? null,
    row.power_platform_watts ?? null,
    row.power_cpu_watts ?? null,
    row.power_gpu_watts ?? null,
    row.active_models_json ?? null,
    row.primary_loaded_model ?? null,
    row.loaded_model_count ?? null,
    row.gpu_controllers_json ?? null,
    row.gpus_json ?? null,
    row.gpu_count ?? null,
    row.total_gpu_vram_used_bytes ?? null,
    row.total_gpu_vram_total_bytes ?? null,
    row.total_gpu_power_watts ?? null,
    row.avg_gpu_temp_c ?? null,
    row.hw_cpu_temp_c ?? null,
    row.hw_gpu_temp_c ?? null,
    row.gpu_mem_used_bytes ?? null,
    row.gpu_mem_total_bytes ?? null,
    row.batt_power_in_w ?? null,
    row.batt_power_out_w ?? null,
    row.ps_json,
    row.ls_json ?? null,
    row.models_json,
    row.lm_api_ok ? 1 : 0
  );
}

export function pruneOldSamples(db: Database.Database, retentionMs: number): void {
  const cutoff = Date.now() - retentionMs;
  db.prepare(`DELETE FROM metric_samples WHERE ts < ?`).run(cutoff);
  db.prepare(`DELETE FROM events WHERE ts < ?`).run(cutoff);
  db.prepare(`DELETE FROM completion_observations WHERE ts < ?`).run(cutoff);
  db.prepare(`DELETE FROM cache_log_events WHERE ts < ?`).run(cutoff);
}

export function rollupDay(db: Database.Database, day: string): void {
  const start = new Date(`${day}T00:00:00.000Z`).getTime();
  const end = start + 86_400_000;
  const agg = db
    .prepare(
      `SELECT
         COALESCE(SUM(prompt_tokens), 0) AS pt,
         COALESCE(SUM(completion_tokens), 0) AS ct,
         COUNT(*) AS cc
       FROM completion_observations
       WHERE ts >= ? AND ts < ?`
    )
    .get(start, end) as { pt: number; ct: number; cc: number };

  const httpErr = db
    .prepare(
      `SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND ts < ? AND type = 'http_error'`
    )
    .get(start, end) as { c: number };

  const lmsErr = db
    .prepare(
      `SELECT COUNT(*) AS c FROM events WHERE ts >= ? AND ts < ? AND type = 'lms_error'`
    )
    .get(start, end) as { c: number };

  db.prepare(
    `INSERT INTO rollups_daily (day, prompt_tokens, completion_tokens, completion_count, http_errors, lms_errors)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(day) DO UPDATE SET
       prompt_tokens = excluded.prompt_tokens,
       completion_tokens = excluded.completion_tokens,
       completion_count = excluded.completion_count,
       http_errors = excluded.http_errors,
       lms_errors = excluded.lms_errors`
  ).run(day, agg.pt, agg.ct, agg.cc, httpErr.c, lmsErr.c);
}
