import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parse as parsePlist } from "plist";

const execFileAsync = promisify(execFile);

const AGX_MIN_INTERVAL_MS = 2500;
let lastAgx: { t: number; r: { usedBytes: number | null; totalBytes: number | null } } | null = null;

/** @internal vitest */
export function resetAgxGpuMemoryProbeCacheForTests(): void {
  lastAgx = null;
}

function toFiniteNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string") {
    const n = Number(v.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * VRAM / framebuffer from a single `systeminformation` graphics controller
 * (`memory*` from nvidia-smi path = MiB; `vram` = MB per SI docs).
 */
export function readGpuVramBytesFromController(c: Record<string, unknown>): {
  usedBytes: number | null;
  totalBytes: number | null;
} {
  const mibToBytes = (x: number) => Math.round(Math.max(0, x) * 1024 * 1024);
  const mu = toFiniteNumber(c.memoryUsed);
  const mt = toFiniteNumber(c.memoryTotal);
  const mf = toFiniteNumber(c.memoryFree);
  const vramMb = toFiniteNumber(c.vram);

  let totalBytes: number | null = null;
  if (mt != null && mt > 0) totalBytes = mibToBytes(mt);
  else if (vramMb != null && vramMb > 0) {
    totalBytes = mibToBytes(vramMb);
  }

  let usedBytes: number | null = null;
  if (mu != null && mu >= 0) usedBytes = mibToBytes(mu);
  else if (mt != null && mf != null && mt > 0) {
    usedBytes = mibToBytes(Math.max(0, mt - mf));
  }

  if (usedBytes != null && totalBytes != null && usedBytes > totalBytes) {
    usedBytes = totalBytes;
  }
  return { usedBytes, totalBytes };
}

/** Walk IORegistry plist tree; sum AGX `PerformanceStatistics` memory counters across accelerators. */
export function mergeAgxGpuMemoryFromIoregPlist(root: unknown): {
  usedBytes: number | null;
  totalBytes: number | null;
} {
  let allocSum = 0;
  let usedSum = 0;
  let sawPs = false;

  const visitPs = (ps: Record<string, unknown>) => {
    const alloc = toFiniteNumber(ps["Alloc system memory"]);
    const inUse = toFiniteNumber(ps["In use system memory"]);
    const inUseDrv = toFiniteNumber(ps["In use system memory (driver)"]);
    const usedPick =
      inUseDrv != null && inUseDrv > 0 ? inUseDrv : inUse != null && inUse >= 0 ? inUse : null;

    let touched = false;
    if (alloc != null && alloc > 0) {
      allocSum += alloc;
      touched = true;
    }
    if (usedPick != null) {
      usedSum += usedPick;
      touched = true;
    }
    if (touched) sawPs = true;
  };

  const walk = (node: unknown): void => {
    if (node == null) return;
    if (Array.isArray(node)) {
      for (const x of node) walk(x);
      return;
    }
    if (typeof node !== "object") return;
    const d = node as Record<string, unknown>;
    const ps = d.PerformanceStatistics;
    if (ps && typeof ps === "object") {
      visitPs(ps as Record<string, unknown>);
    }
    for (const k of Object.keys(d)) {
      if (k === "PerformanceStatistics") continue;
      walk(d[k]);
    }
  };

  walk(root);

  if (!sawPs) return { usedBytes: null, totalBytes: null };

  let totalBytes = allocSum > 0 ? Math.round(allocSum) : null;
  const usedRounded = Math.round(usedSum);
  let usedBytes: number | null = usedRounded;

  if (totalBytes == null && usedBytes > 0) {
    totalBytes = usedBytes;
  }
  if (totalBytes != null && usedBytes > totalBytes) {
    usedBytes = totalBytes;
  }
  return { usedBytes, totalBytes };
}

/** Apple Silicon unified GPU memory from IORegistry (`PerformanceStatistics`, no sudo). Used bytes are summed from counters; **total** is not a stable machine cap (alloc shrinks when GPU clients exit) — the sampler prefers `mem.total` for total VRAM on AS. */
export async function sampleDarwinAgxGpuMemoryFromIoreg(): Promise<{
  usedBytes: number | null;
  totalBytes: number | null;
}> {
  if (process.platform !== "darwin") return { usedBytes: null, totalBytes: null };
  const now = Date.now();
  if (lastAgx && now - lastAgx.t < AGX_MIN_INTERVAL_MS) return lastAgx.r;

  try {
    const { stdout } = await execFileAsync("/usr/sbin/ioreg", ["-c", "IOAccelerator", "-r", "-d", "2", "-a"], {
      timeout: 4500,
      maxBuffer: 24 * 1024 * 1024,
      encoding: "utf8",
      windowsHide: true,
    });
    const parsed = parsePlist(stdout) as unknown;
    const r = mergeAgxGpuMemoryFromIoregPlist(parsed);
    lastAgx = { t: Date.now(), r };
    return r;
  } catch {
    return { usedBytes: null, totalBytes: null };
  }
}
