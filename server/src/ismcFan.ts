import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { TelemetrySamplingConfig } from "./effectiveTelemetry.js";
import { toErrMessage } from "./errorMessage.js";
import { isAppleSiliconHost } from "./appleSiliconMetrics.js";

const execFileAsync = promisify(execFile);

let lastOk: { t: number; rpm: number } | null = null;
let backoffUntil = 0;
let loggedHint = false;
/** After ENOENT in `auto` mode, skip spawning until process restart. */
let autoSkipMissing = false;

function ismcBin(cfg: TelemetrySamplingConfig): string {
  const p = cfg.lmDashIsmcPath?.trim();
  return p && p.length > 0 ? p : "ismc";
}

/**
 * Parse `ismc fans -o json` output (iSMC enriches SMC maps with `quantity` + `unit`, or leaves `value` like "2160 rpm").
 * Returns the maximum fan RPM across all entries, or null if none found.
 */
export function parseIsmcFansJsonMaxRpm(stdout: string): number | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  let root: unknown;
  try {
    root = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (!root || typeof root !== "object" || Array.isArray(root)) return null;
  const rpms: number[] = [];
  for (const entry of Object.values(root as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const o = entry as Record<string, unknown>;
    const qty = o.quantity;
    const unit = typeof o.unit === "string" ? o.unit.toLowerCase() : "";
    if (typeof qty === "number" && Number.isFinite(qty) && unit.includes("rpm") && qty > 0 && qty < 65536) {
      rpms.push(qty);
      continue;
    }
    const valStr = o.value;
    if (typeof valStr === "string") {
      const m = valStr.match(/(\d+(?:\.\d+)?)\s*rpm/i);
      if (m) {
        const n = Number(m[1]);
        if (Number.isFinite(n) && n > 0 && n < 65536) rpms.push(n);
      }
    }
  }
  if (!rpms.length) return null;
  return Math.max(...rpms);
}

/**
 * Max fan RPM from one `ismc fans -o json` sample ([iSMC](https://github.com/dkorunic/iSMC), often `brew install ismc`).
 * Same semantics as powermetrics fan: **system SMC fans** (max RPM when several), not a GPU-only die sensor.
 * May require root on some macOS builds for SMC reads.
 */
export async function sampleDarwinIsmcFanRpmMax(
  cfg: TelemetrySamplingConfig
): Promise<number | null> {
  if (!isAppleSiliconHost()) return null;
  if (cfg.lmDashIsmc === "off") return null;
  if (cfg.lmDashIsmc === "auto" && autoSkipMissing) return null;

  const now = Date.now();
  if (now < backoffUntil) return lastOk?.rpm ?? null;
  if (lastOk && now - lastOk.t < cfg.lmDashIsmcIntervalMs) return lastOk.rpm;

  const bin = ismcBin(cfg);
  try {
    const { stdout } = await execFileAsync(bin, ["fans", "-o", "json"], {
      timeout: 10_000,
      maxBuffer: 512 * 1024,
      encoding: "utf8",
      windowsHide: true,
    } as const);
    const rpm = parseIsmcFansJsonMaxRpm(stdout);
    if (rpm == null) return lastOk?.rpm ?? null;
    lastOk = { t: Date.now(), rpm };
    return rpm;
  } catch (e) {
    const msg = toErrMessage(e);
    const code = (e as NodeJS.ErrnoException)?.code;
    if (cfg.lmDashIsmc === "auto" && (code === "ENOENT" || /enoent|not found/i.test(msg))) {
      autoSkipMissing = true;
      return null;
    }
    if (/EACCES|permission|root|Operation not permitted|privilege/i.test(msg)) {
      backoffUntil = Date.now() + 120_000;
      if (!loggedHint) {
        loggedHint = true;
        console.warn(
          "[lm-dash] Fan RPM via ismc failed (SMC access). Install with `brew install ismc`, ensure `ismc` is on PATH or set LM_DASH_ISMC_PATH, and run the server with sufficient privileges if required. Set LM_DASH_ISMC=off to silence."
        );
      }
    }
    return lastOk?.rpm ?? null;
  }
}
