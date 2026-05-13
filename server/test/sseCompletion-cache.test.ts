import { describe, expect, it } from "vitest";
import {
  extractPromptCachedTokensFromUsage,
  extractUsageFromSseChunk,
} from "../src/sseCompletion.js";

describe("extractPromptCachedTokensFromUsage", () => {
  it("reads snake_case cached_tokens", () => {
    expect(
      extractPromptCachedTokensFromUsage({
        prompt_tokens: 100,
        prompt_tokens_details: { cached_tokens: 40 },
      }),
    ).toBe(40);
  });

  it("reads camelCase cachedTokens", () => {
    expect(
      extractPromptCachedTokensFromUsage({
        promptTokensDetails: { cachedTokens: 7 },
      }),
    ).toBe(7);
  });

  it("returns null when missing", () => {
    expect(extractPromptCachedTokensFromUsage({ prompt_tokens: 3 })).toBeNull();
  });
});

describe("extractUsageFromSseChunk", () => {
  it("includes prompt_cached_tokens on usage chunk", () => {
    const row = extractUsageFromSseChunk({
      model: "m",
      usage: {
        prompt_tokens: 50,
        completion_tokens: 2,
        total_tokens: 52,
        prompt_tokens_details: { cached_tokens: 30 },
      },
    });
    expect(row?.prompt_cached_tokens).toBe(30);
  });
});
