import { env } from "./env.js";
import { loadServerPrefs, type AdvancedPrefs } from "./serverPrefs.js";

export function effectiveLiveActivityParseStride(): number {
  const p = loadServerPrefs().advanced?.liveActivityParseStride;
  if (typeof p === "number" && Number.isFinite(p)) {
    const n = Math.floor(p);
    return Math.min(32, Math.max(1, n));
  }
  return env.LIVE_ACTIVITY_PARSE_STRIDE;
}

export function effectiveProxyNonSseRecordMaxBytes(): number {
  const p = loadServerPrefs().advanced?.proxyNonSseRecordMaxBytes;
  if (typeof p === "number" && Number.isFinite(p)) {
    const n = Math.floor(p);
    return Math.min(16_777_216, Math.max(4096, n));
  }
  return env.PROXY_NON_SSE_RECORD_MAX_BYTES;
}

export function effectiveProxySseLineCarryMaxChars(): number {
  const p = loadServerPrefs().advanced?.proxySseLineCarryMaxChars;
  if (typeof p === "number" && Number.isFinite(p)) {
    const n = Math.floor(p);
    return Math.min(2_097_152, Math.max(4096, n));
  }
  return env.PROXY_SSE_LINE_CARRY_MAX_CHARS;
}

/** Max UTF-8 bytes of one SSE `data:` JSON payload before parse on proxy completion path. */
export function effectiveProxySseDataJsonMaxBytes(): number {
  const p = loadServerPrefs().advanced?.proxySseDataJsonMaxBytes;
  if (typeof p === "number" && Number.isFinite(p)) {
    const n = Math.floor(p);
    return Math.min(16_777_216, Math.max(256, n));
  }
  const e = env.PROXY_SSE_DATA_JSON_MAX_BYTES;
  return e > 0 ? e : 524_288;
}

export function advancedPrefOverrideKeys(): (keyof AdvancedPrefs)[] {
  const a = loadServerPrefs().advanced;
  if (!a) return [];
  return (Object.keys(a) as (keyof AdvancedPrefs)[]).filter((k) => a[k] !== undefined);
}
