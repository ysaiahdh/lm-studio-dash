/** SSE completion rollup: tight wall window around stream end vs `cache_log_events.ts`. */
export const PROMPT_CACHE_RECEIPT_PAD_SSE = { beforeMs: 15_000, afterMs: 5_000 } as const;

/** Diagnostics NDJSON ingest: slightly looser window (log lines can lag stream stats). */
export const PROMPT_CACHE_RECEIPT_PAD_DIAGNOSTICS = { beforeMs: 25_000, afterMs: 12_000 } as const;

/**
 * Maps ingest wall time + optional stream span to a `[windowStartTs, windowEndTs]` range on
 * `cache_log_events.ts` (server receipt clock).
 */
export function promptCacheLogReceiptWallWindow(
  insertTsMs: number,
  streamElapsedMs: number | null | undefined,
  padBeforeMs: number,
  padAfterMs: number
): { windowStartTs: number; windowEndTs: number } {
  const span =
    streamElapsedMs != null && Number.isFinite(streamElapsedMs)
      ? Math.max(0, streamElapsedMs)
      : 0;
  return {
    windowStartTs: Math.max(0, insertTsMs - span - padBeforeMs),
    windowEndTs: insertTsMs + padAfterMs,
  };
}
