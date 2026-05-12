import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Env } from "./env.js";
import { isAppleSiliconHost } from "./appleSiliconMetrics.js";

const execFileAsync = promisify(execFile);

/** Sudo-less Apple Silicon metrics (see https://github.com/vladkens/macmon — same class as Stats-style IOReport/SMC reads). */
export type MacmonHardware = {
  gpu_util: number | null;
  power_system_watts: number | null;
  power_cpu_watts: number | null;
  power_gpu_watts: number | null;
  hw_cpu_temp_c: number | null;
  hw_gpu_temp_c: number | null;
};

export const emptyMacmonHardware = (): MacmonHardware => ({
  gpu_util: null,
  power_system_watts: null,
  power_cpu_watts: null,
  power_gpu_watts: null,
  hw_cpu_temp_c: null,
  hw_gpu_temp_c: null,
});

function toNum(v: unknown): number | null {
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "string") {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

/** Parse one line/object from `macmon pipe` or `GET …/json` from `macmon serve`. */
export function parseMacmonJson(text: string): MacmonHardware {
  const out = emptyMacmonHardware();
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return out;
  let j: unknown;
  try {
    j = JSON.parse(trimmed) as unknown;
  } catch {
    return out;
  }
  if (!j || typeof j !== "object") return out;
  const top = j as Record<string, unknown>;

  const gpuU = top.gpu_usage;
  /** `(avg_gpu_mhz, load_vs_max)` — see macmon readme; second value maps to util %. */
  if (Array.isArray(gpuU) && gpuU.length >= 2) {
    const ratio = toNum(gpuU[1]);
    if (ratio != null && ratio >= 0 && ratio <= 1.05) {
      out.gpu_util = Math.min(100, Math.max(0, ratio * 100));
    }
  }

  out.power_cpu_watts = toNum(top.cpu_power);
  out.power_gpu_watts = toNum(top.gpu_power);
  const ane = toNum(top.ane_power) ?? 0;
  const ramP = toNum(top.ram_power) ?? 0;
  const sys = toNum(top.sys_power);
  const all = toNum(top.all_power);

  const cpu = out.power_cpu_watts ?? 0;
  const gpu = out.power_gpu_watts ?? 0;
  const chip = cpu + gpu + ane;

  if (sys != null && sys > 0) {
    out.power_system_watts = sys;
  } else if (all != null && all > 0) {
    /** `sys_power` can be 0 when SMC PSTR is unavailable; `all_power` is still the on-die energy sum. */
    out.power_system_watts = all;
  } else if (chip > 0) {
    out.power_system_watts = ramP > 0 ? chip + ramP : chip;
  } else if (ramP > 0) {
    out.power_system_watts = ramP;
  }

  const temp = top.temp;
  if (temp && typeof temp === "object") {
    const t = temp as Record<string, unknown>;
    const c = toNum(t.cpu_temp_avg);
    const g = toNum(t.gpu_temp_avg);
    if (c != null && c > 0 && c < 200) out.hw_cpu_temp_c = c;
    if (g != null && g > 0 && g < 200) out.hw_gpu_temp_c = g;
  }

  return out;
}

function macmonBin(e: Env): string {
  const p = e.LM_DASH_MACMON_PATH?.trim();
  return p && p.length > 0 ? p : "macmon";
}

let lastMacmonOk: { t: number; data: MacmonHardware } | null = null;
let macmonMissingUntil = 0;
let loggedMacmonHint = false;

export async function sampleMacmonMetrics(env: Env): Promise<MacmonHardware> {
  if (!isAppleSiliconHost()) return emptyMacmonHardware();
  if (env.LM_DASH_MACMON === "off") return emptyMacmonHardware();
  const now = Date.now();
  if (now < macmonMissingUntil) {
    return lastMacmonOk?.data ?? emptyMacmonHardware();
  }
  if (
    lastMacmonOk &&
    now - lastMacmonOk.t < env.LM_DASH_MACMON_INTERVAL_MS
  ) {
    return lastMacmonOk.data;
  }

  const url = env.LM_DASH_MACMON_URL?.trim();
  try {
    let text: string;
    if (url) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error(`macmon HTTP ${res.status}`);
      text = await res.text();
    } else {
      const bin = macmonBin(env);
      const iv = Math.max(100, Math.min(2000, env.LM_DASH_MACMON_SAMPLE_MS));
      const { stdout } = await execFileAsync(
        bin,
        ["pipe", "-s", "1", "-i", String(iv)],
        {
          timeout: 12_000,
          maxBuffer: 512 * 1024,
          windowsHide: true,
          encoding: "utf8",
        }
      );
      text = stdout;
    }
    const data = parseMacmonJson(text);
    lastMacmonOk = { t: Date.now(), data };
    return data;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const isMissing =
      /ENOENT|not found|spawn|No such file|127/.test(msg) ||
      (e as { code?: string })?.code === "ENOENT";
    if (isMissing) {
      macmonMissingUntil = Date.now() + 120_000;
      if (!loggedMacmonHint) {
        loggedMacmonHint = true;
        console.warn(
          "[lm-dash] macmon not available for GPU/power/temp (Apple Silicon). Install: brew install macmon. Set LM_DASH_MACMON_URL=http://127.0.0.1:9090/json if using `macmon serve`, or LM_DASH_MACMON_PATH. Doc: https://github.com/vladkens/macmon"
        );
      }
    }
    return lastMacmonOk?.data ?? emptyMacmonHardware();
  }
}
