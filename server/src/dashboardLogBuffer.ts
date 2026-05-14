/** In-memory tail of dashboard server (Fastify/pino) log lines for the Logs UI. */

const MAX_LINES = 800;
const MAX_LINE_CHARS = 4096;

const lines: string[] = [];
let pending = "";

export function appendDashboardLogChunk(chunk: string): void {
  pending += chunk;
  const parts = pending.split("\n");
  pending = parts.pop() ?? "";
  for (const raw of parts) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const line =
      trimmed.length > MAX_LINE_CHARS ? `${trimmed.slice(0, MAX_LINE_CHARS)}…` : trimmed;
    lines.push(line);
    if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES);
  }
}

export function getDashboardLogsSnapshot(): string[] {
  return lines.slice();
}

/** UTF-8 byte size of the in-memory tail (lines + partial line carry). */
export function getDashboardLogsBufferByteLength(): number {
  let n = Buffer.byteLength(pending, "utf8");
  for (const line of lines) {
    n += Buffer.byteLength(line, "utf8") + 1;
  }
  return n;
}

/** Drop queued lines (used when server purges all dashboard "memory"). */
export function clearDashboardLogBuffer(): void {
  lines.length = 0;
  pending = "";
}
