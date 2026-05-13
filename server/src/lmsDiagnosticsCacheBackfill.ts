import type Database from "better-sqlite3";
import {
  lookupPromptCacheUsedFromLogEvents,
  lookupPromptCacheUsedFromLogEventsNearLmsTimestamp,
} from "./db/index.js";
import type { ParsedModelOutputCompletion } from "./lmsModelOutputParse.js";
import {
  PROMPT_CACHE_RECEIPT_PAD_DIAGNOSTICS,
  promptCacheLogReceiptWallWindow,
} from "./promptCacheLogCorrelation.js";

/** Fills **`prompt_cached_tokens`** from **`cache_log_events`** when diagnostics stats omit API cache tallies. */
export function backfillDiagnosticsPromptCachedFromCacheLog(
  db: Database.Database,
  parsed: ParsedModelOutputCompletion
): ParsedModelOutputCompletion {
  const existing = parsed.prompt_cached_tokens;
  if (existing != null && Number.isFinite(existing) && existing > 0) return parsed;
  if (Number.isFinite(parsed.lms_timestamp_ms)) {
    const fromLms = lookupPromptCacheUsedFromLogEventsNearLmsTimestamp(db, {
      lmsEventMs: parsed.lms_timestamp_ms,
      maxPromptTokens: parsed.prompt_tokens,
    });
    if (fromLms != null) return { ...parsed, prompt_cached_tokens: fromLms };
  }
  const insertTs = Date.now();
  const { windowStartTs, windowEndTs } = promptCacheLogReceiptWallWindow(
    insertTs,
    parsed.stream_elapsed_ms,
    PROMPT_CACHE_RECEIPT_PAD_DIAGNOSTICS.beforeMs,
    PROMPT_CACHE_RECEIPT_PAD_DIAGNOSTICS.afterMs
  );
  const fromWall = lookupPromptCacheUsedFromLogEvents(db, {
    windowStartTs,
    windowEndTs,
    maxPromptTokens:
      parsed.prompt_tokens != null && parsed.prompt_tokens > 0 ? parsed.prompt_tokens : null,
  });
  if (fromWall != null) return { ...parsed, prompt_cached_tokens: fromWall };
  return parsed;
}
