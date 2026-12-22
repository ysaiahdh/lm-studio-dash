import { describe, expect, it } from "vitest";
import {
  parseNvidiaSmiCsv,
  parseNvidiaSmiNumber,
  sampleNvidiaSmiGpus,
} from "../src/nvidiaSmiProbe.js";

const MIB = 1024 * 1024;

const SINGLE_GPU_CSV = [
  "0, NVIDIA GeForce RTX 4070 SUPER, GPU-11111111-2222-3333-4444-555555555555, 3210, 12282, 45, 52.0, 118.50, 220.00, 2475, 10501, 38",
].join("\n");

const DUAL_GPU_CSV = [
  "0, NVIDIA GeForce RTX 4070 SUPER, GPU-aaaa, 10240, 12282, 97, 67.0, 198.40, 220.00, 2790, 10501, 64",
  "1, NVIDIA GeForce RTX 3070, GPU-bbbb, 4096, 8192, 12, 44.0, 35.20, 240.00, 1725, 7001, 0",
].join("\r\n");

describe("parseNvidiaSmiNumber", () => {
  it("parses numeric cells and strips accidental units", () => {
    expect(parseNvidiaSmiNumber(" 12282 ")).toBe(12282);
    expect(parseNvidiaSmiNumber("52.0")).toBe(52);
    expect(parseNvidiaSmiNumber("10501 MHz")).toBe(10501);
    expect(parseNvidiaSmiNumber("118.50 W")).toBe(118.5);
  });

  it("returns null for unavailable markers", () => {
    expect(parseNvidiaSmiNumber("[N/A]")).toBeNull();
    expect(parseNvidiaSmiNumber("[Not Supported]")).toBeNull();
    expect(parseNvidiaSmiNumber("")).toBeNull();
    expect(parseNvidiaSmiNumber(undefined)).toBeNull();
  });
});

describe("parseNvidiaSmiCsv", () => {
  it("parses a single GPU row", () => {
    const rows = parseNvidiaSmiCsv(SINGLE_GPU_CSV);
    expect(rows).toHaveLength(1);
    const g = rows[0]!;
    expect(g.index).toBe(0);
    expect(g.name).toBe("NVIDIA GeForce RTX 4070 SUPER");
    expect(g.uuid).toBe("GPU-11111111-2222-3333-4444-555555555555");
    expect(g.vendor).toBe("NVIDIA");
    expect(g.memoryUsedBytes).toBe(3210 * MIB);
    expect(g.memoryTotalBytes).toBe(12282 * MIB);
    expect(g.utilizationGpu).toBe(45);
    expect(g.temperatureC).toBe(52);
    expect(g.powerWatts).toBe(118.5);
    expect(g.powerLimitWatts).toBe(220);
    expect(g.clocksSmMhz).toBe(2475);
    expect(g.clocksMemMhz).toBe(10501);
    expect(g.fanPercent).toBe(38);
  });

  it("parses dual-GPU output into ordered per-GPU rows", () => {
    const rows = parseNvidiaSmiCsv(DUAL_GPU_CSV);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      index: 0,
      name: "NVIDIA GeForce RTX 4070 SUPER",
      memoryTotalBytes: 12282 * MIB,
      utilizationGpu: 97,
      powerWatts: 198.4,
      powerLimitWatts: 220,
      fanPercent: 64,
    });
    expect(rows[1]).toMatchObject({
      index: 1,
      name: "NVIDIA GeForce RTX 3070",
      memoryUsedBytes: 4096 * MIB,
      memoryTotalBytes: 8192 * MIB,
      utilizationGpu: 12,
      temperatureC: 44,
      powerWatts: 35.2,
      clocksSmMhz: 1725,
      fanPercent: 0,
    });
  });

  it("handles [N/A] / [Not Supported] fields as null", () => {
    const rows = parseNvidiaSmiCsv(
      "0, NVIDIA GeForce RTX 3070, GPU-cccc, 512, 8192, [N/A], 41, [Not Supported], 240.00, [N/A], 7001, [N/A]",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      index: 0,
      utilizationGpu: null,
      temperatureC: 41,
      powerWatts: null,
      powerLimitWatts: 240,
      clocksSmMhz: null,
      clocksMemMhz: 7001,
      fanPercent: null,
    });
  });

  it("handles quoted GPU names containing commas and skips blank/header lines", () => {
    const rows = parseNvidiaSmiCsv(
      [
        "index, name, uuid, memory.used, memory.total, utilization.gpu, temperature.gpu, power.draw, power.limit, clocks.sm, clocks.mem, fan.speed",
        "",
        '0, "NVIDIA A100, PCIe", GPU-dddd, 1024, 40960, 5, 33, 70.0, 250.0, 1410, 1215, 30',
      ].join("\n"),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.name).toBe("NVIDIA A100, PCIe");
    expect(rows[0]!.memoryTotalBytes).toBe(40960 * MIB);
  });

  it("clamps used memory to total when the driver over-reports", () => {
    const rows = parseNvidiaSmiCsv(
      "0, GPU, GPU-eeee, 9000, 8192, 10, 40, 50, 100, 1000, 1000, 20",
    );
    expect(rows[0]!.memoryUsedBytes).toBe(8192 * MIB);
  });

  it("returns [] for empty output", () => {
    expect(parseNvidiaSmiCsv("")).toEqual([]);
    expect(parseNvidiaSmiCsv("\n\n")).toEqual([]);
  });
});

describe("sampleNvidiaSmiGpus fallback", () => {
  it("returns [] when nvidia-smi is absent / binary path does not exist", async () => {
    const bogus = "C:\\definitely-missing\\nvidia-smi-does-not-exist.exe";
    await expect(sampleNvidiaSmiGpus({ binary: bogus, timeoutMs: 500 })).resolves.toEqual([]);
  });

  it("returns [] when a non-existent command name is requested", async () => {
    const rows = await sampleNvidiaSmiGpus({
      binary: "__nvidia_smi_missing_binary__",
      timeoutMs: 500,
    });
    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toEqual([]);
  });
});
