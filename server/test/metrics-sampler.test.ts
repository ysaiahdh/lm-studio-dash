import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import si from "systeminformation";
import { closeDb, getDb } from "../src/db/index.js";

const { lmsPsJsonMock, lmsLsJsonMock, sampleAppleSiliconPowermetricsMock, sampleMacmonMetricsMock, samplePowermetricsFanMock, sampleIsmcFanMock } =
  vi.hoisted(() => ({
    lmsPsJsonMock: vi.fn(),
    lmsLsJsonMock: vi.fn(),
    sampleAppleSiliconPowermetricsMock: vi.fn().mockResolvedValue({
      power_platform_watts: null,
      power_cpu_watts: null,
      power_gpu_watts: null,
      gpu_util: null,
    }),
    sampleMacmonMetricsMock: vi.fn().mockResolvedValue({
      gpu_util: null,
      power_platform_watts: null,
      power_cpu_watts: null,
      power_gpu_watts: null,
      hw_cpu_temp_c: null,
      hw_gpu_temp_c: null,
    }),
    samplePowermetricsFanMock: vi.fn().mockResolvedValue(null),
    sampleIsmcFanMock: vi.fn().mockResolvedValue(null),
  }));

vi.mock("../src/macmonMetrics.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/macmonMetrics.js")>();
  return {
    ...actual,
    sampleMacmonMetrics: sampleMacmonMetricsMock,
  };
});

vi.mock("../src/appleSiliconMetrics.js", () => ({
  sampleAppleSiliconPowermetrics: sampleAppleSiliconPowermetricsMock,
  isAppleSiliconHost: () => false,
}));

vi.mock("../src/lmsRunner.js", () => ({
  lmsPsJson: (...args: unknown[]) => lmsPsJsonMock(...args),
  lmsLsJson: (...args: unknown[]) => lmsLsJsonMock(...args),
}));

vi.mock("../src/darwinBatteryPower.js", () => ({
  sampleDarwinBatteryFlowFromIoreg: vi.fn().mockResolvedValue({
    batt_power_in_w: null,
    batt_power_out_w: null,
  }),
}));

vi.mock("../src/powermetricsFan.js", () => ({
  sampleDarwinPowermetricsFanRpmMax: samplePowermetricsFanMock,
}));

vi.mock("../src/ismcFan.js", () => ({
  sampleDarwinIsmcFanRpmMax: sampleIsmcFanMock,
}));

vi.mock("../src/nvidiaSmiProbe.js", () => ({
  sampleNvidiaSmiGpus: vi.fn().mockResolvedValue([]),
}));

describe("collectSample LM polling + truncation", () => {
  beforeEach(() => {
    sampleAppleSiliconPowermetricsMock.mockReset();
    sampleAppleSiliconPowermetricsMock.mockResolvedValue({
      power_platform_watts: null,
      power_cpu_watts: null,
      power_gpu_watts: null,
      gpu_util: null,
    });
    sampleMacmonMetricsMock.mockReset();
    sampleMacmonMetricsMock.mockResolvedValue({
      gpu_util: null,
      power_platform_watts: null,
      power_cpu_watts: null,
      power_gpu_watts: null,
      hw_cpu_temp_c: null,
      hw_gpu_temp_c: null,
    });
    samplePowermetricsFanMock.mockReset();
    samplePowermetricsFanMock.mockResolvedValue(null);
    sampleIsmcFanMock.mockReset();
    sampleIsmcFanMock.mockResolvedValue(null);
    lmsPsJsonMock.mockReset();
    lmsLsJsonMock.mockReset();
    lmsLsJsonMock.mockResolvedValue([]);
    lmsPsJsonMock.mockImplementation(async (opts?: { bypassCache?: boolean }) => {
      void opts;
      return { instances: [{ modelKey: "test-model" }] };
    });
    vi.spyOn(si, "currentLoad").mockResolvedValue({
      currentLoad: 3,
      cpus: [{ load: 3 }],
    } as never);
    vi.spyOn(si, "mem").mockResolvedValue({
      total: 8e9,
      used: 4e9,
      active: 4e9,
    } as never);
    vi.spyOn(si, "fsSize").mockResolvedValue([{ mount: "/", available: 1e9 }] as never);
    vi.spyOn(si, "networkStats").mockResolvedValue([] as never);
    vi.spyOn(si, "graphics").mockResolvedValue({ controllers: [] } as never);
    vi.spyOn(si, "cpu").mockResolvedValue({} as never);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '{"data":[]}',
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDb();
    const dbPath = process.env.DB_PATH!;
    for (const ext of ["", "-wal", "-shm"]) {
      try {
        fs.unlinkSync(dbPath + ext);
      } catch {
        /* */
      }
    }
  });

  it("reuses LM payloads between polls when LM_POLL_INTERVAL_MS > SAMPLE_INTERVAL_MS", async () => {
    process.env.SAMPLE_INTERVAL_MS = "500";
    process.env.LM_POLL_INTERVAL_MS = "60000";
    process.env.METRICS_JSON_MAX_CHARS = "4096";
    process.env.LM_DASH_POWERMETRICS = "off";
    vi.resetModules();
    const { collectSample } = await import("../src/metricsSampler.js");
    getDb();

    await collectSample();
    await collectSample();
    expect(lmsPsJsonMock).toHaveBeenCalledTimes(1);
    expect(lmsLsJsonMock).toHaveBeenCalledTimes(1);
    const onlyBypass = lmsPsJsonMock.mock.calls.every(
      (c) => (c[0] as { bypassCache?: boolean } | undefined)?.bypassCache === true
    );
    expect(onlyBypass).toBe(true);

    const rows = getDb()
      .prepare(`SELECT COUNT(*) AS n FROM metric_samples`)
      .get() as { n: number };
    expect(rows.n).toBe(2);
  });

  it("calls GET /api/v0/models at most once per catalog floor while lms ps can repeat", async () => {
    process.env.SAMPLE_INTERVAL_MS = "500";
    process.env.LM_POLL_INTERVAL_MS = "500";
    process.env.METRICS_JSON_MAX_CHARS = "4096";
    process.env.LM_DASH_POWERMETRICS = "off";
    vi.resetModules();
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => '{"data":[]}',
    });
    global.fetch = fetchMock;
    const { collectSample } = await import("../src/metricsSampler.js");
    getDb();

    await collectSample();
    await new Promise<void>((r) => setTimeout(r, 900));
    await collectSample();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(lmsPsJsonMock).toHaveBeenCalledTimes(2);
    expect(lmsLsJsonMock).toHaveBeenCalledTimes(2);
  });

  it("stores gpu_mem_* from graphics controller when NVIDIA-style memory fields exist", async () => {
    process.env.SAMPLE_INTERVAL_MS = "500";
    process.env.LM_POLL_INTERVAL_MS = "500";
    process.env.METRICS_JSON_MAX_CHARS = "4096";
    process.env.LM_DASH_POWERMETRICS = "off";
    vi.resetModules();
    vi.spyOn(si, "graphics").mockResolvedValue({
      controllers: [
        {
          vendor: "NVIDIA",
          model: "Test GPU",
          memoryTotal: 8192,
          memoryUsed: 2048,
          memoryFree: 6144,
          utilizationGpu: 12,
        },
      ],
    } as never);
    const { collectSample } = await import("../src/metricsSampler.js");
    getDb();

    await collectSample();
    const row = getDb()
      .prepare(
        `SELECT gpu_mem_used_bytes, gpu_mem_total_bytes FROM metric_samples ORDER BY ts DESC LIMIT 1`,
      )
      .get() as { gpu_mem_used_bytes: number | null; gpu_mem_total_bytes: number | null };
    const mib = 1024 * 1024;
    expect(row.gpu_mem_total_bytes).toBe(8192 * mib);
    expect(row.gpu_mem_used_bytes).toBe(2048 * mib);
  });

  it("truncates long models_json when over METRICS_JSON_MAX_CHARS", async () => {
    process.env.SAMPLE_INTERVAL_MS = "500";
    process.env.LM_POLL_INTERVAL_MS = "500";
    process.env.METRICS_JSON_MAX_CHARS = "2048";
    process.env.LM_DASH_POWERMETRICS = "off";
    vi.resetModules();
    const longBody = "x".repeat(4000);
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      text: async () => longBody,
    });
    const { collectSample } = await import("../src/metricsSampler.js");
    getDb();

    await collectSample();
    const row = getDb()
      .prepare(`SELECT models_json FROM metric_samples ORDER BY ts DESC LIMIT 1`)
      .get() as { models_json: string };
    expect(row.models_json.length).toBeLessThanOrEqual(2100);
    expect(row.models_json).toContain("truncated");
  });
});
