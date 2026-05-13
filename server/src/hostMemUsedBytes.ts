/**
 * Pick a host "RAM in use" byte count from `systeminformation.mem()`.
 * We avoid preferring `active` on macOS: it counts only a subset of pages and can read
 * far below Activity Monitor / `used` / (total − free) while much memory is wired or compressed.
 */
export function pickHostMemUsedBytes(mem: {
  total?: number;
  free?: number;
  used?: number;
  active?: number;
}): number | null {
  const total = mem.total;
  const free = mem.free;
  if (
    typeof total === "number" &&
    Number.isFinite(total) &&
    total > 0 &&
    typeof free === "number" &&
    Number.isFinite(free) &&
    free >= 0
  ) {
    const u = Math.round(total - free);
    if (Number.isFinite(u) && u >= 0) return Math.min(u, Math.round(total));
  }
  if (typeof mem.used === "number" && Number.isFinite(mem.used) && mem.used >= 0) {
    return Math.round(mem.used);
  }
  if (typeof mem.active === "number" && Number.isFinite(mem.active) && mem.active >= 0) {
    return Math.round(mem.active);
  }
  return null;
}
