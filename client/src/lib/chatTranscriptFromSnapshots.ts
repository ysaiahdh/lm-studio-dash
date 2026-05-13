export type ChatLine = { role: "user" | "assistant" | "system"; content: string };

export type ChatTurnSnapshotInput = {
  messages_json: string;
  assistant_text: string;
};

function linesFromMessagesJson(json: string): ChatLine[] {
  const out: ChatLine[] = [];
  try {
    const raw = JSON.parse(json) as unknown;
    if (!Array.isArray(raw)) return out;
    for (const item of raw) {
      if (!item || typeof item !== "object") continue;
      const o = item as { role?: unknown; content?: unknown };
      const role = o.role;
      const content = typeof o.content === "string" ? o.content : "";
      if (role === "user" || role === "assistant" || role === "system") {
        out.push({ role, content });
      }
    }
  } catch {
    return [];
  }
  return out;
}

/**
 * Each snapshot stores the full `messages` array the client sent before that assistant reply.
 * Walk in chronological order: keep the longest parsed prefix (handles older rows when the latest
 * `messages_json` is truncated) and append each turn's `assistant_text`.
 */
export function transcriptFromTurnSnapshots(turns: ChatTurnSnapshotInput[]): ChatLine[] {
  if (!turns.length) return [];
  const out: ChatLine[] = [];
  for (const turn of turns) {
    const chunk = linesFromMessagesJson(turn.messages_json);
    if (chunk.length > out.length) {
      out.splice(0, out.length, ...chunk);
    }
    out.push({
      role: "assistant",
      content: typeof turn.assistant_text === "string" ? turn.assistant_text : "",
    });
  }
  return out;
}
