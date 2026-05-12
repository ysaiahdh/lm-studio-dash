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
