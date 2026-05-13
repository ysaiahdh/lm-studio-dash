import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { parse as parsePlist } from "plist";
import {
  mergeAgxGpuMemoryFromIoregPlist,
  readGpuVramBytesFromController,
  resetAgxGpuMemoryProbeCacheForTests,
} from "../src/gpuMemoryProbe.js";

describe("readGpuVramBytesFromController", () => {
  it("maps NVIDIA-style MiB fields to bytes", () => {
    const mib = 1024 * 1024;
    const r = readGpuVramBytesFromController({
      memoryUsed: 2048,
      memoryTotal: 8192,
      memoryFree: 6144,
    });
    expect(r.totalBytes).toBe(8192 * mib);
    expect(r.usedBytes).toBe(2048 * mib);
  });

  it("coerces string numerics from drivers", () => {
    const mib = 1024 * 1024;
    const r = readGpuVramBytesFromController({
      memoryUsed: "1024",
      memoryTotal: "8192",
      memoryFree: "7172",
    });
    expect(r.totalBytes).toBe(8192 * mib);
    expect(r.usedBytes).toBe(1024 * mib);
  });

  it("uses vram MB when memoryTotal is absent", () => {
    const mib = 1024 * 1024;
    const r = readGpuVramBytesFromController({ vram: 4096 });
    expect(r.totalBytes).toBe(4096 * mib);
    expect(r.usedBytes).toBeNull();
  });

  it("clamps used to total when driver over-reports", () => {
    const mib = 1024 * 1024;
    const r = readGpuVramBytesFromController({
      memoryUsed: 9000,
      memoryTotal: 8192,
    });
    expect(r.totalBytes).toBe(8192 * mib);
    expect(r.usedBytes).toBe(8192 * mib);
  });
});

describe("mergeAgxGpuMemoryFromIoregPlist", () => {
  it("sums PerformanceStatistics across nested services", () => {
    const plist = [
      {
        IOClass: "Root",
        IORegistryEntryChildren: [
          {
            IOClass: "AGXAcceleratorG16X",
            PerformanceStatistics: {
              "Alloc system memory": 10_000_000_000,
              "In use system memory": 7_500_000_000,
              "In use system memory (driver)": 0,
            },
          },
        ],
      },
    ];
    const r = mergeAgxGpuMemoryFromIoregPlist(plist);
    expect(r.totalBytes).toBe(10_000_000_000);
    expect(r.usedBytes).toBe(7_500_000_000);
  });

  it("prefers In use system memory (driver) when non-zero", () => {
    const r = mergeAgxGpuMemoryFromIoregPlist([
      {
        PerformanceStatistics: {
          "Alloc system memory": 8_000_000_000,
          "In use system memory": 1_000_000_000,
          "In use system memory (driver)": 2_000_000_000,
        },
      },
    ]);
    expect(r.usedBytes).toBe(2_000_000_000);
  });

  it("returns nulls when no counters", () => {
    expect(mergeAgxGpuMemoryFromIoregPlist([{ foo: 1 }])).toEqual({
      usedBytes: null,
      totalBytes: null,
    });
  });
});

describe("resetAgxGpuMemoryProbeCacheForTests", () => {
  it("is safe to call", () => {
    resetAgxGpuMemoryProbeCacheForTests();
    expect(true).toBe(true);
  });
});

describe("darwin ioreg integration (AGX hosts only)", () => {
  it("parses live IOAccelerator plist when PerformanceStatistics is present", () => {
    if (process.platform !== "darwin") return;
    resetAgxGpuMemoryProbeCacheForTests();
    let xml: string;
    try {
      xml = execFileSync("/usr/sbin/ioreg", ["-c", "IOAccelerator", "-r", "-d", "2", "-a"], {
        maxBuffer: 32 * 1024 * 1024,
        encoding: "utf8",
      });
    } catch {
      return;
    }
    const parsed = parsePlist(xml) as unknown;
    const m = mergeAgxGpuMemoryFromIoregPlist(parsed);
    if (m.totalBytes == null) return;
    expect(m.totalBytes).toBeGreaterThan(1024 * 1024);
    expect(m.usedBytes).not.toBeNull();
    if (m.usedBytes != null && m.totalBytes != null) {
      expect(m.usedBytes).toBeLessThanOrEqual(m.totalBytes);
    }
  });
});
