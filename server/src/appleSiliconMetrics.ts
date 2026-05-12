import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { execSync } from "node:child_process";
import { parse as parsePlistXml, parseBinary as parsePlistBinary } from "plist";
import type { TelemetrySamplingConfig } from "./effectiveTelemetry.js";
import { toErrMessage } from "./errorMessage.js";

const execFileAsync = promisify(execFile);

export type AppleSiliconPowermetrics = {
  power_platform_watts: number | null;
  power_cpu_watts: number | null;
  power_gpu_watts: number | null;
  gpu_util: number | null;
};

const emptyPm = (): AppleSiliconPowermetrics => ({
  power_platform_watts: null,
  power_cpu_watts: null,
  power_gpu_watts: null,
  gpu_util: null,
});

let cachedIsAs: boolean | null = null;

/** True on Apple Silicon macOS (arm64 Node or Rosetta x64 on AS hardware). */
export function isAppleSiliconHost(): boolean {
  if (process.platform !== "darwin") return false;
  if (cachedIsAs != null) return cachedIsAs;
  if (process.arch === "arm64") {
    cachedIsAs = true;
    return true;
  }
  try {
    const v = execSync("/usr/sbin/sysctl -n hw.optional.arm64 2>/dev/null", {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 200,
    }).trim();
    cachedIsAs = v === "1";
  } catch {
    cachedIsAs = false;
  }
  return cachedIsAs;
}

function toNum(v: unknown): number | null {
  if (typeof v === "number" && !Number.isNaN(v)) return v;
  if (typeof v === "bigint") return Number(v);
  if (typeof v === "string") {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return null;
}

/**
 * Parse one `powermetrics --format plist` document (XML or binary).
 * `combined_power` is milliwatts; energies are millijoules over `elapsed_ns`.
 */
export function extractHardwareFromPowermetricsPlist(buf: string | Buffer): AppleSiliconPowermetrics {
  const out = emptyPm();
  let parsed: unknown;
  try {
    const raw = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, "utf8");
    const isBinary = raw.length >= 6 && raw.subarray(0, 6).toString("ascii") === "bplist";
    if (isBinary) {
      parsed = parsePlistBinary(raw) as unknown;
    } else {
      const s = raw.toString("utf8");
      const start = s.indexOf("<plist");
      const end = s.indexOf("</plist>");
      if (start === -1 || end === -1) return out;
      const slice = s.slice(start, end + "</plist>".length);
      parsed = parsePlistXml(slice) as unknown;
    }
  } catch {
    return out;
  }

  if (!parsed || typeof parsed !== "object") return out;
  const top = parsed as Record<string, unknown>;
  const elapsedNs = toNum(top.elapsed_ns);
  const elapsedS = elapsedNs != null && elapsedNs > 0 ? elapsedNs / 1e9 : null;

  const proc = top.processor;
  if (proc && typeof proc === "object") {
    const p = proc as Record<string, unknown>;
    const cmw = toNum(p.combined_power);
    if (cmw != null && cmw >= 0) out.power_platform_watts = cmw / 1000;
    const cpuMj = toNum(p.cpu_energy);
    const gpuMj = toNum(p.gpu_energy);
    if (elapsedS != null && cpuMj != null && cpuMj >= 0) {
      out.power_cpu_watts = cpuMj / 1000 / elapsedS;
    }
    if (elapsedS != null && gpuMj != null && gpuMj >= 0) {
      out.power_gpu_watts = gpuMj / 1000 / elapsedS;
    }
  }

  const gpu = top.gpu;
  if (gpu && typeof gpu === "object") {
    const idle = toNum((gpu as Record<string, unknown>).idle_ratio);
    if (idle != null && idle >= 0 && idle <= 1) {
      out.gpu_util = Math.min(100, Math.max(0, (1 - idle) * 100));
    }
  }

  return out;
}

function stripLeadingNulBytes(b: Buffer): Buffer {
  let i = 0;
  while (i < b.length && b[i] === 0) i++;
  return i === 0 ? b : b.subarray(i);
}

function firstPlistChunk(stdout: Buffer): Buffer | null {
  const buf = stripLeadingNulBytes(stdout);
  if (buf.length === 0) return null;
  if (buf.subarray(0, 6).toString("ascii") === "bplist") return buf;
  const s = buf.toString("utf8");
  const start = s.indexOf("<plist");
  const end = s.indexOf("</plist>");
  if (start === -1 || end === -1) return null;
  return Buffer.from(s.slice(start, end + "</plist>".length), "utf8");
}

let lastPowermetricsOk: { t: number; data: AppleSiliconPowermetrics } | null = null;
let permDeniedUntil = 0;
let loggedSuperuserHint = false;

function powermetricsBin(cfg: TelemetrySamplingConfig): string {
  const p = cfg.lmDashPowermetricsPath?.trim();
  return p && p.length > 0 ? p : "/usr/bin/powermetrics";
}

/**
 * One-shot sample via `/usr/bin/powermetrics` (requires root). Throttled by env interval.
 * On permission errors backs off ~2 minutes and logs once.
 */
export async function sampleAppleSiliconPowermetrics(
  cfg: TelemetrySamplingConfig
): Promise<AppleSiliconPowermetrics> {
  if (!isAppleSiliconHost()) return emptyPm();
  if (cfg.lmDashPowermetrics === "off") return emptyPm();
  const now = Date.now();
  if (now < permDeniedUntil) {
    return lastPowermetricsOk?.data ?? emptyPm();
  }
  if (
    lastPowermetricsOk &&
    now - lastPowermetricsOk.t < cfg.lmDashPowermetricsIntervalMs
  ) {
    return lastPowermetricsOk.data;
  }

  const bin = powermetricsBin(cfg);
  try {
    const { stdout, stderr } = await execFileAsync(
      bin,
      ["-s", "cpu_power,gpu_power", "-i", "200", "-n", "1", "-f", "plist"],
      {
        timeout: 12_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
        encoding: "buffer",
      } as const
    );
    const errText = Buffer.isBuffer(stderr) ? stderr.toString("utf8") : String(stderr ?? "");
    if (/superuser|root/i.test(errText) && stdout.length === 0) {
      throw new Error(errText.trim() || "powermetrics requires root");
    }
    const chunk = firstPlistChunk(stdout);
    if (!chunk) return emptyPm();
    const data = extractHardwareFromPowermetricsPlist(chunk);
    lastPowermetricsOk = { t: Date.now(), data };
    return data;
  } catch (e) {
    const msg = toErrMessage(e);
    const stderr = (e as { stderr?: Buffer })?.stderr?.toString("utf8") ?? "";
    const combined = `${msg}\n${stderr}`;
    if (/superuser|EPERM|EACCES|must be invoked as the root/i.test(combined)) {
      permDeniedUntil = Date.now() + 120_000;
      if (!loggedSuperuserHint) {
        loggedSuperuserHint = true;
        console.warn(
          "[lm-dash] powermetrics needs root for CPU/GPU power on Apple Silicon. For sudo-less chip power and GPU load, install macmon (`brew install macmon`) and keep LM_DASH_MACMON=auto, or set LM_DASH_POWERMETRICS=off if you do not use it."
        );
      }
    }
    return lastPowermetricsOk?.data ?? emptyPm();
  }
}
