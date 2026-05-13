/**
 * Shared OpenAI / LM Studio field coercion for HTTP SSE (`sseCompletion`) and diagnostics (`lmsModelOutputParse`).
 * Keep TPS key lists aligned with `client/src/lib/openAiStreamMetrics.ts` where they overlap.
 */

export function readOpenAiNumericField(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** `usage.prompt_tokens_details` (snake or camel) cached token counts. */
export function extractPromptCachedTokensFromUsage(
  usageRaw: Record<string, unknown>
): number | null {
  const details = usageRaw.prompt_tokens_details ?? usageRaw.promptTokensDetails;
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  const v =
    (typeof d.cached_tokens === "number" ? d.cached_tokens : null) ??
    (typeof d.cachedTokens === "number" ? d.cachedTokens : null);
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  return Math.floor(v);
}

/** LM Studio sometimes puts cache counters on `stats` instead of `usage.prompt_tokens_details`. */
export function extractPromptCachedTokensFromStats(stats: unknown): number | null {
  if (!stats || typeof stats !== "object") return null;
  const s = stats as Record<string, unknown>;
  const keys = [
    "cached_prompt_tokens",
    "cachedPromptTokens",
    "prompt_cached_tokens",
    "promptCachedTokens",
    "cached_tokens",
    "cachedTokens",
    "prompt_cache_hits",
    "promptCacheHits",
    "n_cached_tokens",
    "nCachedTokens",
    "cached_prefill_tokens",
    "cachedPrefillTokens",
  ];
  for (const k of keys) {
    const v = readOpenAiNumericField(s[k]);
    if (v != null && v >= 0) return Math.floor(v);
  }
  const nested = s.prompt_tokens_details ?? s.promptTokensDetails;
  if (nested && typeof nested === "object") {
    return extractPromptCachedTokensFromUsage({
      prompt_tokens_details: nested,
    } as Record<string, unknown>);
  }
  return null;
}

/** Throughput fields on streaming JSON chunks (`stats` / nested `usage`). */
const OPEN_AI_SSE_TPS_FIELD_KEYS = [
  "tokens_per_second",
  "tokensPerSecond",
  "tokenPerSecond",
  "predicted_tokens_per_second",
  "predictedTokensPerSecond",
  "generation_tokens_per_second",
  "throughput_tokens_per_second",
  "avg_tokens_per_second",
  "tps",
] as const;

export function extractTpsFromOpenAiStyleChunk(chunk: Record<string, unknown>): number | null {
  const tryRec = (rec: Record<string, unknown>): number | null => {
    for (const k of OPEN_AI_SSE_TPS_FIELD_KEYS) {
      const v = readOpenAiNumericField(rec[k]);
      if (v != null && v >= 0) return v;
    }
    return null;
  };

  const fromStats = tryRec((chunk.stats ?? {}) as Record<string, unknown>);
  if (fromStats != null) return fromStats;

  const usage = chunk.usage;
  if (usage && typeof usage === "object") {
    const u = tryRec(usage as Record<string, unknown>);
    if (u != null) return u;
  }

  return null;
}
