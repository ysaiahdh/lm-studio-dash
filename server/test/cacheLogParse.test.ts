import { describe, expect, it } from "vitest";
import {
  parseCacheFromLmsServerJsonLine,
  parsePromptCacheFromPlainText,
} from "../src/cacheLogParse.js";

describe("parsePromptCacheFromPlainText", () => {
  it("parses MLX-style cache line", () => {
    const s =
      "[2026-05-13 08:52:05][DEBUG][cache_wrapper][INFO]: Prompt cache: using 422/433 tokens from cache";
    expect(parsePromptCacheFromPlainText(s)).toEqual({ used: 422, budget: 433 });
  });

  it("rejects user text that only mentions cache", () => {
    expect(parsePromptCacheFromPlainText("please use cache warming")).toBeNull();
  });

  it("rejects impossible ratios", () => {
    expect(
      parsePromptCacheFromPlainText("Prompt cache: using 500/10 tokens from cache"),
    ).toBeNull();
  });
});

describe("parseCacheFromLmsServerJsonLine", () => {
  it("parses server NDJSON envelope", () => {
    const line = JSON.stringify({
      timestamp: 1_778_655_171_001,
      data: {
        type: "server.log",
        content:
          "[2026-05-13 08:52:51][DEBUG][cache_wrapper][INFO]: Prompt cache: using 4/17 tokens from cache",
        level: "debug",
      },
    });
    const r = parseCacheFromLmsServerJsonLine(line);
    expect(r).toMatchObject({
      used: 4,
      budget: 17,
      lmsTimestampMs: 1_778_655_171_001,
    });
    expect(r?.raw).toContain("cache_wrapper");
  });

  it("returns null for non-server.log types", () => {
    const line = JSON.stringify({
      timestamp: 1,
      data: { type: "other", content: "Prompt cache: using 1/2 tokens from cache" },
    });
    expect(parseCacheFromLmsServerJsonLine(line)).toBeNull();
  });
});
