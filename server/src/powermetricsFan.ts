import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Env } from "./env.js";
import { isAppleSiliconHost } from "./appleSiliconMetrics.js";

const execFileAsync = promisify(execFile);

let lastFanOk: { t: number; rpm: number } | null = null;
let fanBackoffUntil = 0;
let loggedFanHint = false;

function powermetricsBin(e: Env): string {
  const p = e.LM_DASH_POWERMETRICS_PATH?.trim();
  return p && p.length > 0 ? p : "/usr/bin/powermetrics";
}

/**
 * Max fan RPM from one `powermetrics -s smc` text sample (requires root, same as package power).
 * Matches lines like `Fan: 2160 rpm` (locale may vary; we only match this pattern).
 */
export async function sampleDarwinPowermetricsFanRpmMax(env: Env): Promise<number | null> {
  if (!isAppleSiliconHost()) return null;
  if (env.LM_DASH_POWERMETRICS === "off") return null;
  if (env.LM_DASH_POWERMETRICS_FAN === "off") return null;

  const now = Date.now();
  if (now < fanBackoffUntil) {
    return lastFanOk?.rpm ?? null;
  }
  if (lastFanOk && now - lastFanOk.t < env.LM_DASH_POWERMETRICS_INTERVAL_MS) {
    return lastFanOk.rpm;
  }

  const bin = powermetricsBin(env);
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
    const msg = e instanceof Error ? e.message : String(e);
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
