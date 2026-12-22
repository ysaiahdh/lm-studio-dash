import { coerceNumber } from "./format";

/** Per-GPU telemetry from the sampler (`metric_samples.gpus_json` / `latest.gpus`). */
export type GpuMetric = {
  index: number;
  name: string;
  vendor?: string;
  uuid?: string | null;
  source?: "nvidia-smi" | "systeminformation" | string;
  memoryUsedBytes: number | null;
  memoryTotalBytes: number | null;
  utilizationGpu: number | null;
  temperatureC: number | null;
  powerWatts: number | null;
  powerLimitWatts: number | null;
  clocksSmMhz: number | null;
  clocksMemMhz: number | null;
  fanPercent: number | null;
};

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

/** Distinct accent per GPU slot: GPU 0 teal, GPU 1 violet, GPU 2 pink, GPU 3 amber. */
export const GPU_COLORS = ["#2dd4bf", "#a78bfa", "#f472b6", "#fbbf24", "#60a5fa"] as const;

export function gpuAccent(index: number): string {
  const i = Number.isFinite(index) ? Math.max(0, Math.floor(index)) : 0;
  return GPU_COLORS[i % GPU_COLORS.length]!;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function coerceGpu(raw: unknown, fallbackIndex: number): GpuMetric | null {
  const o = asRecord(raw);
  if (!o) return null;
  const idx = coerceNumber(o.index);
  const memUsed = coerceNumber(o.memoryUsedBytes ?? o.memory_used_bytes);
  const memTotal = coerceNumber(o.memoryTotalBytes ?? o.memory_total_bytes);
  return {
    index: idx != null ? Math.round(idx) : fallbackIndex,
    name: typeof o.name === "string" && o.name.trim() ? o.name.trim() : `GPU ${fallbackIndex}`,
    vendor: typeof o.vendor === "string" ? o.vendor : undefined,
    uuid: typeof o.uuid === "string" ? o.uuid : null,
    source: typeof o.source === "string" ? o.source : undefined,
    memoryUsedBytes: memUsed,
    memoryTotalBytes: memTotal,
    utilizationGpu: coerceNumber(o.utilizationGpu ?? o.utilization_gpu),
    temperatureC: coerceNumber(o.temperatureC ?? o.temperature_c),
    powerWatts: coerceNumber(o.powerWatts ?? o.power_watts),
    powerLimitWatts: coerceNumber(o.powerLimitWatts ?? o.power_limit_watts),
    clocksSmMhz: coerceNumber(o.clocksSmMhz ?? o.clocks_sm_mhz),
    clocksMemMhz: coerceNumber(o.clocksMemMhz ?? o.clocks_mem_mhz),
    fanPercent: coerceNumber(o.fanPercent ?? o.fan_percent),
  };
}

export function parseGpus(raw: unknown): GpuMetric[] {
  let value = raw;
  if (typeof value === "string") {
    if (!value.trim()) return [];
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value
    .map((x, i) => coerceGpu(x, i))
    .filter((x): x is GpuMetric => x != null)
    .sort((a, b) => a.index - b.index);
}

/** Read GPUs from a latest/sample row, falling back to `gpu_controllers_json` or flat columns. */
export function parseGpusFromLatest(latest: Record<string, unknown> | null | undefined): GpuMetric[] {
  if (!latest) return [];
  const direct = parseGpus(latest.gpus);
  if (direct.length > 0) return direct;
  const controllers = parseGpus(latest.gpu_controllers_json);
  if (controllers.length > 0) return controllers;
  const flatUsed = coerceNumber(latest.gpu_mem_used_bytes);
  const flatTotal = coerceNumber(latest.gpu_mem_total_bytes);
  const flatUtil = coerceNumber(latest.gpu_util);
  const flatTemp = coerceNumber(latest.hw_gpu_temp_c);
  const flatPower = coerceNumber(latest.power_gpu_watts);
  const hasAny = flatUsed != null || flatTotal != null || flatUtil != null || flatTemp != null || flatPower != null;
  if (!hasAny) return [];
  return [
    {
      index: 0,
      name: "GPU 0",
      source: "systeminformation",
      memoryUsedBytes: flatUsed,
      memoryTotalBytes: flatTotal,
      utilizationGpu: flatUtil,
      temperatureC: flatTemp,
      powerWatts: flatPower,
      powerLimitWatts: null,
      clocksSmMhz: null,
      clocksMemMhz: null,
      fanPercent: null,
    },
  ];
}

export function computeGpuTotals(
  gpus: GpuMetric[],
  latest?: Record<string, unknown> | null,
): GpuTotals {
  const sum = (pick: (g: GpuMetric) => number | null): number | null => {
    let any = false;
    let total = 0;
    for (const g of gpus) {
      const v = pick(g);
      if (v != null && Number.isFinite(v)) {
        any = true;
        total += v;
      }
    }
    return any ? total : null;
  };
  const avg = (pick: (g: GpuMetric) => number | null): number | null => {
    const vals = gpus.map(pick).filter((v): v is number => v != null && Number.isFinite(v));
    return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  };
  const latestNum = (k: string) => (latest ? coerceNumber(latest[k]) : null);
  return {
    count: gpus.length,
    totalVramUsedBytes: sum((g) => g.memoryUsedBytes) ?? latestNum("total_gpu_vram_used_bytes") ?? latestNum("gpu_mem_used_bytes"),
    totalVramTotalBytes: sum((g) => g.memoryTotalBytes) ?? latestNum("total_gpu_vram_total_bytes") ?? latestNum("gpu_mem_total_bytes"),
    totalPowerWatts: sum((g) => g.powerWatts) ?? latestNum("total_gpu_power_watts") ?? latestNum("power_gpu_watts"),
    powerLimitWatts: sum((g) => g.powerLimitWatts),
    avgGpuTempC: avg((g) => g.temperatureC) ?? latestNum("avg_gpu_temp_c") ?? latestNum("hw_gpu_temp_c"),
    avgUtilizationGpu: avg((g) => g.utilizationGpu) ?? latestNum("gpu_util"),
    avgFanPercent: avg((g) => g.fanPercent),
  };
}

export function formatGiB(bytes: number | null | undefined, digits = 1): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "—";
  return `${(bytes / 1024 ** 3).toFixed(digits)} GiB`;
}

export function formatGpuPower(watts: number | null | undefined, limit?: number | null): string {
  if (watts == null || !Number.isFinite(watts)) return "—";
  const base = `${watts.toFixed(0)} W`;
  if (limit != null && Number.isFinite(limit) && limit > 0) return `${base} / ${limit.toFixed(0)} W`;
  return base;
}

export function formatPct(v: number | null | undefined, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(digits)}%`;
}

export function formatTemp(v: number | null | undefined): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return `${v.toFixed(0)}°C`;
}

export function fractionOf(used: number | null | undefined, total: number | null | undefined): number {
  if (used == null || total == null || !Number.isFinite(used) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.min(1, Math.max(0, used / total));
}

/** Stable color per active model key so Overview, Models, Activity and StatusBar agree. */
export const MODEL_COLORS = [
  "#2dd4bf",
  "#38bdf8",
  "#a78bfa",
  "#f472b6",
  "#fbbf24",
  "#4ade80",
  "#fb923c",
  "#60a5fa",
  "#e879f9",
  "#facc15",
] as const;

export function modelAccent(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i += 1) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return MODEL_COLORS[h % MODEL_COLORS.length]!;
}
