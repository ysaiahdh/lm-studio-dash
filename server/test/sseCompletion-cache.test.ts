import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/db/migrate.js";
import { lookupPromptCacheUsedFromLogEvents } from "../src/db/index.js";
import {
  extractPromptCachedTokensFromStats,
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

  it("falls back to stats.cached_prompt_tokens when usage omits details", () => {
    const row = extractUsageFromSseChunk({
      usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
      stats: { cached_prompt_tokens: 9 },
    });
    expect(row?.prompt_cached_tokens).toBe(9);
  });
});

describe("extractPromptCachedTokensFromStats", () => {
  it("reads nested prompt_tokens_details", () => {
    expect(
      extractPromptCachedTokensFromStats({
        prompt_tokens_details: { cached_tokens: 12 },
      }),
    ).toBe(12);
  });
});

describe("lookupPromptCacheUsedFromLogEvents", () => {
  it("returns latest row in window and respects maxPromptTokens slack", () => {
    const db = new Database(":memory:");
    migrate(db);
    const t = 1_700_000_000_000;
    db.prepare(
      `INSERT INTO cache_log_events (ts, source, model, used_tokens, budget_tokens, lms_timestamp_ms, raw_content)
       VALUES (?, 'server', NULL, 17, 30, NULL, 'vitest-lookup')`,
    ).run(t);
    expect(
      lookupPromptCacheUsedFromLogEvents(db, {
        windowStartTs: t - 1,
        windowEndTs: t + 1,
        maxPromptTokens: 24,
      }),
    ).toBe(17);
    expect(
      lookupPromptCacheUsedFromLogEvents(db, {
        windowStartTs: t - 1,
        windowEndTs: t + 1,
        maxPromptTokens: 4,
      }),
    ).toBeNull();
    db.close();
  });
});
