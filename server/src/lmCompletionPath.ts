/**
 * Chat Completions–style routes only (used for proxy JSON rewrite:
 * `stream_options.include_usage` is not valid on the Responses API).
 */
export function isLmStudioChatCompletionPath(p: string): boolean {
  return p.includes("chat/completions") || p.includes("/completions");
}

/** OpenAI Responses API (`POST /v1/responses`, etc.). */
export function isOpenAiResponsesApiPath(p: string): boolean {
  return /\/responses(?:\?|$)/.test(p);
}

/**
 * Routes the LM proxy instruments for SSE rollup, live activity, and completion rows
 * (chat/completions + OpenAI Responses/Codex-style `/responses`).
 */
export function isLmCompletionPath(p: string): boolean {
  return isLmStudioChatCompletionPath(p) || isOpenAiResponsesApiPath(p);
}
