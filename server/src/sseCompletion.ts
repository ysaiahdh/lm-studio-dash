import { getDb, insertCompletion } from "./db/index.js";

/** Parse final OpenAI-style SSE chunk with `usage` (and LM Studio `stats`) and persist. */
export function recordCompletionFromSseBuffer(
  buffer: string,
  path: string,
  statusCode: number,
  viaProxy: boolean,
  conversationId?: string | null
): void {
  if (statusCode < 200 || statusCode >= 300) return;
  const lines = buffer.split("\n");
  let lastData: string | null = null;
  for (const line of lines) {
    if (line.startsWith("data: ")) {
      const payload = line.slice(6).trim();
      if (payload && payload !== "[DONE]") {
        lastData = payload;
      }
    }
  }
  if (!lastData) return;
  try {
    const chunk = JSON.parse(lastData) as Record<string, unknown>;
    const usage = chunk.usage as Record<string, unknown> | undefined;
    if (usage && typeof usage.total_tokens === "number") {
      const stats = (chunk.stats ?? {}) as Record<string, unknown>;
      const model = typeof chunk.model === "string" ? chunk.model : undefined;
      insertCompletion(getDb(), {
        model,
        prompt_tokens:
          typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : undefined,
        completion_tokens:
          typeof usage.completion_tokens === "number"
            ? usage.completion_tokens
            : undefined,
        total_tokens:
          typeof usage.total_tokens === "number" ? usage.total_tokens : undefined,
        tps:
          typeof stats.tokens_per_second === "number"
            ? stats.tokens_per_second
            : undefined,
        via_proxy: viaProxy,
        status_code: statusCode,
        path,
        conversation_id: conversationId ?? undefined,
      });
    }
  } catch {
    /* ignore */
  }
}
