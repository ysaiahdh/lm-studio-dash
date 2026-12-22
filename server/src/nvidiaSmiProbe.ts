import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/** Query columns in the exact order parsed by `parseNvidiaSmiCsv`. */
export const NVIDIA_SMI_QUERY_FIELDS = [
  "index",
  "name",
  "uuid",
  "memory.used",
  "memory.total",
  "utilization.gpu",
  "temperature.gpu",
  "power.draw",
  "power.limit",
  "clocks.sm",
  "clocks.mem",
  "fan.speed",
] as const;

const NVIDIA_SMI_QUERY = `--query-gpu=${NVIDIA_SMI_QUERY_FIELDS.join(",")}`;
const NVIDIA_SMI_FORMAT = "--format=csv,noheader,nounits";
const MIB = 1024 * 1024;

/** Normalized per-GPU telemetry (shared by nvidia-smi + systeminformation fallback). */
export type GpuMetric = {
  index: number;
  name: string;
  vendor: string;
  uuid: string | null;
  source: "nvidia-smi" | "systeminformation";
  memoryUsedBytes: number | null;
  memoryTotalBytes: number | null;
  utilizationGpu: number | null;
  temperatureC: number | null;
  powerWatts: number | null;
  powerLimitWatts: number | null;
  clocksSmMhz: number | null;
  clocksMemMhz: number | null;
  fanPercent: number | null;
};

export type NvidiaSmiGpu = Omit<GpuMetric, "source">;

const MISSING_TOKENS = new Set([
  "",
  "n/a",
  "[n/a]",
  "na",
  "[not supported]",
  "not supported",
  "[unknown error]",
  "unknown error",
  "err!",
]);

/** Parse a numeric nvidia-smi cell; `[N/A]`, `[Not Supported]`, blanks → null. */
export function parseNvidiaSmiNumber(raw: string | undefined): number | null {
  if (raw == null) return null;
  const cleaned = raw
    .trim()
    .replace(/^"|"$/g, "")
    .trim();
  if (MISSING_TOKENS.has(cleaned.toLowerCase())) return null;
  // Tolerate accidental units (MiB, W, %, MHz, C) if `nounits` was not honored.
  const m = cleaned.match(/^-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

/** Split one CSV line, honoring double-quoted values (GPU names may contain commas). */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      out.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function toBytesFromMiB(mib: number | null): number | null {
  if (mib == null || mib < 0) return null;
  return Math.round(mib * MIB);
}

/**
 * Parse `nvidia-smi --query-gpu=index,name,uuid,memory.used,memory.total,
 * utilization.gpu,temperature.gpu,power.draw,power.limit,clocks.sm,clocks.mem,
 * fan.speed --format=csv,noheader,nounits`.
 */
export function parseNvidiaSmiCsv(stdout: string): NvidiaSmiGpu[] {
  const rows: NvidiaSmiGpu[] = [];
  const lines = stdout
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    // Skip header lines if somebody ran without noheader.
    if (/^index\s*,/i.test(line)) continue;
    const cols = splitCsvLine(line);
    if (cols.length < 6) continue;

    const idxN = parseNvidiaSmiNumber(cols[0]);
    const index = idxN != null && Number.isFinite(idxN) ? Math.trunc(idxN) : rows.length;
    const name = cols[1]?.replace(/^"|"$/g, "").trim() || `GPU ${index}`;
    const uuidRaw = cols[2]?.replace(/^"|"$/g, "").trim() ?? "";
    const uuid = MISSING_TOKENS.has(uuidRaw.toLowerCase()) ? null : uuidRaw || null;

    const memUsedMiB = parseNvidiaSmiNumber(cols[3]);
    const memTotalMiB = parseNvidiaSmiNumber(cols[4]);
    let memoryUsedBytes = toBytesFromMiB(memUsedMiB);
    const memoryTotalBytes = toBytesFromMiB(memTotalMiB);
    if (
      memoryUsedBytes != null &&
      memoryTotalBytes != null &&
      memoryUsedBytes > memoryTotalBytes
    ) {
      memoryUsedBytes = memoryTotalBytes;
    }

    rows.push({
      index,
      name,
      vendor: "NVIDIA",
      uuid,
      memoryUsedBytes,
      memoryTotalBytes,
      utilizationGpu: parseNvidiaSmiNumber(cols[5]),
      temperatureC: parseNvidiaSmiNumber(cols[6]),
      powerWatts: parseNvidiaSmiNumber(cols[7]),
      powerLimitWatts: parseNvidiaSmiNumber(cols[8]),
      clocksSmMhz: parseNvidiaSmiNumber(cols[9]),
      clocksMemMhz: parseNvidiaSmiNumber(cols[10]),
      fanPercent: parseNvidiaSmiNumber(cols[11]),
    });
  }

  rows.sort((a, b) => a.index - b.index);
  return rows;
}

function nvidiaSmiCandidates(): string[] {
  const out: string[] = [];
  const envPath = process.env.LM_DASH_NVIDIA_SMI_PATH?.trim();
  if (envPath) out.push(envPath);

  if (process.platform === "win32") {
    const sysRoot = process.env.SystemRoot || process.env.windir || "C:\\Windows";
    out.push(path.join(sysRoot, "System32", "nvidia-smi.exe"));
    const pf = process.env.ProgramFiles || "C:\\Program Files";
    out.push(path.join(pf, "NVIDIA Corporation", "NVSMI", "nvidia-smi.exe"));
    out.push("nvidia-smi.exe");
    out.push("nvidia-smi");
  } else {
    out.push("/usr/bin/nvidia-smi");
    out.push("/usr/local/nvidia/bin/nvidia-smi");
    out.push("nvidia-smi");
  }
  return [...new Set(out)];
}

function isMissingBinaryError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  return code === "ENOENT" || code === "ENOTDIR";
}

/** Run nvidia-smi with a short timeout; returns [] when unsupported or no GPU is present. */
export async function sampleNvidiaSmiGpus(options?: {
  timeoutMs?: number;
  binary?: string;
}): Promise<NvidiaSmiGpu[]> {
  if (process.platform !== "win32" && process.platform !== "linux") return [];
  const timeout = options?.timeoutMs ?? 4000;
  const candidates = options?.binary ? [options.binary] : nvidiaSmiCandidates();

  for (const bin of candidates) {
    // Skip absolute Windows candidates that do not exist to avoid spawn noise.
    if (path.isAbsolute(bin) && !fs.existsSync(bin)) continue;
    try {
      const { stdout } = await execFileAsync(
        bin,
        [NVIDIA_SMI_QUERY, NVIDIA_SMI_FORMAT],
        {
          timeout,
          maxBuffer: 4 * 1024 * 1024,
          encoding: "utf8",
          windowsHide: true,
        },
      );
      return parseNvidiaSmiCsv(String(stdout));
    } catch (err) {
      if (isMissingBinaryError(err)) continue;
      // Timeout or driver error: try next candidate, but stop after non-ENOENT
      // errors to avoid spawning multiple nvidia-smi processes.
      const killed = (err as { killed?: boolean } | undefined)?.killed;
      const signal = (err as { signal?: string } | undefined)?.signal;
      if (killed || signal) break;
    }
  }
  return [];
}
