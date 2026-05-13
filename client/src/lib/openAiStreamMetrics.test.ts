import { describe, expect, it } from "vitest";
import { extractTpsFromOpenAiStyleChunk } from "./openAiStreamMetrics";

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
});
