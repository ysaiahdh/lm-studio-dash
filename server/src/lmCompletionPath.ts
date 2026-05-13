/**
 * Chat Completions–style routes only (used to decide where `stream_options.include_usage`
 * rewrites apply; that flag is not valid on the Responses API).
 */
export function isLmStudioChatCompletionPath(p: string): boolean {
  return p.includes("chat/completions") || p.includes("/completions");
}

/** OpenAI Responses API (`POST /v1/responses`, etc.). */
export function isOpenAiResponsesApiPath(p: string): boolean {
  return /\/responses(?:\?|$)/.test(p);
}

/**
 * OpenAI-style completion routes used for path filters (live activity) and client helpers
 * (`chat/completions` + OpenAI Responses/Codex-style `/responses`).
 */
export function isLmCompletionPath(p: string): boolean {
  return isLmStudioChatCompletionPath(p) || isOpenAiResponsesApiPath(p);
}
