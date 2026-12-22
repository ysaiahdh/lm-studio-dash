import { describe, expect, it } from "vitest";
import {
  computeGpuTotals,
  modelAccent,
  parseGpus,
  parseGpusFromLatest,
  gpuAccent,
} from "./gpu";

const GB = 1024 ** 3;

describe("client gpu helpers", () => {
  it("parses gpus_json strings and sorts by index", () => {
    const gpus = parseGpus(
      JSON.stringify([
        { index: 1, name: "RTX 3070", memoryUsedBytes: 2 * GB, memoryTotalBytes: 8 * GB },
        { index: 0, name: "RTX 4070 SUPER", memoryUsedBytes: 3 * GB, memoryTotalBytes: 12 * GB },
      ]),
    );
    expect(gpus.map((g) => g.index)).toEqual([0, 1]);
    expect(gpus[0]!.name).toBe("RTX 4070 SUPER");
  });

  it("falls back to flat legacy columns when gpus[] is absent", () => {
    const gpus = parseGpusFromLatest({
      gpu_mem_used_bytes: 2 * GB,
      gpu_mem_total_bytes: 8 * GB,
      gpu_util: 42,
    });
    expect(gpus).toHaveLength(1);
    expect(gpus[0]!.utilizationGpu).toBe(42);
    expect(computeGpuTotals(gpus).totalVramUsedBytes).toBe(2 * GB);
  });

  it("gives GPU 0, GPU 1 and models stable distinct colors", () => {
    expect(gpuAccent(0)).not.toBe(gpuAccent(1));
    expect(modelAccent("qwen3:8b")).toBe(modelAccent("qwen3:8b"));
    expect(modelAccent("qwen3:8b")).not.toBe(modelAccent("gemma3:4b"));
  });
});
