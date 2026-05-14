import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

export type ThemeMode = "system" | "light" | "dark";

export type LivePreviewMode = "off" | "metadata" | "redacted" | "full";

export type DefaultLoadOptions = {
  gpu?: string;
  contextLength?: number;
  contextLengthMin?: number;
  contextLengthMax?: number;
  parallel?: number;
  ttl?: number;
  identifier?: string;
};

/** In-memory overrides persisted in `server-prefs.json` (optional). */
export type RuntimePrefs = {
  proxyEnabled?: boolean;
  proxyPort?: number;
  lmApiToken?: string;
  /** When true, LM HTTP proxy requires `Authorization: Basic` (defaults user `root`, password `password` if unset). */
  proxyBasicAuthEnabled?: boolean;
  proxyBasicUser?: string;
  proxyBasicPassword?: string;
  /** When non-empty: require header `x-lm-dash-proxy-key` on every proxy request (never forwarded to LM). */
  proxyInboundKey?: string;
};

/** Optional overrides for dashboard chat SSE / live-activity tuning (merged over process env). */
export type AdvancedPrefs = {
  liveActivityParseStride?: number;
  /** `/api/lm/chat-stream` SSE line carry cap (UTF-16 length bound enforced server-side). */
  chatStreamSseLineCarryMaxChars?: number;
};

/** Optional overrides for sampler / hardware telemetry (merged over process env). */
export type TelemetryPrefs = {
  sampleIntervalMs?: number;
  lmPollIntervalMs?: number;
  metricsJsonMaxChars?: number;
  retentionDays?: number;
  lmsPsCacheMs?: number;
  lmDashPowermetrics?: "off" | "on" | "auto";
  lmDashPowermetricsIntervalMs?: number;
  lmDashPowermetricsFan?: "off" | "on" | "auto";
  lmDashMacmon?: "off" | "on" | "auto";
  lmDashMacmonIntervalMs?: number;
  lmDashMacmonSampleMs?: number;
  lmDashMacmonPipeSamples?: number;
  lmDashMacmonUrl?: string;
  /** When true, spawn long-lived `lms log stream` processes: server → `cache_log_events`, model output (`--json --stats`) → `completion_observations` (`ingest_channel=lms_log`). */
  cacheLogIngest?: boolean;
};

export type AppPrefs = {
  serveOnLan: boolean;
  themeMode: ThemeMode;
  livePreviewMode?: LivePreviewMode;
  defaultLoadOptions?: DefaultLoadOptions;
  recentModelKeys?: string[];
  runtime?: RuntimePrefs;
  telemetry?: TelemetryPrefs;
  advanced?: AdvancedPrefs;
};

const DEFAULT_PREFS: AppPrefs = {
  serveOnLan: true,
  themeMode: "system",
  livePreviewMode: "metadata",
};

/** In-process copy of last loaded/saved prefs; avoids disk reads on hot paths (SSE live preview). */
let serverPrefsMemoryCache: AppPrefs | null = null;

/** Drop cached prefs (e.g. tests that rewrite `server-prefs.json` on disk). */
export function invalidateServerPrefsMemoryCache(): void {
  serverPrefsMemoryCache = null;
}

function resolveDbPath(): string {
  return path.isAbsolute(env.DB_PATH)
    ? path.resolve(env.DB_PATH)
    : path.resolve(process.cwd(), env.DB_PATH);
}

export function prefsFilePath(): string {
  return path.join(path.dirname(resolveDbPath()), "server-prefs.json");
}

function parseTheme(v: unknown): ThemeMode {
  if (v === "light" || v === "dark" || v === "system") return v;
  return "system";
}

function parseLivePreview(v: unknown): LivePreviewMode {
  if (v === "off" || v === "metadata" || v === "redacted" || v === "full") return v;
  return "metadata";
}

function parseRuntime(v: unknown): RuntimePrefs | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: RuntimePrefs = {};
  if (typeof o.proxyEnabled === "boolean") out.proxyEnabled = o.proxyEnabled;
  if (typeof o.proxyPort === "number" && Number.isFinite(o.proxyPort)) {
    const p = Math.floor(o.proxyPort);
    if (p >= 1 && p <= 65535) out.proxyPort = p;
  }
  if (typeof o.lmApiToken === "string") out.lmApiToken = o.lmApiToken;
  if (typeof o.proxyBasicAuthEnabled === "boolean") out.proxyBasicAuthEnabled = o.proxyBasicAuthEnabled;
  if (typeof o.proxyBasicUser === "string") {
    const u = o.proxyBasicUser.trim();
    if (u.length > 0 && u.length <= 256) out.proxyBasicUser = u;
  }
  if (typeof o.proxyBasicPassword === "string") {
    const p = o.proxyBasicPassword;
    if (p.length > 0 && p.length <= 512) out.proxyBasicPassword = p;
  }
  if (typeof o.proxyInboundKey === "string") {
    const k = o.proxyInboundKey.trim();
    if (k.length > 0 && k.length <= 8192) out.proxyInboundKey = k;
  }
  return Object.keys(out).length ? out : undefined;
}

function mergeRuntimePrefs(
  cur: RuntimePrefs | undefined,
  patch: Partial<Record<keyof RuntimePrefs, RuntimePrefs[keyof RuntimePrefs] | undefined>>
): RuntimePrefs | undefined {
  const base: RuntimePrefs = { ...(cur ?? {}) };
  (Object.entries(patch) as [keyof RuntimePrefs, unknown][]).forEach(([k, v]) => {
    if (v === undefined) {
      delete base[k];
    } else {
      (base as Record<string, unknown>)[k] = v;
    }
  });
  return Object.keys(base).length > 0 ? base : undefined;
}

function parseTri(v: unknown): "off" | "on" | "auto" | undefined {
  if (v === "off" || v === "on" || v === "auto") return v;
  return undefined;
}

function parseAdvanced(v: unknown): AdvancedPrefs | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: AdvancedPrefs = {};
  if (typeof o.liveActivityParseStride === "number" && Number.isFinite(o.liveActivityParseStride)) {
    const n = Math.floor(o.liveActivityParseStride);
    if (n >= 1 && n <= 32) out.liveActivityParseStride = n;
  }
  const carryRaw =
    typeof o.chatStreamSseLineCarryMaxChars === "number"
      ? o.chatStreamSseLineCarryMaxChars
      : typeof (o as Record<string, unknown>).proxySseLineCarryMaxChars === "number"
        ? ((o as Record<string, unknown>).proxySseLineCarryMaxChars as number)
        : undefined;
  if (typeof carryRaw === "number" && Number.isFinite(carryRaw)) {
    const n = Math.floor(carryRaw);
    if (n >= 4096 && n <= 2_097_152) out.chatStreamSseLineCarryMaxChars = n;
  }
  return Object.keys(out).length ? out : undefined;
}

export function mergeAdvancedPrefs(
  cur: AdvancedPrefs | undefined,
  patch: Partial<AdvancedPrefs>
): AdvancedPrefs | undefined {
  const base: AdvancedPrefs = { ...(cur ?? {}) };
  (Object.entries(patch) as [keyof AdvancedPrefs, unknown][]).forEach(([k, v]) => {
    if (v === undefined) {
      delete base[k];
    } else {
      (base as Record<string, unknown>)[k] = v;
    }
  });
  return Object.keys(base).length > 0 ? base : undefined;
}

function parseTelemetry(v: unknown): TelemetryPrefs | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  const out: TelemetryPrefs = {};
  if (typeof o.sampleIntervalMs === "number" && Number.isFinite(o.sampleIntervalMs)) {
    const n = Math.floor(o.sampleIntervalMs);
    if (n >= 500 && n <= 60_000) out.sampleIntervalMs = n;
  }
  if (typeof o.lmPollIntervalMs === "number" && Number.isFinite(o.lmPollIntervalMs)) {
    const n = Math.floor(o.lmPollIntervalMs);
    if (n >= 500 && n <= 600_000) out.lmPollIntervalMs = n;
  }
  if (typeof o.metricsJsonMaxChars === "number" && Number.isFinite(o.metricsJsonMaxChars)) {
    const n = Math.floor(o.metricsJsonMaxChars);
    if (n >= 2048 && n <= 2_000_000) out.metricsJsonMaxChars = n;
  }
  if (typeof o.retentionDays === "number" && Number.isFinite(o.retentionDays)) {
    const n = Math.floor(o.retentionDays);
    if (n >= 1 && n <= 3650) out.retentionDays = n;
  }
  if (typeof o.lmsPsCacheMs === "number" && Number.isFinite(o.lmsPsCacheMs)) {
    const n = Math.floor(o.lmsPsCacheMs);
    if (n >= 0 && n <= 120_000) out.lmsPsCacheMs = n;
  }
  const pm = parseTri(o.lmDashPowermetrics);
  if (pm) out.lmDashPowermetrics = pm;
  if (typeof o.lmDashPowermetricsIntervalMs === "number" && Number.isFinite(o.lmDashPowermetricsIntervalMs)) {
    const n = Math.floor(o.lmDashPowermetricsIntervalMs);
    if (n >= 5000 && n <= 300_000) out.lmDashPowermetricsIntervalMs = n;
  }
  const pf = parseTri(o.lmDashPowermetricsFan);
  if (pf) out.lmDashPowermetricsFan = pf;
  const mm = parseTri(o.lmDashMacmon);
  if (mm) out.lmDashMacmon = mm;
  if (typeof o.lmDashMacmonIntervalMs === "number" && Number.isFinite(o.lmDashMacmonIntervalMs)) {
    const n = Math.floor(o.lmDashMacmonIntervalMs);
    if (n >= 2000 && n <= 120_000) out.lmDashMacmonIntervalMs = n;
  }
  if (typeof o.lmDashMacmonSampleMs === "number" && Number.isFinite(o.lmDashMacmonSampleMs)) {
    const n = Math.floor(o.lmDashMacmonSampleMs);
    if (n >= 200 && n <= 5000) out.lmDashMacmonSampleMs = n;
  }
  if (typeof o.lmDashMacmonPipeSamples === "number" && Number.isFinite(o.lmDashMacmonPipeSamples)) {
    const n = Math.floor(o.lmDashMacmonPipeSamples);
    if (n >= 1 && n <= 12) out.lmDashMacmonPipeSamples = n;
  }
  if (typeof o.lmDashMacmonUrl === "string") {
    const u = o.lmDashMacmonUrl.trim();
    if (u.length > 0) {
      try {
        // eslint-disable-next-line no-new
        new URL(u);
        out.lmDashMacmonUrl = u;
      } catch {
        /* skip invalid */
      }
    }
  }
  if (typeof o.cacheLogIngest === "boolean") out.cacheLogIngest = o.cacheLogIngest;
  return Object.keys(out).length ? out : undefined;
}

export function mergeTelemetryPrefs(
  cur: TelemetryPrefs | undefined,
  patch: Partial<TelemetryPrefs>
): TelemetryPrefs | undefined {
  const base: TelemetryPrefs = { ...(cur ?? {}) };
  (Object.entries(patch) as [keyof TelemetryPrefs, unknown][]).forEach(([k, v]) => {
    if (v === undefined) {
      delete base[k];
    } else {
      (base as Record<string, unknown>)[k] = v;
    }
  });
  return Object.keys(base).length > 0 ? base : undefined;
}

export function loadServerPrefs(): AppPrefs {
  if (serverPrefsMemoryCache) {
    return structuredClone(serverPrefsMemoryCache);
  }
  const file = prefsFilePath();
  try {
    const raw = fs.readFileSync(file, "utf8");
    const j = JSON.parse(raw) as Record<string, unknown>;
    const dlo = j.defaultLoadOptions;
    const recent = j.recentModelKeys;
    const loaded: AppPrefs = {
      serveOnLan:
        typeof j.serveOnLan === "boolean" ? j.serveOnLan : DEFAULT_PREFS.serveOnLan,
      themeMode: parseTheme(j.themeMode),
      livePreviewMode: parseLivePreview(j.livePreviewMode),
      defaultLoadOptions:
        dlo && typeof dlo === "object" ? (dlo as DefaultLoadOptions) : undefined,
      recentModelKeys: Array.isArray(recent)
        ? (recent as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 24)
        : undefined,
      runtime: parseRuntime(j.runtime),
      telemetry: parseTelemetry(j.telemetry),
      advanced: parseAdvanced(j.advanced),
    };
    serverPrefsMemoryCache = loaded;
    return structuredClone(loaded);
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

/** Hot-path: live preview mode without cloning full prefs. */
export function getLivePreviewMode(): LivePreviewMode {
  if (serverPrefsMemoryCache) {
    return serverPrefsMemoryCache.livePreviewMode ?? "metadata";
  }
  return loadServerPrefs().livePreviewMode ?? "metadata";
}

export function saveServerPrefs(prefs: AppPrefs): void {
  const file = prefsFilePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(prefs, null, 2), "utf8");
  serverPrefsMemoryCache = structuredClone(prefs);
}

export function patchServerPrefs(partial: Partial<AppPrefs>): AppPrefs {
  const cur = loadServerPrefs();
  const next: AppPrefs = {
    serveOnLan:
      typeof partial.serveOnLan === "boolean" ? partial.serveOnLan : cur.serveOnLan,
    themeMode: partial.themeMode ?? cur.themeMode,
    livePreviewMode: partial.livePreviewMode ?? cur.livePreviewMode,
    defaultLoadOptions:
      partial.defaultLoadOptions !== undefined ? partial.defaultLoadOptions : cur.defaultLoadOptions,
    recentModelKeys:
      partial.recentModelKeys !== undefined ? partial.recentModelKeys : cur.recentModelKeys,
    runtime:
      partial.runtime !== undefined ? mergeRuntimePrefs(cur.runtime, partial.runtime) : cur.runtime,
    telemetry:
      partial.telemetry !== undefined
        ? mergeTelemetryPrefs(cur.telemetry, partial.telemetry as Partial<TelemetryPrefs>)
        : cur.telemetry,
    advanced:
      partial.advanced !== undefined
        ? mergeAdvancedPrefs(cur.advanced, partial.advanced as Partial<AdvancedPrefs>)
        : cur.advanced,
  };
  saveServerPrefs(next);
  return next;
}

/** Remove all `telemetry` overrides (fall back entirely to environment). */
export function clearTelemetryPrefs(): AppPrefs {
  const cur = loadServerPrefs();
  const { telemetry: _drop, ...rest } = cur;
  saveServerPrefs(rest);
  return loadServerPrefs();
}

/** Remove all `advanced` overrides (fall back entirely to environment). */
export function clearAdvancedPrefs(): AppPrefs {
  const cur = loadServerPrefs();
  const { advanced: _drop, ...rest } = cur;
  saveServerPrefs(rest);
  return loadServerPrefs();
}

export function computeListenHost(serveOnLan: boolean): string {
  if (!serveOnLan) return "127.0.0.1";
  const h = env.HOST.trim();
  return h.length > 0 ? h : "0.0.0.0";
}

export function getListenHost(): string {
  return computeListenHost(loadServerPrefs().serveOnLan);
}

let runtimeListenHost: string | null = null;

export function setRuntimeListenHost(host: string): void {
  runtimeListenHost = host;
}

export function getRuntimeListenHost(): string | null {
  return runtimeListenHost;
}

export function networkRestartPending(): boolean {
  const active = runtimeListenHost;
  if (!active) return false;
  const desired = getListenHost();
  return active !== desired;
}
