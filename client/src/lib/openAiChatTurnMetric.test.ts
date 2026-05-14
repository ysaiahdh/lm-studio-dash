import { describe, expect, it } from "vitest";
import { parseTurnMetricFromOpenAiSseChunk } from "./openAiChatTurnMetric";

describe("parseTurnMetricFromOpenAiSseChunk", () => {
  it("uses choices[0].usage when root usage is incomplete", () => {
    const row = parseTurnMetricFromOpenAiSseChunk({
      usage: { prompt_tokens: 117 },
      choices: [
        {
          usage: {
            prompt_tokens: 117,
            completion_tokens: 9,
            total_tokens: 126,
            prompt_tokens_details: { cached_tokens: 100 },
          },
        },
      ],
    });
    expect(row).toEqual({
      prompt_tokens: 117,
      completion_tokens: 9,
      tps: null,
      prompt_cached_tokens: 100,
    });
  });

  it("prefers first surface that yields completion_tokens (root before choice)", () => {
    const row = parseTurnMetricFromOpenAiSseChunk({
      usage: {
        prompt_tokens: 2,
        completion_tokens: 3,
        total_tokens: 5,
      },
      choices: [
        {
          usage: {
            prompt_tokens: 9,
            completion_tokens: 9,
            total_tokens: 18,
          },
        },
      ],
    });
    expect(row?.prompt_tokens).toBe(2);
    expect(row?.completion_tokens).toBe(3);
  });
});
