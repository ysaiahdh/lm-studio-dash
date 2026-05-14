import type Database from "better-sqlite3";
import { clearDashboardLogBuffer } from "./dashboardLogBuffer.js";
import { getDb, insertEvent } from "./db/index.js";
import { clearHfModelCache } from "./hfModelCache.js";
import { clearLiveActivityMemory } from "./liveActivity.js";
import { resetDiagnosticsBurstSessionState } from "./lmsDiagnosticsSyntheticIds.js";

/** Client must send this exact string in JSON `confirm` to run the wipe (write auth still required). */
export const CLEAR_APPLICATION_MEMORY_CONFIRM = "DELETE ALL DASHBOARD DATA" as const;

const TABLES = [
  "metric_samples",
  "events",
  "completion_observations",
  "rollups_daily",
  "cache_log_events",
  "chat_turn_snapshots",
] as const;

/** SQLite-only delete (tests may pass an in-memory DB). */
export function deleteApplicationDataFromDb(db: Database.Database): void {
  const run = db.transaction(() => {
    for (const name of TABLES) {
      db.prepare(`DELETE FROM ${name}`).run();
    }
  });
  run();
}

/**
 * Deletes all rows from telemetry / analytics / chat snapshot tables, clears in-memory tails and caches,
 * and inserts a single `app_memory_cleared` event. Does not modify `server-prefs.json` or the database file itself.
 */
export function wipeApplicationMemory(): { clearedTables: readonly string[] } {
  const db = getDb();
  deleteApplicationDataFromDb(db);

  clearDashboardLogBuffer();
  clearLiveActivityMemory();
  resetDiagnosticsBurstSessionState();
  clearHfModelCache();

  insertEvent(getDb(), "app_memory_cleared", {
    clearedTables: [...TABLES],
    at: Date.now(),
  });

  return { clearedTables: TABLES };
}
