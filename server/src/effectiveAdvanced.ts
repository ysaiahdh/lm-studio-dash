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

/** Max UTF-8 carry for `/api/lm/chat-stream` SSE line reassembly before `\n`. */
export function effectiveChatStreamSseLineCarryMaxChars(): number {
  const p = loadServerPrefs().advanced?.chatStreamSseLineCarryMaxChars;
  if (typeof p === "number" && Number.isFinite(p)) {
    const n = Math.floor(p);
    return Math.min(2_097_152, Math.max(4096, n));
  }
  return env.CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS;
}

export function advancedPrefOverrideKeys(): (keyof AdvancedPrefs)[] {
  const a = loadServerPrefs().advanced;
  if (!a) return [];
  return (Object.keys(a) as (keyof AdvancedPrefs)[]).filter((k) => a[k] !== undefined);
}
