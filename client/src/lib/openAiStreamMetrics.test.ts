import { describe, expect, it } from "vitest";
import {
  extractPromptCachedTokensFromChunkSurface,
  extractPromptCachedTokensFromOpenAiStyleChunk,
  extractPromptCachedTokensFromStats,
  extractPromptCachedTokensFromUsage,
  extractTpsFromOpenAiStyleChunk,
} from "./openAiStreamMetrics";

describe("openAiStreamMetrics", () => {
  it("extractTpsFromOpenAiStyleChunk prefers stats", () => {
    expect(
      extractTpsFromOpenAiStyleChunk({
        stats: { tokens_per_second: 12.5 },
        usage: { completion_tokens: 1 },
      })
    ).toBe(12.5);
  });

  it("extractTpsFromOpenAiStyleChunk falls back to usage", () => {
    expect(
      extractTpsFromOpenAiStyleChunk({
        usage: { tps: 3 },
      })
    ).toBe(3);
  });

  it("extractPromptCachedTokensFromStats reads cached_prompt_tokens", () => {
    expect(
      extractPromptCachedTokensFromStats({ cached_prompt_tokens: 422 }),
    ).toBe(422);
  });

  it("extractTpsFromOpenAiStyleChunk reads nested response.stats", () => {
    expect(
      extractTpsFromOpenAiStyleChunk({
        response: { stats: { tokens_per_second: 88 } },
      }),
    ).toBe(88);
  });

  it("extractPromptCachedTokensFromChunkSurface reads response.stats", () => {
    expect(
      extractPromptCachedTokensFromChunkSurface({
        response: { stats: { cached_prompt_tokens: 51 } },
      }),
    ).toBe(51);
  });

  it("extractTpsFromOpenAiStyleChunk reads choices[0].stats", () => {
    expect(
      extractTpsFromOpenAiStyleChunk({
        choices: [{ stats: { tokens_per_second: 77 } }],
      }),
    ).toBe(77);
  });

  it("extractPromptCachedTokensFromChunkSurface reads choices[0].stats", () => {
    expect(
      extractPromptCachedTokensFromChunkSurface({
        choices: [{ stats: { cached_prompt_tokens: 199 } }],
      }),
    ).toBe(199);
  });

  it("extractPromptCachedTokensFromUsage reads input_tokens_details.cached_tokens", () => {
    expect(
      extractPromptCachedTokensFromUsage({
        input_tokens: 100,
        output_tokens: 2,
        input_tokens_details: { cached_tokens: 88 },
      }),
    ).toBe(88);
  });

  it("extractPromptCachedTokensFromOpenAiStyleChunk merges cache from choices[0].usage when root omits it", () => {
    expect(
      extractPromptCachedTokensFromOpenAiStyleChunk({
        usage: {
          prompt_tokens: 117,
          completion_tokens: 9,
          total_tokens: 126,
        },
        choices: [
          {
            usage: {
              prompt_tokens_details: { cached_tokens: 100 },
            },
          },
        ],
      }),
    ).toBe(100);
  });
});
