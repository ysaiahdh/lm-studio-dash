import { describe, expect, it } from "vitest";
import {
  PROMPT_CACHE_RECEIPT_PAD_DIAGNOSTICS,
  PROMPT_CACHE_RECEIPT_PAD_SSE,
  promptCacheLogReceiptWallWindow,
} from "../src/promptCacheLogCorrelation.js";

describe("promptCacheLogReceiptWallWindow", () => {
  it("subtracts span and pad before, adds pad after", () => {
    const { windowStartTs, windowEndTs } = promptCacheLogReceiptWallWindow(
      1_000_000,
      10_000,
      5_000,
      2_000
    );
    expect(windowStartTs).toBe(1_000_000 - 10_000 - 5_000);
    expect(windowEndTs).toBe(1_000_000 + 2_000);
  });

  it("treats null, undefined, NaN, and Infinity stream span as zero", () => {
    expect(
      promptCacheLogReceiptWallWindow(100, null, 3, 4).windowStartTs
    ).toBe(97);
    expect(
      promptCacheLogReceiptWallWindow(100, undefined, 3, 4).windowStartTs
    ).toBe(97);
    expect(
      promptCacheLogReceiptWallWindow(100, Number.NaN, 3, 4).windowStartTs
    ).toBe(97);
    expect(
      promptCacheLogReceiptWallWindow(100, Number.POSITIVE_INFINITY, 3, 4).windowStartTs
    ).toBe(97);
  });

  it("floors negative span to zero", () => {
    const { windowStartTs } = promptCacheLogReceiptWallWindow(50, -9, 1, 1);
    expect(windowStartTs).toBe(49);
  });

  it("does not emit negative window start", () => {
    const { windowStartTs } = promptCacheLogReceiptWallWindow(100, 500, 1_000, 1);
    expect(windowStartTs).toBe(0);
  });
});

describe("prompt cache receipt pad constants", () => {
  it("exports stable SSE and diagnostics pads", () => {
    expect(PROMPT_CACHE_RECEIPT_PAD_SSE).toEqual({ beforeMs: 15_000, afterMs: 5_000 });
    expect(PROMPT_CACHE_RECEIPT_PAD_DIAGNOSTICS).toEqual({
      beforeMs: 25_000,
      afterMs: 12_000,
    });
  });
});
