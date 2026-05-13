import fs from "node:fs";
import path from "node:path";
import { getDashboardLogsBufferByteLength } from "./dashboardLogBuffer.js";
import { env } from "./env.js";

export type DashboardLogStorageStats = {
  /** In-memory NDJSON tail shown on Logs page. */
  bufferBytes: number;
  /** On-disk append-only log file when `LOG_FILE` is set and the path exists as a file. */
  fileBytes: number | null;
  /** `bufferBytes` + `fileBytes` (treats missing file as 0). */
  totalBytes: number;
  /** Whether `LOG_FILE` was configured (file may not exist yet). */
  logFileConfigured: boolean;
};

export function getDashboardLogStorageStats(): DashboardLogStorageStats {
  const bufferBytes = getDashboardLogsBufferByteLength();
  const raw = env.LOG_FILE?.trim();
  let fileBytes: number | null = null;
  if (raw?.length) {
    const resolved = path.isAbsolute(raw) ? raw : path.resolve(process.cwd(), raw);
    try {
      const st = fs.statSync(resolved);
      if (st.isFile()) fileBytes = st.size;
    } catch {
      fileBytes = null;
    }
  }
  return {
    bufferBytes,
    fileBytes,
    totalBytes: bufferBytes + (fileBytes ?? 0),
    logFileConfigured: Boolean(raw?.length),
  };
}
