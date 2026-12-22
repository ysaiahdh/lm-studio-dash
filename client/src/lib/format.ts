/** Coerce JSON / unknown API values to finite numbers. */
export function coerceNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  return null;
}

export function formatChartAxisTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatBytesGiB(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${(n / 1024 ** 3).toFixed(2)} GiB`;
}

/** Compact binary size for UI badges (KiB / MiB / …). */
export function formatBytesShort(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(n) || n < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let v = n;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  if (i === 0) return `${Math.round(v)} ${units[i]}`;
  const decimals = v < 10 ? 2 : v < 100 ? 1 : 0;
  return `${v.toFixed(decimals)} ${units[i]}`;
}

/** Format bytes per second (network throughput). */
export function formatBps(bps: number | null | undefined): string {
  if (bps == null || Number.isNaN(bps)) return "—";
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(2)} MB/s`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(1)} KB/s`;
  return `${bps.toFixed(0)} B/s`;
}

export function formatSampleAgeMs(lastSampleTs: number | null | undefined, now = Date.now()): string {
  if (lastSampleTs == null) return "—";
  const s = Math.max(0, Math.round((now - lastSampleTs) / 1000));
  return `${s}s ago`;
}

export function formatTps(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  return v >= 100 ? v.toFixed(0) : v.toFixed(1);
}

export function formatMs(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v >= 1000) return `${(v / 1000).toFixed(2)} s`;
  return `${Math.round(v)} ms`;
}

/** Short relative age for activity rows (e.g. "42s ago", "3m ago"). */
export function formatRelativeShort(ts: number, now = Date.now()): string {
  const sec = Math.max(0, Math.floor((now - ts) / 1000));
  if (sec < 60) return `${sec}s ago`;
  const m = Math.floor(sec / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.floor(h / 24);
  return `${d}d ago`;
}
