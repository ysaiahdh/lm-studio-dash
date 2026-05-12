/**
 * Min/max of numeric series values across `keys`, with symmetric padding so
 * Recharts Y-axes follow the data instead of a huge default span.
 */
export function dataExtent(
  rows: ReadonlyArray<Record<string, unknown>>,
  keys: readonly string[],
  opt?: { padRatio?: number }
): [number, number] | null {
  const padRatio = opt?.padRatio ?? 0.06;
  let min = Infinity;
  let max = -Infinity;
  for (const row of rows) {
    for (const k of keys) {
      const v = row[k];
      if (typeof v === "number" && !Number.isNaN(v)) {
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  if (min === max) {
    const d = Math.abs(min) || 1e-9;
    return [min - d * 0.1, max + d * 0.1];
  }
  const span = max - min;
  const pad = Math.max(span * padRatio, 1e-9);
  return [min - pad, max + pad];
}
