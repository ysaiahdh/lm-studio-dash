import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TelemetrySamplingConfig } from "./effectiveTelemetry.js";
import { toErrMessage } from "./errorMessage.js";
import { isAppleSiliconHost } from "./appleSiliconMetrics.js";

const execFileAsync = promisify(execFile);

/**
 * Sudo-less Apple Silicon metrics via [`macmon`](https://github.com/vladkens/macmon)
 * (IOReport energy model + GPU performance states — same class as Stats / mac-stats style tools).
 */
export type MacmonHardware = {
  gpu_util: number | null;
  power_platform_watts: number | null;
  power_cpu_watts: number | null;
  power_gpu_watts: number | null;
  hw_cpu_temp_c: number | null;
  hw_gpu_temp_c: number | null;
};

export const emptyMacmonHardware = (): MacmonHardware => ({
  gpu_util: null,
  power_platform_watts: null,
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

function avgNullable(xs: (number | null)[]): number | null {
  const vals = xs.filter((x): x is number => x != null && Number.isFinite(x));
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

/** Average several pipe lines for stable power / util (macmon itself averages IOReport internally per line). */
export function mergeMacmonHardware(samples: MacmonHardware[]): MacmonHardware {
  if (samples.length === 0) return emptyMacmonHardware();
  if (samples.length === 1) return { ...samples[0]! };
  return {
    gpu_util: avgNullable(samples.map((s) => s.gpu_util)),
    power_platform_watts: avgNullable(samples.map((s) => s.power_platform_watts)),
    power_cpu_watts: avgNullable(samples.map((s) => s.power_cpu_watts)),
    power_gpu_watts: avgNullable(samples.map((s) => s.power_gpu_watts)),
    hw_cpu_temp_c: avgNullable(samples.map((s) => s.hw_cpu_temp_c)),
    hw_gpu_temp_c: avgNullable(samples.map((s) => s.hw_gpu_temp_c)),
  };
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
  /** `(avg_gpu_mhz, load_vs_max)` — second value is 0–1 ratio in macmon; tolerate legacy 0–100. */
  if (Array.isArray(gpuU) && gpuU.length >= 2) {
    const ratio = toNum(gpuU[1]);
    if (ratio != null && ratio >= 0) {
      const utilPct =
        ratio > 1.25 ? Math.min(100, ratio) : Math.min(100, Math.max(0, ratio * 100));
      out.gpu_util = utilPct;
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
    out.power_platform_watts = sys;
  } else if (all != null && all > 0) {
    /** `sys_power` can be 0 when SMC PSTR is unavailable; `all_power` is still the on-die energy sum. */
    out.power_platform_watts = all;
  } else if (chip > 0) {
    out.power_platform_watts = ramP > 0 ? chip + ramP : chip;
  } else if (ramP > 0) {
    out.power_platform_watts = ramP;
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

function macmonBin(cfg: TelemetrySamplingConfig): string {
  const p = cfg.lmDashMacmonPath?.trim();
  return p && p.length > 0 ? p : "macmon";
}

let lastMacmonOk: { t: number; data: MacmonHardware } | null = null;
let macmonMissingUntil = 0;
let loggedMacmonHint = false;

export async function sampleMacmonMetrics(cfg: TelemetrySamplingConfig): Promise<MacmonHardware> {
  if (!isAppleSiliconHost()) return emptyMacmonHardware();
  if (cfg.lmDashMacmon === "off") return emptyMacmonHardware();
  const now = Date.now();
  if (now < macmonMissingUntil) {
    return lastMacmonOk?.data ?? emptyMacmonHardware();
  }
  if (lastMacmonOk && now - lastMacmonOk.t < cfg.lmDashMacmonIntervalMs) {
    return lastMacmonOk.data;
  }

  const url = cfg.lmDashMacmonUrl?.trim();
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
      const bin = macmonBin(cfg);
      const iv = Math.max(200, Math.min(5000, cfg.lmDashMacmonSampleMs));
      const pipeSamples = Math.max(1, Math.min(12, cfg.lmDashMacmonPipeSamples));
      /** Global `-i` then `pipe -s N` matches macmon CLI; each of N lines is one full `get_metrics(i)` sample. */
      const { stdout } = await execFileAsync(
        bin,
        ["-i", String(iv), "pipe", "-s", String(pipeSamples)],
        {
          timeout: Math.min(60_000, 10_000 + pipeSamples * 9000),
          maxBuffer: 512 * 1024,
          windowsHide: true,
          encoding: "utf8",
        }
      );
      text = stdout;
    }
    const lines = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith("{"));
    const parsed = lines.map((l) => parseMacmonJson(l));
    const data = mergeMacmonHardware(parsed.length ? parsed : [parseMacmonJson(text)]);
    lastMacmonOk = { t: Date.now(), data };
    return data;
  } catch (e) {
    const msg = toErrMessage(e);
    const isMissing =
      /ENOENT|not found|spawn|No such file|127/.test(msg) ||
      (e as { code?: string })?.code === "ENOENT";
    if (isMissing) {
      macmonMissingUntil = Date.now() + 120_000;
      if (!loggedMacmonHint) {
        loggedMacmonHint = true;
        console.warn(
          "[lm-dash] macmon not found — GPU / chip power / die temps on Apple Silicon need it (same IOReport path as Stats / mac-stats). Install: brew install macmon. Optional: LM_DASH_MACMON_URL=http://127.0.0.1:9090/json with `macmon serve`. Doc: https://github.com/vladkens/macmon"
        );
      }
    }
    return lastMacmonOk?.data ?? emptyMacmonHardware();
  }
}
