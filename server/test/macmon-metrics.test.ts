import { describe, it, expect } from "vitest";
import { mergeMacmonHardware, parseMacmonJson } from "../src/macmonMetrics.js";

describe("parseMacmonJson", () => {
  it("maps macmon pipe JSON (readme shape)", () => {
    const raw = `{"timestamp":"2025-02-24T20:38:15.427569+00:00","temp":{"cpu_temp_avg":43.7,"gpu_temp_avg":36.9},"memory":{"ram_total":1,"ram_usage":1,"swap_total":1,"swap_usage":1},"ecpu_usage":[1181,0.08],"pcpu_usage":[1974,0.015],"cpu_usage_pct":0.036,"gpu_usage":[461,0.0215],"cpu_power":0.2,"gpu_power":0.017,"ane_power":0,"all_power":0.22,"sys_power":5.87,"ram_power":0.1,"gpu_ram_power":0}`;
    const r = parseMacmonJson(raw);
    expect(r.gpu_util).toBeCloseTo(2.15, 2);
    expect(r.power_platform_watts).toBeCloseTo(5.87, 2);
    expect(r.power_cpu_watts).toBeCloseTo(0.2, 2);
    expect(r.power_gpu_watts).toBeCloseTo(0.017, 3);
    expect(r.hw_cpu_temp_c).toBeCloseTo(43.7, 1);
    expect(r.hw_gpu_temp_c).toBeCloseTo(36.9, 1);
  });

  it("uses all_power when sys_power is zero", () => {
    const raw = `{"sys_power":0,"all_power":4.2,"cpu_power":1,"gpu_power":0.5,"ane_power":0.1,"gpu_usage":[400,0.1]}`;
    const r = parseMacmonJson(raw);
    expect(r.power_platform_watts).toBeCloseTo(4.2, 2);
  });

  it("mergeMacmonHardware averages numeric fields", () => {
    const a = parseMacmonJson(`{"gpu_usage":[400,0.1],"cpu_power":1,"gpu_power":1,"sys_power":5}`);
    const b = parseMacmonJson(`{"gpu_usage":[400,0.3],"cpu_power":3,"gpu_power":3,"sys_power":7}`);
    const m = mergeMacmonHardware([a, b]);
    expect(m.gpu_util).toBeCloseTo(20, 5);
    expect(m.power_cpu_watts).toBeCloseTo(2, 5);
    expect(m.power_gpu_watts).toBeCloseTo(2, 5);
    expect(m.power_platform_watts).toBeCloseTo(6, 5);
  });
});
