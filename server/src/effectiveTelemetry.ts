import { env } from "./env.js";
import { loadServerPrefs, mergeTelemetryPrefs, type TelemetryPrefs } from "./serverPrefs.js";

/** Snapshot passed into powermetrics / macmon helpers (paths stay env-only). */
export type TelemetrySamplingConfig = {
  sampleIntervalMs: number;
  lmPollIntervalMs: number;
  metricsJsonMaxChars: number;
  metricsRetentionDays: number;
  lmsPsCacheMs: number;
  lmDashPowermetrics: "off" | "on" | "auto";
  lmDashPowermetricsIntervalMs: number;
  lmDashPowermetricsFan: "off" | "on" | "auto";
  lmDashIsmc: "off" | "on" | "auto";
  lmDashIsmcIntervalMs: number;
  lmDashMacmon: "off" | "on" | "auto";
  lmDashMacmonIntervalMs: number;
  lmDashMacmonSampleMs: number;
  lmDashMacmonPipeSamples: number;
  lmDashMacmonUrl: string | undefined;
  lmDashPowermetricsPath: string | undefined;
  lmDashMacmonPath: string | undefined;
  lmDashIsmcPath: string | undefined;
  cacheLogIngest: boolean;
};

function num(
  v: unknown,
  min: number,
  max: number,
  fallback: number
): number {
  if (typeof v !== "number" || !Number.isFinite(v)) return fallback;
  const n = Math.floor(v);
  return Math.min(max, Math.max(min, n));
}

function tri(
  v: unknown,
  fallback: "off" | "on" | "auto"
): "off" | "on" | "auto" {
  if (v === "off" || v === "on" || v === "auto") return v;
  return fallback;
}

export function effectiveSampleIntervalMs(): number {
  return num(loadServerPrefs().telemetry?.sampleIntervalMs, 500, 60_000, env.SAMPLE_INTERVAL_MS);
}

/** Min spacing for sampler `GET {LM_BASE_URL}/api/v0/models` (catalog blob in `models_json`). `lms ps` can run on the shorter `LM_POLL_DEFAULT_FLOOR_MS` cadence. */
export const LM_MODELS_CATALOG_POLL_FLOOR_MS = 300_000;

/**
 * When `LM_POLL_INTERVAL_MS` is unset, run `lms ps` in the sampler at most this often (not every hardware tick).
 * HTTP catalog uses {@link LM_MODELS_CATALOG_POLL_FLOOR_MS} separately.
 */
export const LM_POLL_DEFAULT_FLOOR_MS = 30_000;

export function effectiveLmPollIntervalMs(): number {
  const sample = effectiveSampleIntervalMs();
  const envPoll = env.LM_POLL_INTERVAL_MS;
  const fromEnv =
    envPoll != null && Number.isFinite(envPoll)
      ? envPoll
      : Math.max(sample, LM_POLL_DEFAULT_FLOOR_MS);
  const raw = loadServerPrefs().telemetry?.lmPollIntervalMs;
  if (typeof raw !== "number" || !Number.isFinite(raw)) return Math.max(sample, fromEnv);
  const n = Math.floor(raw);
  const clamped = Math.min(600_000, Math.max(500, n));
  return Math.max(sample, clamped);
}

export function effectiveMetricsJsonMaxChars(): number {
  return num(loadServerPrefs().telemetry?.metricsJsonMaxChars, 2048, 2_000_000, env.METRICS_JSON_MAX_CHARS);
}

export function effectiveMetricsRetentionDays(): number {
  return num(loadServerPrefs().telemetry?.retentionDays, 1, 3650, env.METRICS_RETENTION_DAYS);
}

export function effectiveLmsPsCacheMs(): number {
  return num(loadServerPrefs().telemetry?.lmsPsCacheMs, 0, 120_000, env.LMS_PS_CACHE_MS);
}

export function effectiveLmDashPowermetrics(): "off" | "on" | "auto" {
  return tri(loadServerPrefs().telemetry?.lmDashPowermetrics, env.LM_DASH_POWERMETRICS);
}

export function effectiveLmDashPowermetricsIntervalMs(): number {
  return num(
    loadServerPrefs().telemetry?.lmDashPowermetricsIntervalMs,
    5000,
    300_000,
    env.LM_DASH_POWERMETRICS_INTERVAL_MS
  );
}

export function effectiveLmDashPowermetricsFan(): "off" | "on" | "auto" {
  return tri(loadServerPrefs().telemetry?.lmDashPowermetricsFan, env.LM_DASH_POWERMETRICS_FAN);
}

export function effectiveLmDashIsmc(): "off" | "on" | "auto" {
  return tri(undefined, env.LM_DASH_ISMC);
}

export function effectiveLmDashIsmcIntervalMs(): number {
  return num(env.LM_DASH_ISMC_INTERVAL_MS, 5000, 300_000, 25_000);
}

export function effectiveLmDashMacmon(): "off" | "on" | "auto" {
  return tri(loadServerPrefs().telemetry?.lmDashMacmon, env.LM_DASH_MACMON);
}

export function effectiveLmDashMacmonIntervalMs(): number {
  return num(
    loadServerPrefs().telemetry?.lmDashMacmonIntervalMs,
    2000,
    120_000,
    env.LM_DASH_MACMON_INTERVAL_MS
  );
}

export function effectiveLmDashMacmonSampleMs(): number {
  return num(loadServerPrefs().telemetry?.lmDashMacmonSampleMs, 200, 5000, env.LM_DASH_MACMON_SAMPLE_MS);
}

export function effectiveLmDashMacmonPipeSamples(): number {
  return num(loadServerPrefs().telemetry?.lmDashMacmonPipeSamples, 1, 12, env.LM_DASH_MACMON_PIPE_SAMPLES);
}

export function effectiveLmDashMacmonUrl(): string | undefined {
  const u = loadServerPrefs().telemetry?.lmDashMacmonUrl;
  if (typeof u === "string" && u.trim().length > 0) return u.trim();
  return env.LM_DASH_MACMON_URL?.trim() || undefined;
}

export function effectiveLmDashCacheLogIngest(): boolean {
  const p = loadServerPrefs().telemetry?.cacheLogIngest;
  if (typeof p === "boolean") return p;
  return env.LM_DASH_CACHE_LOG_INGEST;
}

export function getTelemetrySamplingConfig(): TelemetrySamplingConfig {
  const sample = effectiveSampleIntervalMs();
  return {
    sampleIntervalMs: sample,
    lmPollIntervalMs: effectiveLmPollIntervalMs(),
    metricsJsonMaxChars: effectiveMetricsJsonMaxChars(),
    metricsRetentionDays: effectiveMetricsRetentionDays(),
    lmsPsCacheMs: effectiveLmsPsCacheMs(),
    lmDashPowermetrics: effectiveLmDashPowermetrics(),
    lmDashPowermetricsIntervalMs: effectiveLmDashPowermetricsIntervalMs(),
    lmDashPowermetricsFan: effectiveLmDashPowermetricsFan(),
    lmDashIsmc: effectiveLmDashIsmc(),
    lmDashIsmcIntervalMs: effectiveLmDashIsmcIntervalMs(),
    lmDashMacmon: effectiveLmDashMacmon(),
    lmDashMacmonIntervalMs: effectiveLmDashMacmonIntervalMs(),
    lmDashMacmonSampleMs: effectiveLmDashMacmonSampleMs(),
    lmDashMacmonPipeSamples: effectiveLmDashMacmonPipeSamples(),
    lmDashMacmonUrl: effectiveLmDashMacmonUrl(),
    lmDashPowermetricsPath: env.LM_DASH_POWERMETRICS_PATH?.trim() || undefined,
    lmDashMacmonPath: env.LM_DASH_MACMON_PATH?.trim() || undefined,
    lmDashIsmcPath: env.LM_DASH_ISMC_PATH?.trim() || undefined,
    cacheLogIngest: effectiveLmDashCacheLogIngest(),
  };
}

export function telemetryPrefOverrideKeys(): (keyof TelemetryPrefs)[] {
  const t = loadServerPrefs().telemetry;
  if (!t) return [];
  return (Object.keys(t) as (keyof TelemetryPrefs)[]).filter((k) => t[k] !== undefined);
}

export function validateTelemetryPrefPatch(patch: Partial<TelemetryPrefs>): string | null {
  const merged = mergeTelemetryPrefs(loadServerPrefs().telemetry, patch);
  const sample =
    typeof merged?.sampleIntervalMs === "number" && Number.isFinite(merged.sampleIntervalMs)
      ? Math.min(60_000, Math.max(500, Math.floor(merged.sampleIntervalMs)))
      : env.SAMPLE_INTERVAL_MS;
  let lmPollBase: number;
  if (merged?.lmPollIntervalMs !== undefined && typeof merged.lmPollIntervalMs === "number") {
    lmPollBase = merged.lmPollIntervalMs;
  } else {
    const envPoll = env.LM_POLL_INTERVAL_MS;
    lmPollBase =
      envPoll != null && Number.isFinite(envPoll)
        ? envPoll
        : Math.max(sample, LM_POLL_DEFAULT_FLOOR_MS);
  }
  const lmPoll = Math.min(600_000, Math.max(500, Math.floor(lmPollBase)));
  if (lmPoll < sample) {
    return "lmPollIntervalMs must be greater than or equal to the effective sample interval (ms).";
  }
  const url = merged?.lmDashMacmonUrl;
  if (typeof url === "string" && url.trim().length > 0) {
    try {
      // eslint-disable-next-line no-new
      new URL(url.trim());
    } catch {
      return "lmDashMacmonUrl must be a valid URL.";
    }
  }
  return null;
}
