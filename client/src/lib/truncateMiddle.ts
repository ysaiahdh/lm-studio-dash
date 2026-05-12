/** Shorten a string for UI with an ellipsis in the middle; preserves start and end. */
export function truncateMiddle(s: string, max: number): string {
  if (s.length <= max) return s;
  const inner = max - 1;
  const left = Math.floor(inner / 2);
  const right = inner - left;
  return `${s.slice(0, left)}…${s.slice(s.length - right)}`;
}
