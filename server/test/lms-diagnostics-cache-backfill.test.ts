/**
 * Diagnostics ingest path: correlate `cache_log_events` → `prompt_cached_tokens` on parsed completions.
 * Uses the shared vitest DB from test/setup-env.ts (fileParallelism: false).
 */
import { afterEach, describe, expect, it } from "vitest";
import { getDb, insertCacheLogEvent } from "../src/db/index.js";
import { backfillDiagnosticsPromptCachedFromCacheLog } from "../src/lmsDiagnosticsCacheBackfill.js";

const RAW = "vitest-diagnostics-cache-backfill";

function cleanup(): void {
  getDb().prepare(`DELETE FROM cache_log_events WHERE raw_content = ?`).run(RAW);
}

afterEach(() => {
  cleanup();
});

describe("backfillDiagnosticsPromptCachedFromCacheLog", () => {
  it("matches by lms_timestamp_ms on cache rows when present", () => {
    const lmsMs = 1_718_000_000_000;
    insertCacheLogEvent(getDb(), {
      used_tokens: 33,
      budget_tokens: 80,
      lms_timestamp_ms: lmsMs,
      raw_content: RAW,
    });
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), {
      model: "m",
      lms_timestamp_ms: lmsMs + 2000,
      prompt_tokens: 12_000,
      completion_tokens: 1,
    });
    expect(out.prompt_cached_tokens).toBe(33);
  });

  it("falls back to wall-clock cache_log_events.ts window", () => {
    insertCacheLogEvent(getDb(), {
      used_tokens: 19,
      budget_tokens: 40,
      lms_timestamp_ms: null,
      raw_content: RAW,
    });
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), {
      model: "m",
      lms_timestamp_ms: 1,
      prompt_tokens: 100,
      completion_tokens: 1,
      stream_elapsed_ms: 2000,
    });
    expect(out.prompt_cached_tokens).toBe(19);
  });

  it("uses wall-clock path when lms_timestamp_ms is not finite", () => {
    insertCacheLogEvent(getDb(), {
      used_tokens: 42,
      budget_tokens: 80,
      lms_timestamp_ms: null,
      raw_content: RAW,
    });
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), {
      model: "m",
      lms_timestamp_ms: Number.NaN,
      prompt_tokens: 100,
      completion_tokens: 1,
      stream_elapsed_ms: 2000,
    });
    expect(out.prompt_cached_tokens).toBe(42);
  });

  it("respects maxPromptTokens when correlating", () => {
    insertCacheLogEvent(getDb(), {
      used_tokens: 50_000,
      budget_tokens: 60_000,
      lms_timestamp_ms: null,
      raw_content: RAW,
    });
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), {
      model: "m",
      lms_timestamp_ms: 1,
      prompt_tokens: 100,
      completion_tokens: 1,
      stream_elapsed_ms: 500,
    });
    expect(out.prompt_cached_tokens).toBeUndefined();
  });

  it("returns the same object when prompt_cached_tokens is already positive", () => {
    insertCacheLogEvent(getDb(), {
      used_tokens: 99,
      budget_tokens: 200,
      lms_timestamp_ms: null,
      raw_content: RAW,
    });
    const parsed = {
      model: "m",
      lms_timestamp_ms: 1_718_000_000_000,
      prompt_tokens: 50,
      completion_tokens: 1,
      prompt_cached_tokens: 7,
    };
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), parsed);
    expect(out).toBe(parsed);
    expect(out.prompt_cached_tokens).toBe(7);
  });

  it("still correlates when prompt_cached_tokens is zero", () => {
    insertCacheLogEvent(getDb(), {
      used_tokens: 12,
      budget_tokens: 40,
      lms_timestamp_ms: null,
      raw_content: RAW,
    });
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), {
      model: "m",
      lms_timestamp_ms: 1,
      prompt_tokens: 80,
      completion_tokens: 1,
      stream_elapsed_ms: 1000,
      prompt_cached_tokens: 0,
    });
    expect(out.prompt_cached_tokens).toBe(12);
  });

  it("returns unchanged when no cache rows match", () => {
    const parsed = {
      model: "m",
      lms_timestamp_ms: 1,
      prompt_tokens: 10,
      completion_tokens: 1,
    };
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), parsed);
    expect(out.prompt_cached_tokens).toBeUndefined();
  });

  it("wall fallback runs without prompt_tokens (uncapped cache match)", () => {
    insertCacheLogEvent(getDb(), {
      used_tokens: 8,
      budget_tokens: 20,
      lms_timestamp_ms: null,
      raw_content: RAW,
    });
    const out = backfillDiagnosticsPromptCachedFromCacheLog(getDb(), {
      model: "m",
      lms_timestamp_ms: 1,
      completion_tokens: 1,
      stream_elapsed_ms: 500,
    });
    expect(out.prompt_cached_tokens).toBe(8);
  });
});
