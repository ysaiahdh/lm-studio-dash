/** Coerce LM Studio / OpenAI numeric fields (browser chat). Align TPS keys with `server/src/openAiStreamMetrics.ts`. */
export function readOpenAiNumericField(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function cachedTokensFromDetailsPair(
  details: unknown,
): number | null {
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  const v =
    readOpenAiNumericField(d.cached_tokens) ??
    readOpenAiNumericField(d.cachedTokens);
  if (v != null && Number.isFinite(v) && v >= 0) return Math.floor(v);
  return null;
}

/** `usage.prompt_tokens_details` / `input_tokens_details` (snake or camel) + flat cache aliases. */
export function extractPromptCachedTokensFromUsage(
  usageRaw: Record<string, unknown>
): number | null {
  const fromPromptDetails = cachedTokensFromDetailsPair(
    usageRaw.prompt_tokens_details ?? usageRaw.promptTokensDetails,
  );
  if (fromPromptDetails != null) return fromPromptDetails;
  const fromInputDetails = cachedTokensFromDetailsPair(
    usageRaw.input_tokens_details ?? usageRaw.inputTokensDetails,
  );
  if (fromInputDetails != null) return fromInputDetails;
  const flat =
    readOpenAiNumericField(usageRaw.prompt_cached_tokens) ??
    readOpenAiNumericField(usageRaw.promptCachedTokens) ??
    readOpenAiNumericField(usageRaw.cache_read_input_tokens) ??
    readOpenAiNumericField(usageRaw.cacheReadInputTokens) ??
    readOpenAiNumericField(usageRaw.cached_input_tokens) ??
    readOpenAiNumericField(usageRaw.cachedInputTokens) ??
    readOpenAiNumericField(usageRaw.cached_content_token_count) ??
    readOpenAiNumericField(usageRaw.cachedContentTokenCount) ??
    readOpenAiNumericField(usageRaw.prompt_cache_hit_tokens) ??
    readOpenAiNumericField(usageRaw.promptCacheHitTokens);
  if (flat != null && Number.isFinite(flat) && flat >= 0) return Math.floor(flat);
  return null;
}

/** LM Studio often puts cache counters on `stats` instead of `usage.prompt_tokens_details`. */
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
    "cache_read_input_tokens",
    "cacheReadInputTokens",
    "kv_cache_used_tokens",
    "kvCacheUsedTokens",
    "cached_input_tokens",
    "cachedInputTokens",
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
  const inDet = s.input_tokens_details ?? s.inputTokensDetails;
  const fromIn = cachedTokensFromDetailsPair(inDet);
  if (fromIn != null) return fromIn;
  return null;
}

const TPS_FIELD_KEYS = [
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

function firstChoiceRecord(
  chunk: Record<string, unknown>,
): Record<string, unknown> | null {
  const ch = chunk.choices;
  if (!Array.isArray(ch) || ch.length === 0) return null;
  const c0 = ch[0];
  if (!c0 || typeof c0 !== "object") return null;
  return c0 as Record<string, unknown>;
}

/** Every `usage`-like object on the chunk (root, `choices[0]`, nested `response`); deduped by reference. */
export function listUsageRecordSurfaces(
  chunk: Record<string, unknown>,
): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const push = (raw: unknown) => {
    if (raw && typeof raw === "object" && !out.includes(raw as Record<string, unknown>)) {
      out.push(raw as Record<string, unknown>);
    }
  };
  push(chunk.usage);
  const c0 = firstChoiceRecord(chunk);
  if (c0) push(c0.usage);
  const resp = chunk.response;
  if (resp && typeof resp === "object") {
    push((resp as Record<string, unknown>).usage);
  }
  return out;
}

function bumpCachedMax(best: number | null, v: number | null): number | null {
  if (v == null || !Number.isFinite(v) || v < 0) return best;
  const n = Math.floor(v);
  return best == null ? n : Math.max(best, n);
}

/**
 * Max non-negative cache tally across all `usage` surfaces plus `stats` on the chunk / choice / response.
 * LM Studio sometimes puts `prompt_tokens` on root `usage` but cache only on `choices[0].usage`, or uses
 * `input_tokens_details.cached_tokens` (Responses-style) instead of `prompt_tokens_details`.
 */
export function extractPromptCachedTokensFromOpenAiStyleChunk(
  chunk: Record<string, unknown>,
): number | null {
  let best: number | null = null;
  for (const u of listUsageRecordSurfaces(chunk)) {
    best = bumpCachedMax(best, extractPromptCachedTokensFromUsage(u));
  }
  best = bumpCachedMax(best, extractPromptCachedTokensFromStats(chunk.stats));
  const c0 = firstChoiceRecord(chunk);
  if (c0) best = bumpCachedMax(best, extractPromptCachedTokensFromStats(c0.stats));
  const resp = chunk.response;
  if (resp && typeof resp === "object") {
    best = bumpCachedMax(
      best,
      extractPromptCachedTokensFromStats(
        (resp as Record<string, unknown>).stats,
      ),
    );
  }
  return best;
}

/** Throughput on streaming chunks: prefer `stats`, then `usage`, then `choices[0]`, then `response.*`. */
export function extractTpsFromOpenAiStyleChunk(
  chunk: Record<string, unknown>
): number | null {
  const tryRec = (rec: Record<string, unknown>): number | null => {
    for (const k of TPS_FIELD_KEYS) {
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
  const c0 = firstChoiceRecord(chunk);
  if (c0) {
    const fromChoiceStats = tryRec((c0.stats ?? {}) as Record<string, unknown>);
    if (fromChoiceStats != null) return fromChoiceStats;
    const cu = c0.usage;
    if (cu && typeof cu === "object") {
      const u3 = tryRec(cu as Record<string, unknown>);
      if (u3 != null) return u3;
    }
  }
  const resp = chunk.response;
  if (resp && typeof resp === "object") {
    const r = resp as Record<string, unknown>;
    const fromRespStats = tryRec((r.stats ?? {}) as Record<string, unknown>);
    if (fromRespStats != null) return fromRespStats;
    const nestedUsage = r.usage;
    if (nestedUsage && typeof nestedUsage === "object") {
      const u2 = tryRec(nestedUsage as Record<string, unknown>);
      if (u2 != null) return u2;
    }
  }
  return null;
}

/** Cache tallies from any `usage` / `stats` surface (for chunks without full token usage, or as a merge aid). */
export function extractPromptCachedTokensFromChunkSurface(
  chunk: Record<string, unknown>,
): number | null {
  return extractPromptCachedTokensFromOpenAiStyleChunk(chunk);
}
