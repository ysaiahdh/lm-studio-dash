/**
 * End-to-end checks: rollup → insertCompletion (lms_log-style row) → completion_observations.prompt_cached_tokens.
 * Uses the shared vitest DB from test/setup-env.ts (fileParallelism: false).
 */
import { afterEach, describe, expect, it } from "vitest";
import { getDb } from "../src/db/index.js";
import {
  emptySseRollupState,
  ingestSseDataLineIntoRollup,
  recordCompletionFromSseRollup,
} from "../src/sseCompletion.js";

const PATH_TAG = "/vitest-sse-cache-db";
const RAW_BACKFILL = "vitest-sse-cache-backfill";

function cleanup(): void {
  const db = getDb();
  db.prepare(`DELETE FROM completion_observations WHERE path = ?`).run(PATH_TAG);
  db.prepare(`DELETE FROM cache_log_events WHERE raw_content = ?`).run(RAW_BACKFILL);
}

afterEach(() => {
  cleanup();
});

describe("SSE completion → DB prompt_cached_tokens", () => {
  it("persists merged cached_tokens when the final usage chunk omits prompt_tokens_details", () => {
    const state = emptySseRollupState();
    ingestSseDataLineIntoRollup(
      `data: ${JSON.stringify({
        id: "chatcmpl-vitest-cache-merge",
        usage: {
          prompt_tokens: 24,
          completion_tokens: 1,
          total_tokens: 25,
          prompt_tokens_details: { cached_tokens: 20 },
        },
      })}`,
      state,
    );
    ingestSseDataLineIntoRollup(
      `data: ${JSON.stringify({
        id: "chatcmpl-vitest-cache-merge",
        usage: { prompt_tokens: 24, completion_tokens: 511, total_tokens: 535 },
      })}`,
      state,
    );

    recordCompletionFromSseRollup(state, PATH_TAG, 200, null, 100, null, {
      queueInsert: false,
    });

    const row = getDb()
      .prepare(
        `SELECT prompt_cached_tokens, prompt_tokens, completion_tokens
         FROM completion_observations WHERE path = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(PATH_TAG) as {
      prompt_cached_tokens: number | null;
      prompt_tokens: number | null;
      completion_tokens: number | null;
    };

    expect(row).toBeTruthy();
    expect(row.prompt_tokens).toBe(24);
    expect(row.completion_tokens).toBe(511);
    expect(row.prompt_cached_tokens).toBe(20);
  });

  it("backfills prompt_cached_tokens from cache_log_events when usage has no API cache field", () => {
    const cacheTs = Date.now() - 800;
    getDb()
      .prepare(
        `INSERT INTO cache_log_events (ts, source, model, used_tokens, budget_tokens, lms_timestamp_ms, raw_content)
         VALUES (?, 'server', NULL, 18, 40, NULL, ?)`,
      )
      .run(cacheTs, RAW_BACKFILL);

    const state = emptySseRollupState();
    ingestSseDataLineIntoRollup(
      `data: ${JSON.stringify({
        id: "chatcmpl-vitest-cache-log",
        usage: { prompt_tokens: 24, completion_tokens: 3, total_tokens: 27 },
      })}`,
      state,
    );

    recordCompletionFromSseRollup(state, PATH_TAG, 200, null, 2_000, 50, {
      queueInsert: false,
    });

    const row = getDb()
      .prepare(
        `SELECT prompt_cached_tokens FROM completion_observations WHERE path = ? ORDER BY id DESC LIMIT 1`,
      )
      .get(PATH_TAG) as { prompt_cached_tokens: number | null };

    expect(row?.prompt_cached_tokens).toBe(18);
  });
});
