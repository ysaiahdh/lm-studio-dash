import { describe, it, expect } from "vitest";
import { deriveShellMetrics } from "./DashboardStripContext";

describe("deriveShellMetrics VRAM strip fields", () => {
  it("formats gpu_mem_* as GiB strings", () => {
    const latest = {
      ts: 1,
      gpu_mem_used_bytes: 2 * 1024 ** 3,
      gpu_mem_total_bytes: 48 * 1024 ** 3,
    };
    const m = deriveShellMetrics(latest, null, null);
    expect(m.vramUsedGiB).toBe("2.0");
    expect(m.vramTotalGiB).toBe("48.0");
  });

  it("returns null VRAM strings when metrics absent", () => {
    const m = deriveShellMetrics({ ts: 1 }, null, null);
    expect(m.vramUsedGiB).toBeNull();
    expect(m.vramTotalGiB).toBeNull();
  });
});
