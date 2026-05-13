import { describe, expect, it } from "vitest";
import {
  emptySseRollupState,
  foldSseBufferIntoRollup,
  ingestSseDataLineIntoRollup,
  parsedUsageFromRollup,
} from "../src/sseCompletion.js";

describe("SSE rollup incremental vs fold", () => {
  it("matches parseUsageFromSseBuffer semantics for mixed delta + usage", () => {
    const delta = { choices: [{ delta: { content: "hi" } }], stats: { tokens_per_second: 33.3 } };
    const usageOnly = {
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
    };
    const sse =
      `data: ${JSON.stringify(delta)}\n\n` +
      `data: ${JSON.stringify(usageOnly)}\n\n` +
      `data: [DONE]\n\n`;

    const folded = foldSseBufferIntoRollup(sse);
    const inc = emptySseRollupState();
    for (const line of sse.split("\n")) {
      ingestSseDataLineIntoRollup(line, inc);
    }
    expect(parsedUsageFromRollup(inc)).toEqual(parsedUsageFromRollup(folded));
    expect(parsedUsageFromRollup(folded)).toMatchObject({
      prompt_tokens: 2,
      completion_tokens: 3,
      tps: 33.3,
    });
  });

  it("collects assistant text in one pass when collectAssistant is true", () => {
    const sse =
      `data: ${JSON.stringify({ choices: [{ delta: { content: "a" } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content: "b" } }] })}\n\n`;
    const r = foldSseBufferIntoRollup(sse, { collectAssistant: true });
    expect(r.assistantParts.join("")).toBe("ab");
  });
});
