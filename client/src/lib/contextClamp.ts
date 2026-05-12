/** Resolve `lms load --context-length` from target + optional floor/ceiling (tokens). */
export function clampContextTokens(
  target: string,
  floor: string,
  ceiling: string
): number | undefined {
  if (!target.trim()) return undefined;
  let n = Math.floor(Number(target.replace(/,/g, "")));
  if (!Number.isFinite(n) || n <= 0) return undefined;
  if (floor.trim()) {
    const lo = Math.floor(Number(floor.replace(/,/g, "")));
    if (Number.isFinite(lo) && lo > 0) n = Math.max(n, lo);
  }
  if (ceiling.trim()) {
    const hi = Math.floor(Number(ceiling.replace(/,/g, "")));
    if (Number.isFinite(hi) && hi > 0) n = Math.min(n, hi);
  }
  if (!Number.isFinite(n) || n <= 0) return undefined;
  return n;
}
