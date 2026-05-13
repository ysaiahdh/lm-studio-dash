/**
 * Mutable buffer for newline-terminated UTF-8 chunks (e.g. upstream SSE).
 * Browser copy: `client/src/lib/sseUtf8LineAccumulator.ts` — keep behavior in sync.
 */
export type SseUtf8LineBuffer = { carry: string };

/**
 * Append a UTF-8 fragment, cap unbounded growth of the carry buffer, emit every
 * completed `\n`-terminated line. Trailing partial line stays in `buf.carry`.
 */
export function appendUtf8ChunkEmitCompleteLines(
  buf: SseUtf8LineBuffer,
  chunkUtf8: string,
  maxCarryChars: number,
  onLine: (line: string) => void
): void {
  let s = buf.carry + chunkUtf8;
  if (s.length > maxCarryChars) {
    s = s.slice(-maxCarryChars);
  }
  const parts = s.split("\n");
  buf.carry = parts.pop() ?? "";
  for (const line of parts) {
    onLine(line);
  }
}
