/** LM Studio / MLX log line: "Prompt cache: using X/Y tokens from cache" */
const PROMPT_CACHE_RE =
  /Prompt cache:\s*using\s+(\d+)\s*\/\s*(\d+)\s+tokens from cache/i;

export type ParsedPromptCache = {
  used: number;
  budget: number;
};

export function parsePromptCacheFromPlainText(text: string): ParsedPromptCache | null {
  const m = PROMPT_CACHE_RE.exec(text);
  if (!m) return null;
  const used = Number(m[1]);
  const budget = Number(m[2]);
  if (!Number.isFinite(used) || !Number.isFinite(budget) || budget <= 0 || used < 0 || used > budget) {
    return null;
  }
  return { used, budget };
}

export type ParsedServerJsonCache = ParsedPromptCache & {
  lmsTimestampMs: number | null;
  raw: string;
};

/**
 * One NDJSON line from `lms log stream --source server --json`.
 * Expects `data.type === "server.log"` and parses `data.content` for prompt cache stats.
 */
export function parseCacheFromLmsServerJsonLine(line: string): ParsedServerJsonCache | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const root = obj as Record<string, unknown>;
  const data = root.data;
  if (!data || typeof data !== "object") return null;
  const d = data as Record<string, unknown>;
  if (d.type !== "server.log" || typeof d.content !== "string") return null;
  const inner = parsePromptCacheFromPlainText(d.content);
  if (!inner) return null;
  const ts = root.timestamp;
  const lmsTimestampMs =
    typeof ts === "number" && Number.isFinite(ts) ? Math.round(ts) : null;
  return {
    ...inner,
    lmsTimestampMs,
    raw: d.content.length > 600 ? `${d.content.slice(0, 600)}…` : d.content,
  };
}
