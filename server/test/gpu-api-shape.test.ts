import { describe, expect, it } from "vitest";
import { attachGpuFields, computeGpuTotals, parseGpusJson } from "../src/gpuApiShape.js";
import type { GpuMetric } from "../src/nvidiaSmiProbe.js";

const GB = 1024 ** 3;

const dual: GpuMetric[] = [
  {
    index: 0,
    name: "NVIDIA GeForce RTX 4070 SUPER",
    vendor: "NVIDIA",
    uuid: "GPU-0",
    source: "nvidia-smi",
    memoryUsedBytes: 4 * GB,
    memoryTotalBytes: 12 * GB,
    utilizationGpu: 40,
    temperatureC: 60,
    powerWatts: 120,
    powerLimitWatts: 220,
    clocksSmMhz: 2500,
    clocksMemMhz: 10500,
    fanPercent: 35,
  },
  {
    index: 1,
    name: "NVIDIA GeForce RTX 3070",
    vendor: "NVIDIA",
    uuid: "GPU-1",
    source: "nvidia-smi",
    memoryUsedBytes: 5 * GB,
    memoryTotalBytes: 8 * GB,
    utilizationGpu: 80,
    temperatureC: 70,
    powerWatts: 160,
    powerLimitWatts: 220,
    clocksSmMhz: 1900,
    clocksMemMhz: 7000,
    fanPercent: 55,
  },
];

describe("gpuApiShape", () => {
  it("parses stored gpus_json and sorts by index", () => {
    const parsed = parseGpusJson(JSON.stringify([dual[1], dual[0]]));
    expect(parsed.map((g) => g.index)).toEqual([0, 1]);
    expect(parsed[0]!.name).toBe("NVIDIA GeForce RTX 4070 SUPER");
    expect(parsed[1]!.memoryUsedBytes).toBe(5 * GB);
  });

  it("returns [] for legacy/invalid gpus_json", () => {
    expect(parseGpusJson(null)).toEqual([]);
    expect(parseGpusJson("not json")).toEqual([]);
    expect(parseGpusJson("{}")).toEqual([]);
  });

  it("computes Dual-GPU aggregate totals", () => {
    const t = computeGpuTotals(dual);
    expect(t.count).toBe(2);
    expect(t.totalVramUsedBytes).toBe(9 * GB);
    expect(t.totalVramTotalBytes).toBe(20 * GB);
    expect(t.totalPowerWatts).toBe(280);
    expect(t.powerLimitWatts).toBe(440);
    expect(t.avgGpuTempC).toBe(65);
    expect(t.avgUtilizationGpu).toBe(60);
    expect(t.avgFanPercent).toBe(45);
  });

  it("attaches gpus[] + camelCase totals and falls back to legacy flat columns", () => {
    const enriched = attachGpuFields({
      id: 1,
      ts: 123,
      gpus_json: JSON.stringify(dual),
      gpu_mem_used_bytes: 1,
      gpu_mem_total_bytes: 2,
      power_gpu_watts: 3,
      hw_gpu_temp_c: 4,
    });
    expect(enriched.gpus).toHaveLength(2);
    expect(enriched.totalVramUsedBytes).toBe(9 * GB);
    expect(enriched.totalVramTotalBytes).toBe(20 * GB);
    expect(enriched.totalPowerWatts).toBe(280);
    expect(enriched.avgGpuTempC).toBe(65);
    expect(enriched.gpu_totals.count).toBe(2);

    const legacy = attachGpuFields({
      id: 2,
      ts: 124,
      gpus_json: null,
      gpu_mem_used_bytes: 1024,
      gpu_mem_total_bytes: 2048,
      power_gpu_watts: 50,
      hw_gpu_temp_c: 55,
    });
    expect(legacy.gpus).toEqual([]);
    expect(legacy.totalVramUsedBytes).toBe(1024);
    expect(legacy.totalVramTotalBytes).toBe(2048);
    expect(legacy.totalPowerWatts).toBe(50);
    expect(legacy.avgGpuTempC).toBe(55);
  });
});
