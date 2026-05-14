import {
  extractPromptCachedTokensFromOpenAiStyleChunk,
  extractTpsFromOpenAiStyleChunk,
  listUsageRecordSurfaces,
  readOpenAiNumericField,
} from "./openAiStreamMetrics";

/** Token + cache rollup from one OpenAI-style SSE `data:` JSON (matches server `extractUsageFromSseChunk` surface order). */
export function parseTurnMetricFromOpenAiSseChunk(
  chunk: Record<string, unknown>,
): {
  prompt_tokens: number;
  completion_tokens: number;
  tps: number | null;
  prompt_cached_tokens: number | null;
} | null {
  const prompt_cached = extractPromptCachedTokensFromOpenAiStyleChunk(chunk);
  const pcForTurn =
    prompt_cached != null && prompt_cached > 0 ? prompt_cached : null;

  for (const usage of listUsageRecordSurfaces(chunk)) {
    const pick = (snake: string, camel: string) =>
      readOpenAiNumericField(usage[snake]) ?? readOpenAiNumericField(usage[camel]);

    const pt =
      pick("prompt_tokens", "promptTokens") ??
      readOpenAiNumericField(usage.input_tokens) ??
      readOpenAiNumericField(usage.inputTokens) ??
      0;
    let ct =
      pick("completion_tokens", "completionTokens") ??
      readOpenAiNumericField(usage.output_tokens) ??
      readOpenAiNumericField(usage.outputTokens);
    const total = pick("total_tokens", "totalTokens");
    if (ct == null && total != null) {
      ct = Math.max(0, total - pt);
    }
    if (ct == null) continue;

    return {
      prompt_tokens: pt,
      completion_tokens: ct,
      tps: extractTpsFromOpenAiStyleChunk(chunk),
      prompt_cached_tokens: pcForTurn,
    };
  }
  return null;
}
