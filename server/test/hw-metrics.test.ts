import { describe, it, expect, afterEach, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import { extractHardwareFromPowermetricsPlist } from "../src/appleSiliconMetrics.js";

describe("extractHardwareFromPowermetricsPlist", () => {
  const minimalXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>elapsed_ns</key>
  <integer>200000000</integer>
  <key>processor</key>
  <dict>
    <key>combined_power</key>
    <real>5000</real>
    <key>cpu_energy</key>
    <integer>100</integer>
    <key>gpu_energy</key>
    <integer>40</integer>
    <key>ane_energy</key>
    <integer>0</integer>
    <key>clusters</key>
    <array/>
  </dict>
  <key>gpu</key>
  <dict>
    <key>idle_ratio</key>
    <real>0.75</real>
    <key>freq_hz</key>
    <real>400000000</real>
    <key>dvfm_states</key>
    <array/>
  </dict>
  <key>thermal_pressure</key>
  <string>Nominal</string>
</dict>
</plist>`;

  it("maps combined_power mW to system W and energies to avg W", () => {
    const r = extractHardwareFromPowermetricsPlist(minimalXml);
    expect(r.power_system_watts).toBeCloseTo(5, 5);
    // 100 mJ / 0.2 s / 1000 = 0.5 W
    expect(r.power_cpu_watts).toBeCloseTo(0.5, 5);
    expect(r.power_gpu_watts).toBeCloseTo(0.2, 5);
  });

  it("maps gpu idle_ratio to utilization percent", () => {
    const r = extractHardwareFromPowermetricsPlist(minimalXml);
    expect(r.gpu_util).toBeCloseTo(25, 5);
  });
});

describe("readOptionalHwMetricsFile", () => {
  const prev = process.env.LM_DASH_HW_METRICS_FILE;

  afterEach(() => {
    if (prev === undefined) delete process.env.LM_DASH_HW_METRICS_FILE;
    else process.env.LM_DASH_HW_METRICS_FILE = prev;
  });

  it("reads gpu and power overrides from JSON path", async () => {
    const f = path.join(tmpdir(), `lm-dash-hw-${Date.now()}.json`);
    fs.writeFileSync(
      f,
      JSON.stringify({
        power_cpu_watts: 42,
        gpu_util: 77,
        gpu_fan_speed: 2100,
        gpu_fan_unit: "rpm",
      })
    );
    process.env.LM_DASH_HW_METRICS_FILE = f;
    vi.resetModules();
    const { readOptionalHwMetricsFile } = await import("../src/hwMetrics.js");
    const j = readOptionalHwMetricsFile();
    expect(j.power_cpu_watts).toBe(42);
    expect(j.gpu_util).toBe(77);
    expect(j.gpu_fan_speed).toBe(2100);
    expect(j.gpu_fan_unit).toBe("rpm");
    delete process.env.LM_DASH_HW_METRICS_FILE;
    vi.resetModules();
  });
});
