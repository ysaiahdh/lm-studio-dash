/**
 * Newline-terminated UTF-8 accumulation (browser chat SSE).
 * Mirrors `server/src/sseUtf8LineAccumulator.ts` — keep behavior in sync.
 */

export type SseUtf8LineBuffer = { carry: string };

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
