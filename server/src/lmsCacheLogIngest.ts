import type { ChildProcess } from "node:child_process";
import { effectiveLmDashCacheLogIngest } from "./effectiveTelemetry.js";
import { getDb, insertCacheLogEvent } from "./db/index.js";
import { parseCacheFromLmsServerJsonLine } from "./cacheLogParse.js";
import { spawnLmsLogStream } from "./lmsRunner.js";

let child: ChildProcess | null = null;
let carry = "";
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let ingestStopped = false;

function ingestEnabled(): boolean {
  return effectiveLmDashCacheLogIngest();
}

function scheduleRestart(): void {
  if (restartTimer) return;
  if (!ingestEnabled() || ingestStopped) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startLmsCacheLogIngest();
  }, 5000);
}

function onLine(line: string): void {
  const parsed = parseCacheFromLmsServerJsonLine(line);
  if (!parsed) return;
  try {
    insertCacheLogEvent(getDb(), {
      source: "server",
      model: null,
      used_tokens: parsed.used,
      budget_tokens: parsed.budget,
      lms_timestamp_ms: parsed.lmsTimestampMs,
      raw_content: parsed.raw,
    });
  } catch {
    /* ignore sqlite errors for ingest path */
  }
}

/** Start or keep running ingest when prefs/env say it is on. */
export function startLmsCacheLogIngest(): void {
  if (!ingestEnabled() || ingestStopped) return;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (child && !child.killed) return;

  child = spawnLmsLogStream({ source: "server", jsonLines: true });

  carry = "";
  const c = child;
  c.stdout?.setEncoding("utf8");
  c.stdout?.on("data", (chunk: string) => {
    carry += chunk;
    const parts = carry.split("\n");
    carry = parts.pop() ?? "";
    for (const part of parts) {
      if (part.trim()) onLine(part);
    }
  });
  c.stderr?.setEncoding("utf8");
  c.stderr?.on("data", () => {
    /* LM CLI may print banners; ignore */
  });
  c.on("error", () => {
    child = null;
    scheduleRestart();
  });
  c.on("close", () => {
    if (child === c) child = null;
    scheduleRestart();
  });
}

/**
 * Apply effective prefs/env: stop subprocess when disabled; start when enabled.
 * Call after telemetry preference changes. Does nothing after full shutdown.
 */
export function syncCacheLogIngestWithEffective(): void {
  if (ingestStopped) return;
  if (!ingestEnabled()) {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child && !child.killed) {
      child.kill("SIGTERM");
    }
    child = null;
    carry = "";
    return;
  }
  startLmsCacheLogIngest();
}

export function stopLmsCacheLogIngest(): void {
  ingestStopped = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (child && !child.killed) {
    child.kill("SIGTERM");
  }
  child = null;
  carry = "";
}
