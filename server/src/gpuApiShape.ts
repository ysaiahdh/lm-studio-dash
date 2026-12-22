import type { GpuMetric } from "./nvidiaSmiProbe.js";

function finiteOrNull(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

export type GpuTotals = {
  count: number;
  totalVramUsedBytes: number | null;
  totalVramTotalBytes: number | null;
  totalPowerWatts: number | null;
  powerLimitWatts: number | null;
  avgGpuTempC: number | null;
  avgUtilizationGpu: number | null;
  avgFanPercent: number | null;
};

/** Parse stored `gpus_json`, tolerating bad/legacy rows. */
export function parseGpusJson(raw: unknown): GpuMetric[] {
  if (typeof raw !== "string" || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is Record<string, unknown> => x != null && typeof x === "object")
      .map((g, i): GpuMetric => ({
        index: finiteOrNull(g.index) ?? i,
        name: typeof g.name === "string" && g.name.trim() ? g.name : `GPU ${i}`,
        vendor: typeof g.vendor === "string" && g.vendor.trim() ? g.vendor : "GPU",
        uuid: typeof g.uuid === "string" && g.uuid ? g.uuid : null,
        source:
          g.source === "nvidia-smi" || g.source === "systeminformation"
            ? g.source
            : "systeminformation",
        memoryUsedBytes: finiteOrNull(g.memoryUsedBytes),
        memoryTotalBytes: finiteOrNull(g.memoryTotalBytes),
        utilizationGpu: finiteOrNull(g.utilizationGpu),
        temperatureC: finiteOrNull(g.temperatureC),
        powerWatts: finiteOrNull(g.powerWatts),
        powerLimitWatts: finiteOrNull(g.powerLimitWatts),
        clocksSmMhz: finiteOrNull(g.clocksSmMhz),
        clocksMemMhz: finiteOrNull(g.clocksMemMhz),
        fanPercent: finiteOrNull(g.fanPercent),
      }))
      .sort((a, b) => a.index - b.index);
  } catch {
    return [];
  }
}

/** Compute aggregate GPU totals from a `GpuMetric[]` array. */
export function computeGpuTotals(gpus: GpuMetric[]): GpuTotals {
  const sum = (vals: (number | null)[]) => {
    const xs = vals.filter((x): x is number => x != null && Number.isFinite(x));
    return xs.length ? xs.reduce((a, b) => a + b, 0) : null;
  };
  const avg = (vals: (number | null)[]) => {
    const xs = vals.filter((x): x is number => x != null && Number.isFinite(x));
    return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  };
  return {
    count: gpus.length,
    totalVramUsedBytes: sum(gpus.map((g) => g.memoryUsedBytes)),
    totalVramTotalBytes: sum(gpus.map((g) => g.memoryTotalBytes)),
    totalPowerWatts: sum(gpus.map((g) => g.powerWatts)),
    powerLimitWatts: sum(gpus.map((g) => g.powerLimitWatts)),
    avgGpuTempC: avg(gpus.map((g) => g.temperatureC)),
    avgUtilizationGpu: avg(gpus.map((g) => g.utilizationGpu)),
    avgFanPercent: avg(gpus.map((g) => g.fanPercent)),
  };
}

/**
 * Enrich a metric_samples row for API responses: adds `gpus[]` plus
 * camelCase aggregate totals (AGENTS.md dual-GPU contract).
 */
export function attachGpuFields<T extends Record<string, unknown>>(row: T): T & {
  gpus: GpuMetric[];
  totalVramUsedBytes: number | null;
  totalVramTotalBytes: number | null;
  totalPowerWatts: number | null;
  avgGpuTempC: number | null;
  gpu_totals: GpuTotals;
} {
  const gpus = parseGpusJson(row.gpus_json ?? row.gpu_controllers_json);
  const fromCols = computeGpuTotals(gpus);
  const num = (v: unknown) => finiteOrNull(v);

  const totalVramUsedBytes =
    fromCols.totalVramUsedBytes ?? num(row.total_gpu_vram_used_bytes) ?? num(row.gpu_mem_used_bytes);
  const totalVramTotalBytes =
    fromCols.totalVramTotalBytes ??
    num(row.total_gpu_vram_total_bytes) ??
    num(row.gpu_mem_total_bytes);
  const totalPowerWatts =
    fromCols.totalPowerWatts ?? num(row.total_gpu_power_watts) ?? num(row.power_gpu_watts);
  const avgGpuTempC = fromCols.avgGpuTempC ?? num(row.avg_gpu_temp_c) ?? num(row.hw_gpu_temp_c);

  const gpu_totals: GpuTotals = {
    ...fromCols,
    totalVramUsedBytes,
    totalVramTotalBytes,
    totalPowerWatts,
    avgGpuTempC,
  };

  return {
    ...row,
    gpus,
    totalVramUsedBytes,
    totalVramTotalBytes,
    totalPowerWatts,
    avgGpuTempC,
    gpu_totals,
  };
}
