import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";

/** Merged from optional JSON file (external script writing power / fan / util). */
export type FileHwMetrics = {
  power_system_watts?: number | null;
  power_cpu_watts?: number | null;
  power_gpu_watts?: number | null;
  /** GPU utilization 0–100 when not available from powermetrics. */
  gpu_util?: number | null;
  /** Raw fan telemetry (RPM or PWM % depending on source). */
  gpu_fan_speed?: number | null;
  /** When set with gpu_fan_speed, stored as gpu_fan_unit (e.g. rpm, percent). */
  gpu_fan_unit?: string | null;
};

function numField(j: Record<string, unknown>, k: string): number | null {
  const v = j[k];
  if (typeof v === "number" && !Number.isNaN(v) && v >= 0) return v;
  return null;
}

function strField(j: Record<string, unknown>, k: string): string | null {
  const v = j[k];
  if (typeof v === "string" && v.trim()) return v.trim();
  return null;
}

let hwFileCache: { abs: string; mtimeMs: number; data: FileHwMetrics } | null = null;

export function readOptionalHwMetricsFile(): FileHwMetrics {
  const rawPath = env.LM_DASH_HW_METRICS_FILE?.trim();
  if (!rawPath) return {};
  try {
    const abs = path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath);
    const st = fs.statSync(abs);
    if (
      hwFileCache &&
      hwFileCache.abs === abs &&
      hwFileCache.mtimeMs === st.mtimeMs
    ) {
      return hwFileCache.data;
    }
    const j = JSON.parse(fs.readFileSync(abs, "utf8")) as Record<string, unknown>;
    const data: FileHwMetrics = {
      power_system_watts: numField(j, "power_system_watts"),
      power_cpu_watts: numField(j, "power_cpu_watts"),
      power_gpu_watts: numField(j, "power_gpu_watts"),
      gpu_util: numField(j, "gpu_util"),
      gpu_fan_speed: numField(j, "gpu_fan_speed"),
      gpu_fan_unit: strField(j, "gpu_fan_unit"),
    };
    hwFileCache = { abs, mtimeMs: st.mtimeMs, data };
    return data;
  } catch {
    return {};
  }
}
