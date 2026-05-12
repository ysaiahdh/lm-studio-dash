/** Pino numeric levels */
const PINO_LEVELS: Record<number, string> = {
  10: "TRACE",
  20: "DEBUG",
  30: "INFO",
  40: "WARN",
  50: "ERROR",
  60: "FATAL",
};

export type LogLevelKey = "trace" | "debug" | "info" | "warn" | "error" | "fatal" | "unknown";

export type ParsedLogLine =
  | {
      kind: "structured";
      levelKey: LogLevelKey;
      levelLabel: string;
      time: string | null;
      message: string;
      detail: string | null;
    }
  | { kind: "text"; text: string };

function normalizeLevelKey(
  level: unknown,
  numericLevel: number | null,
): { key: LogLevelKey; label: string } {
  if (typeof level === "string") {
    const u = level.toUpperCase();
    const map: Record<string, LogLevelKey> = {
      TRACE: "trace",
      DEBUG: "debug",
      INFO: "info",
      INFORMATION: "info",
      WARN: "warn",
      WARNING: "warn",
      ERROR: "error",
      ERR: "error",
      FATAL: "fatal",
      CRITICAL: "fatal",
    };
    const key = map[u] ?? "unknown";
    return { key, label: u };
  }
  if (numericLevel != null && PINO_LEVELS[numericLevel]) {
    const label = PINO_LEVELS[numericLevel];
    const key =
      numericLevel <= 10
        ? "trace"
        : numericLevel <= 20
          ? "debug"
          : numericLevel <= 30
            ? "info"
            : numericLevel <= 40
              ? "warn"
              : numericLevel <= 50
                ? "error"
                : "fatal";
    return { key, label };
  }
  return { key: "unknown", label: "LOG" };
}

function formatTime(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === "number" && Number.isFinite(v)) {
    const d = new Date(v > 1e12 ? v : v * 1000);
    if (!Number.isNaN(d.getTime())) return d.toISOString().replace("T", " ").slice(0, 23);
  }
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 1e9) {
      const d = new Date(n > 1e12 ? n : n * 1000);
      if (!Number.isNaN(d.getTime())) return d.toISOString().replace("T", " ").slice(0, 23);
    }
    return v.length > 26 ? `${v.slice(0, 23)}…` : v;
  }
  return null;
}

function pickMessage(obj: Record<string, unknown>): string {
  const keys = ["msg", "message", "text", "body", "content", "reason"] as const;
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v;
  }
  return "";
}

/** Strip common headline keys; remainder shown as compact JSON for debugging */
function buildDetail(obj: Record<string, unknown>, message: string): string | null {
  const skip = new Set([
    "level",
    "time",
    "timestamp",
    "ts",
    "msg",
    "message",
    "text",
    "body",
    "content",
    "reason",
    "pid",
    "hostname",
    "name",
    "v",
    "severity",
  ]);
  const rest: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (skip.has(k)) continue;
    rest[k] = v;
  }
  const keys = Object.keys(rest);
  if (keys.length === 0) return null;
  try {
    return JSON.stringify(rest, null, 0);
  } catch {
    return message ? null : String(keys.length);
  }
}

/**
 * Parse one log line: Pino JSON, LM-style JSON, or plain text.
 */
export function parseLogLine(line: string): ParsedLogLine {
  const trimmed = line.trim();
  if (!trimmed.startsWith("{")) return { kind: "text", text: line };

  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(trimmed) as Record<string, unknown>;
    if (!obj || typeof obj !== "object") return { kind: "text", text: line };
  } catch {
    return { kind: "text", text: line };
  }

  const numLevel = typeof obj.level === "number" ? obj.level : null;
  const strLevel = obj.severity ?? obj.level;
  const { key, label } = normalizeLevelKey(strLevel, numLevel);

  const time =
    formatTime(obj.time) ??
    formatTime(obj.timestamp) ??
    formatTime(obj.ts) ??
    formatTime(obj.t);

  const message = pickMessage(obj);
  const detail = buildDetail(obj, message);
  let headline = message || (detail ? "(no message)" : "");
  if (!headline) {
    try {
      const compact = JSON.stringify(obj);
      headline = compact.length > 180 ? `${compact.slice(0, 177)}…` : compact;
    } catch {
      headline = trimmed.slice(0, 200);
    }
  }

  return {
    kind: "structured",
    levelKey: key,
    levelLabel: label,
    time,
    message: headline,
    detail: detail && detail.length > 280 ? `${detail.slice(0, 277)}…` : detail,
  };
}

export const LOG_LEVEL_CLASS: Record<LogLevelKey, string> = {
  trace: "text-zinc-500",
  debug: "text-sky-600 dark:text-sky-400",
  info: "text-blue-600 dark:text-blue-400",
  warn: "text-amber-600 dark:text-amber-400",
  error: "text-red-600 dark:text-red-400",
  fatal: "text-red-800 dark:text-red-300 font-semibold",
  unknown: "text-muted-foreground",
};
