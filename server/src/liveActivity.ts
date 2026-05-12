import { loadServerPrefs, type LivePreviewMode } from "./serverPrefs.js";
import { isLmCompletionPath } from "./lmCompletionPath.js";

type LiveEntry = {
  model: string;
  lastTs: number;
  chunks: number;
  snippet?: string;
};

const byModel = new Map<string, LiveEntry>();

export function getLivePreviewMode(): LivePreviewMode {
  return loadServerPrefs().livePreviewMode ?? "metadata";
}

function upsert(model: string, snippet?: string): void {
  const prev = byModel.get(model);
  const now = Date.now();
  byModel.set(model, {
    model,
    lastTs: now,
    chunks: (prev?.chunks ?? 0) + 1,
    snippet:
      getLivePreviewMode() === "full"
        ? (snippet ?? prev?.snippet ?? "").slice(-2000)
        : getLivePreviewMode() === "redacted" && snippet
          ? redact(snippet)
          : undefined,
  });
  if (byModel.size > 64) {
    const sorted = [...byModel.entries()].sort((a, b) => a[1].lastTs - b[1].lastTs);
    for (const [k] of sorted.slice(0, byModel.size - 64)) byModel.delete(k);
  }
}

function redact(s: string): string {
  if (s.length <= 24) return "*".repeat(s.length);
  return `${s.slice(0, 8)}…${s.slice(-8)}`;
}

export function noteSseDataLine(path: string, line: string): void {
  if (!line.startsWith("data: ")) return;
  if (!isLmCompletionPath(path)) return;
  const payload = line.slice(6).trim();
  if (!payload || payload === "[DONE]") return;
  try {
    const j = JSON.parse(payload) as Record<string, unknown>;
    const model = typeof j.model === "string" ? j.model : undefined;
    const choices = j.choices as unknown;
    let deltaText = "";
    if (Array.isArray(choices) && choices[0] && typeof choices[0] === "object") {
      const ch0 = choices[0] as Record<string, unknown>;
      const delta = ch0.delta as Record<string, unknown> | undefined;
      const content = delta?.content;
      if (typeof content === "string") deltaText = content;
    }
    const m = model ?? "_unknown";
    const mode = getLivePreviewMode();
    if (mode === "metadata") upsert(m);
    else upsert(m, deltaText || undefined);
  } catch {
    /* ignore */
  }
}

export function getLiveActivitySnapshot(): LiveEntry[] {
  return [...byModel.values()].sort((a, b) => b.lastTs - a.lastTs);
}
