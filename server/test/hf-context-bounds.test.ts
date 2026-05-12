import { describe, expect, it } from "vitest";
import { extractMaxContextFromConfigJson } from "../src/hfContextBounds.js";

describe("extractMaxContextFromConfigJson", () => {
  it("reads max_position_embeddings", () => {
    expect(extractMaxContextFromConfigJson({ max_position_embeddings: 2048 })).toBe(2048);
  });

  it("prefers the largest among standard keys", () => {
    expect(
      extractMaxContextFromConfigJson({
        max_position_embeddings: 4096,
        sliding_window: 2047,
      })
    ).toBe(4096);
  });

  it("reads nested text_config", () => {
    expect(
      extractMaxContextFromConfigJson({
        text_config: { max_position_embeddings: 8192 },
      })
    ).toBe(8192);
  });

  it("returns null when nothing matches", () => {
    expect(extractMaxContextFromConfigJson({ hidden_size: 768 })).toBeNull();
  });
});
