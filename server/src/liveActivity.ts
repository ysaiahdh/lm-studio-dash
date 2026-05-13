import { effectiveLiveActivityParseStride } from "./effectiveAdvanced.js";
import { getLivePreviewMode, type LivePreviewMode } from "./serverPrefs.js";
import { isLmCompletionPath } from "./lmCompletionPath.js";

type LiveEntry = {
  model: string;
  lastTs: number;
  chunks: number;
  snippet?: string;
};

const byModel = new Map<string, LiveEntry>();

function upsert(model: string, mode: LivePreviewMode, snippet?: string): void {
  const prev = byModel.get(model);
  const now = Date.now();
  byModel.set(model, {
    model,
    lastTs: now,
    chunks: (prev?.chunks ?? 0) + 1,
    snippet:
      mode === "full"
        ? (snippet ?? prev?.snippet ?? "").slice(-2000)
        : mode === "redacted" && snippet
          ? redact(snippet)
          : undefined,
  });
  while (byModel.size > 64) {
    let oldestKey: string | null = null;
    let oldestTs = Infinity;
    for (const [k, v] of byModel) {
      if (v.lastTs < oldestTs) {
        oldestTs = v.lastTs;
        oldestKey = k;
      }
    }
    if (oldestKey == null) break;
    byModel.delete(oldestKey);
  }
}

function redact(s: string): string {
  if (s.length <= 24) return "*".repeat(s.length);
  return `${s.slice(0, 8)}…${s.slice(-8)}`;
}

/**
 * Live preview from an already-parsed SSE JSON chunk (proxy shares one parse with rollup).
 * @param ordinal 0-based index of completion `data:` lines for this stream (used with `LIVE_ACTIVITY_PARSE_STRIDE`).
 */
export function noteSseDataLineFromChunk(
  path: string,
  chunk: Record<string, unknown>,
  ordinal?: number
): void {
  if (getLivePreviewMode() === "off") return;
  if (!isLmCompletionPath(path)) return;
  const stride = effectiveLiveActivityParseStride();
  if (stride > 1 && ordinal != null && ordinal > 0 && ordinal % stride !== 0) {
    return;
  }
  const model = typeof chunk.model === "string" ? chunk.model : undefined;
  const nestedResp = chunk.response;
  const nestedModel =
    nestedResp && typeof nestedResp === "object" && typeof (nestedResp as Record<string, unknown>).model === "string"
      ? ((nestedResp as Record<string, unknown>).model as string)
      : undefined;
  const itemId = typeof chunk.item_id === "string" && chunk.item_id.length > 0 ? chunk.item_id : undefined;
  const choices = chunk.choices as unknown;
  let deltaText = "";
  if (Array.isArray(choices) && choices[0] && typeof choices[0] === "object") {
    const ch0 = choices[0] as Record<string, unknown>;
    const delta = ch0.delta as Record<string, unknown> | undefined;
    const content = delta?.content;
    if (typeof content === "string") deltaText = content;
  }
  if (!deltaText && chunk.type === "response.output_text.delta" && typeof chunk.delta === "string") {
    deltaText = chunk.delta;
  }
  const m = model ?? nestedModel ?? itemId ?? "_unknown";
  const mode = getLivePreviewMode();
  if (mode === "metadata") upsert(m, mode);
  else upsert(m, mode, deltaText || undefined);
}

/**
 * @param ordinal 0-based index of completion `data:` lines for this stream (used with `LIVE_ACTIVITY_PARSE_STRIDE`).
 */
export function noteSseDataLine(path: string, line: string, ordinal?: number): void {
  if (!line.startsWith("data: ")) return;
  if (!isLmCompletionPath(path)) return;
  if (getLivePreviewMode() === "off") return;
  const stride = effectiveLiveActivityParseStride();
  if (stride > 1 && ordinal != null && ordinal > 0 && ordinal % stride !== 0) {
    return;
  }
  const payload = line.slice(6).trim();
  if (!payload || payload === "[DONE]") return;
  try {
    const j = JSON.parse(payload) as Record<string, unknown>;
    noteSseDataLineFromChunk(path, j, ordinal);
  } catch {
    /* ignore */
  }
}

export function getLiveActivitySnapshot(): LiveEntry[] {
  return [...byModel.values()].sort((a, b) => b.lastTs - a.lastTs);
}
