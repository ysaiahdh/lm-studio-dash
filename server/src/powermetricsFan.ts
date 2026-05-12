import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TelemetrySamplingConfig } from "./effectiveTelemetry.js";
import { toErrMessage } from "./errorMessage.js";
import { isAppleSiliconHost } from "./appleSiliconMetrics.js";

const execFileAsync = promisify(execFile);

let lastFanOk: { t: number; rpm: number } | null = null;
let fanBackoffUntil = 0;
let loggedFanHint = false;

function powermetricsBin(cfg: TelemetrySamplingConfig): string {
  const p = cfg.lmDashPowermetricsPath?.trim();
  return p && p.length > 0 ? p : "/usr/bin/powermetrics";
}

/**
 * Max fan RPM from one `powermetrics -s smc` text sample (requires root, same as package power).
 * Matches lines like `Fan: 2160 rpm` (locale may vary; we only match this pattern).
 * This is **system SMC fan telemetry** (often multiple fans; we take the max RPM), not a GPU-only die sensor.
 */
export async function sampleDarwinPowermetricsFanRpmMax(
  cfg: TelemetrySamplingConfig
): Promise<number | null> {
  if (!isAppleSiliconHost()) return null;
  if (cfg.lmDashPowermetrics === "off") return null;
  if (cfg.lmDashPowermetricsFan === "off") return null;

  const now = Date.now();
  if (now < fanBackoffUntil) {
    return lastFanOk?.rpm ?? null;
  }
  if (lastFanOk && now - lastFanOk.t < cfg.lmDashPowermetricsIntervalMs) {
    return lastFanOk.rpm;
  }

  const bin = powermetricsBin(cfg);
  try {
    const { stdout, stderr } = await execFileAsync(bin, ["-i", "400", "-n", "1", "-s", "smc"], {
      timeout: 14_000,
      maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8",
      windowsHide: true,
    } as const);
    const combined = `${stdout}\n${stderr ?? ""}`;
    const matches = [...combined.matchAll(/Fan:\s*(\d+)\s*rpm/gi)];
    if (matches.length === 0) return lastFanOk?.rpm ?? null;
    const rpms = matches
      .map((m) => Number(m[1]))
      .filter((n) => Number.isFinite(n) && n > 0 && n < 65536);
    if (!rpms.length) return lastFanOk?.rpm ?? null;
    const rpm = Math.max(...rpms);
    lastFanOk = { t: Date.now(), rpm };
    return rpm;
  } catch (e) {
    const msg = toErrMessage(e);
    const stderr = (e as { stderr?: string })?.stderr ?? "";
    const combined = `${msg}\n${stderr}`;
    if (/superuser|EPERM|EACCES|must be invoked as the root/i.test(combined)) {
      fanBackoffUntil = Date.now() + 120_000;
      if (!loggedFanHint) {
        loggedFanHint = true;
        console.warn(
          "[lm-dash] Fan RPM via powermetrics SMC needs root (same as package power). Set LM_DASH_POWERMETRICS_FAN=off to silence, or run the server with sudo / grant powermetrics."
        );
      }
    }
    return lastFanOk?.rpm ?? null;
  }
}
