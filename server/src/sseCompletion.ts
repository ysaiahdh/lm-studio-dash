import { getDb, insertCompletion } from "./db/index.js";

function readNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export type ParsedSseUsage = {
  model?: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens?: number;
  tps?: number;
};

/** Throughput fields seen on LM Studio / OpenAI-style streaming chunks (often on deltas, not on the `usage` chunk). */
export function extractTpsFromOpenAiStyleChunk(chunk: Record<string, unknown>): number | null {
  const tryRec = (rec: Record<string, unknown>): number | null => {
    const keys = [
      "tokens_per_second",
      "tokensPerSecond",
      "predicted_tokens_per_second",
      "predictedTokensPerSecond",
      "generation_tokens_per_second",
      "throughput_tokens_per_second",
      "tps",
    ];
    for (const k of keys) {
      const v = readNum(rec[k]);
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

/** Pull token usage from one OpenAI-style streaming chunk (LM Studio adds `stats`). */
export function extractUsageFromSseChunk(chunk: Record<string, unknown>): ParsedSseUsage | null {
  const usageRaw = chunk.usage as Record<string, unknown> | undefined;
  if (!usageRaw || typeof usageRaw !== "object") return null;

  const pick = (snake: string, camel: string) =>
    readNum(usageRaw[snake]) ?? readNum(usageRaw[camel]);

  const pt = pick("prompt_tokens", "promptTokens") ?? 0;
  let ct = pick("completion_tokens", "completionTokens");
  const total = pick("total_tokens", "totalTokens");
  if (ct == null && total != null) {
    ct = Math.max(0, total - pt);
  }
  if (ct == null) return null;

  const tps = extractTpsFromOpenAiStyleChunk(chunk) ?? undefined;

  const model = typeof chunk.model === "string" ? chunk.model : undefined;
  const totalOut =
    total != null ? total : pt + ct;

  return {
    model,
    prompt_tokens: pt,
    completion_tokens: ct,
    total_tokens: totalOut,
    tps,
  };
}

/** LM Studio / OpenAI-style completion identity: prefer native `response_id`, else root `id`. */
export function pickLmStudioSessionId(chunk: Record<string, unknown>): string | null {
  const rid = chunk.response_id;
  if (typeof rid === "string" && rid.trim()) return rid.trim();
  const id = chunk.id;
  if (typeof id === "string" && id.trim()) return id.trim();
  return null;
}

export function extractLmStudioSessionIdFromSseBuffer(buffer: string): string | null {
  const lines = buffer.split("\n");
  for (const line of lines) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim().replace(/\r$/, "");
    if (!payload || payload === "[DONE]") continue;
    try {
      const chunk = JSON.parse(payload) as Record<string, unknown>;
      const sid = pickLmStudioSessionId(chunk);
      if (sid) return sid;
    } catch {
      /* ignore */
    }
  }
  return null;
}

export function parseUsageFromSseBuffer(buffer: string): ParsedSseUsage | null {
  const lines = buffer.split("\n");
  let best: ParsedSseUsage | null = null;
  let lastTps: number | null = null;
  for (const line of lines) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim().replace(/\r$/, "");
    if (!payload || payload === "[DONE]") continue;
    try {
      const chunk = JSON.parse(payload) as Record<string, unknown>;
      const t = extractTpsFromOpenAiStyleChunk(chunk);
      if (t != null) lastTps = t;
      const row = extractUsageFromSseChunk(chunk);
      if (row) best = row;
    } catch {
      /* ignore */
    }
  }
  if (best && lastTps != null && (best.tps == null || !Number.isFinite(best.tps))) {
    return { ...best, tps: lastTps };
  }
  return best;
}

/** When LM Studio omits `stats`, approximate decode TPS from total stream duration (includes TTFT). */
export function withFallbackStreamTps(
  row: ParsedSseUsage,
  streamElapsedMs?: number | null
): ParsedSseUsage {
  let tps = row.tps;
  if (
    (tps == null || !Number.isFinite(tps)) &&
    row.completion_tokens > 0 &&
    streamElapsedMs != null &&
    streamElapsedMs >= 50
  ) {
    tps = row.completion_tokens / (streamElapsedMs / 1000);
  }
  return { ...row, tps };
}

/** Parse OpenAI-style SSE buffer with `usage` (and LM Studio `stats`) and persist. */
export function recordCompletionFromSseBuffer(
  buffer: string,
  path: string,
  statusCode: number,
  viaProxy: boolean,
  conversationId?: string | null,
  streamElapsedMs?: number | null
): void {
  if (statusCode < 200 || statusCode >= 300) return;
  const parsed = parseUsageFromSseBuffer(buffer);
  if (!parsed) return;
  const row = withFallbackStreamTps(parsed, streamElapsedMs);
  const lmStudioSessionId =
    extractLmStudioSessionIdFromSseBuffer(buffer) ?? undefined;
  insertCompletion(getDb(), {
    model: row.model,
    prompt_tokens: row.prompt_tokens,
    completion_tokens: row.completion_tokens,
    total_tokens: row.total_tokens,
    tps: row.tps,
    via_proxy: viaProxy,
    status_code: statusCode,
    path,
    conversation_id: conversationId ?? undefined,
    lm_studio_session_id: lmStudioSessionId,
  });
}
