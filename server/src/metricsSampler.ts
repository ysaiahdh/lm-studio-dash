import type { FastifyBaseLogger } from "fastify";
import si from "systeminformation";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { sampleNvidiaSmiGpus, type GpuMetric } from "./nvidiaSmiProbe.js";
import { env } from "./env.js";
import { toErrMessage } from "./errorMessage.js";
import {
  effectiveLmPollIntervalMs,
  effectiveMetricsJsonMaxChars,
  getTelemetrySamplingConfig,
  LM_MODELS_CATALOG_POLL_FLOOR_MS,
} from "./effectiveTelemetry.js";
import { getDb, insertMetricSample, insertEvent, pruneOldSamples, rollupDay } from "./db/index.js";
import { lmsLsJson, lmsPsJson } from "./lmsRunner.js";
import { dedupeLoadedModelKeys } from "./lmsCatalogLoadedKeys.js";
import { fetchLmStudioV0ModelsRaw } from "./lmStudioV0Models.js";
import { isAppleSiliconHost, sampleAppleSiliconPowermetrics } from "./appleSiliconMetrics.js";
import { sampleMacmonMetrics, emptyMacmonHardware } from "./macmonMetrics.js";
import { sampleDarwinBatteryFlowFromIoreg } from "./darwinBatteryPower.js";
import { sampleDarwinIsmcFanRpmMax } from "./ismcFan.js";
import { sampleDarwinPowermetricsFanRpmMax } from "./powermetricsFan.js";
import { dedupePsLoadedKeys } from "./psLoadedDedupe.js";
import { readGpuVramBytesFromController, sampleDarwinAgxGpuMemoryFromIoreg } from "./gpuMemoryProbe.js";
import { pickHostMemUsedBytes } from "./hostMemUsedBytes.js";

let lastNet: { ts: number; rx: number; tx: number } | null = null;
let lastRollupDay: string | null = null;

let samplerLog: FastifyBaseLogger | undefined;

export function setSamplerLogger(log: FastifyBaseLogger): void {
  samplerLog = log.child({ mod: "sampler" });
}

type LmSamplerCache = {
  ts: number;
  /** Last successful or attempted `GET /api/v0/models` (for catalog spacing + `lm_api_ok`). */
  lastModelsPollTs: number;
  psJson: string;
  lsJson: string;
  modelsJson: string;
  lmApiOk: boolean;
  psParsed: unknown | null;
  loaded: ReturnType<typeof extractLoadedModelsFromPs>;
};

let lmSamplerCache: LmSamplerCache | null = null;

export function getSamplerLmHealth(): {
  lastLmPollTs: number | null;
  lmPollIntervalMs: number;
  lmApiOkLastPoll: boolean | null;
} {
  const interval = effectiveLmPollIntervalMs();
  if (!lmSamplerCache) {
    return { lastLmPollTs: null, lmPollIntervalMs: interval, lmApiOkLastPoll: null };
  }
  return {
    lastLmPollTs: lmSamplerCache.ts,
    lmPollIntervalMs: interval,
    lmApiOkLastPoll: lmSamplerCache.lmApiOk,
  };
}

function pickDiskPath(): string {
  if (env.DISK_CHECK_PATH) return path.normalize(env.DISK_CHECK_PATH);
  /** APFS data volume: free space on `/` is often misleading on macOS. */
  if (process.platform === "darwin") {
    try {
      if (fs.existsSync("/System/Volumes/Data")) {
        return path.normalize("/System/Volumes/Data");
      }
    } catch {
      /* ignore */
    }
    return "/";
  }
  if (process.platform === "win32") {
    const sysDrive = process.env.SystemDrive?.trim();
    if (sysDrive) return path.win32.parse(`${sysDrive}\\`).root;
    try {
      const root = path.win32.parse(os.homedir()).root;
      if (root) return root;
    } catch {
      /* ignore */
    }
    return "C:\\";
  }
  return "/";
}

function diskMountMatches(mount: string, diskPath: string): boolean {
  if (!mount) return false;
  const norm = (s: string) => {
    let x = s.trim();
    if (process.platform === "win32") x = x.toLowerCase().replace(/\//g, "\\");
    if (x.length > 1) x = x.replace(/[\\/]+$/, "");
    return x;
  };
  const m = norm(mount);
  const p = norm(diskPath);
  if (!m || !p) return false;
  return m === p || m.startsWith(`${p}\\`) || m.startsWith(`${p}/`);
}

/** Skip loopback/tunnel/bridge stats so host throughput matches “real” NICs (esp. macOS). */
function includeNetworkIface(iface: string): boolean {
  const n = iface.trim().toLowerCase();
  if (!n || n === "lo") return false;
  if (n.startsWith("lo") && !n.startsWith("local area")) return false;
  const drop = [
    "utun",
    "awdl",
    "llw",
    "bridge",
    "gif",
    "stf",
    "vmenet",
    "docker",
    "wpan",
    "loopback",
    "teredo",
    "isatap",
  ];
  if (drop.some((p) => n.startsWith(p))) return false;
  if (n.includes("docker")) return false;
  return true;
}

function truncateStoredJson(text: string): string {
  const max = effectiveMetricsJsonMaxChars();
  if (text.length <= max) return text;
  const marker = "\n...<truncated>";
  const sliceLen = Math.max(0, max - marker.length);
  return text.slice(0, sliceLen) + marker;
}

/** Subset of `si.cpu()` fields used for hybrid P/E split (not all @types export these). */
type SiCpuStatic = {
  performanceCores?: number;
  efficiencyCores?: number;
};

type SiCpuLoad = { load?: number };

/**
 * Hybrid P/E split: uses `performanceCores` from CPU static data when present
 * (Apple Silicon, Intel hybrid) and assumes `currentLoad().cpus` is ordered with
 * performance logical CPUs first — matching sysctl / kernel ordering on macOS.
 */
function splitPeCpuLoad(
  cpu: SiCpuStatic,
  cpus: SiCpuLoad[]
): { perf: number | null; eff: number | null } {
  const n = cpus.length;
  if (n === 0) return { perf: null, eff: null };
  const avg = (slice: SiCpuLoad[]) =>
    slice.reduce((s, c) => s + (typeof c.load === "number" && !Number.isNaN(c.load) ? c.load : 0), 0) /
    Math.max(1, slice.length);

  const pc = cpu.performanceCores;
  const ec = cpu.efficiencyCores;

  if (typeof pc === "number" && pc > 0 && pc < n) {
    const perfSlice = cpus.slice(0, pc);
    const effSlice = cpus.slice(pc);
    if (effSlice.length > 0) return { perf: avg(perfSlice), eff: avg(effSlice) };
    return { perf: avg(perfSlice), eff: null };
  }

  if (typeof pc === "number" && typeof ec === "number" && pc > 0 && ec > 0 && pc + ec === n) {
    return { perf: avg(cpus.slice(0, pc)), eff: avg(cpus.slice(pc)) };
  }

  return { perf: null, eff: null };
}

/** Best-effort parse of `lms ps --json` into loaded model identifiers. When `ls` is `lms ls --json`, matches client Models tab dedupe. */
export function extractLoadedModelsFromPs(
  ps: unknown,
  ls?: unknown | null,
): {
  active_models_json: string;
  primary_loaded_model: string | null;
  loaded_model_count: number;
} {
  const keys: string[] = [];
  const add = (s: unknown) => {
    if (typeof s === "string" && s.trim()) keys.push(s.trim());
  };

  const walk = (node: unknown, depth = 0): void => {
    if (depth > 12 || node == null) return;
    if (typeof node === "string") {
      add(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const x of node) walk(x, depth + 1);
      return;
    }
    if (typeof node === "object") {
      const o = node as Record<string, unknown>;
      add(o.modelKey);
      add(o.path);
      add(o.model);
      if (o.models) walk(o.models, depth + 1);
      if (o.data) walk(o.data, depth + 1);
      if (o.instances) walk(o.instances, depth + 1);
      if (o.loaded) walk(o.loaded, depth + 1);
      if (o.items) walk(o.items, depth + 1);
    }
  };

  walk(ps);
  const unique = [...new Set(keys.map((s) => s.trim()).filter(Boolean))].slice(0, 64);
  const merged =
    ls != null && ls !== undefined ? dedupeLoadedModelKeys(unique, ls) : dedupePsLoadedKeys(unique);
  return {
    active_models_json: JSON.stringify(merged),
    primary_loaded_model: merged[0] ?? null,
    loaded_model_count: merged.length,
  };
}

function readGpuPowerW(c: Record<string, unknown>): number | null {
  for (const key of ["powerDraw", "powerUsage", "powerMax", "powerLimit", "power"]) {
    const v = c[key];
    if (typeof v === "number" && !Number.isNaN(v) && v >= 0) return v;
  }
  return null;
}

function controllerTelemetryScore(c: Record<string, unknown>): number {
  let s = 0;
  const u = c.utilizationGpu;
  if (typeof u === "number" && !Number.isNaN(u)) s += 3;
  const fan = c.fanSpeed;
  if (typeof fan === "number" && !Number.isNaN(fan)) s += 2;
  if (readGpuPowerW(c) != null) s += 2;
  const vr = readGpuVramBytesFromController(c);
  if (vr.usedBytes != null) s += 2;
  if (vr.totalBytes != null) s += 1;
  const vendor = String(c.vendor ?? "").toLowerCase();
  if (vendor.includes("apple")) s += 1;
  return s;
}

/** Prefer controller with the most telemetry (multi-GPU / eGPU). */
function pickPrimaryGpuControllerIndex(controllers: unknown[]): number {
  if (!controllers.length) return 0;
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < controllers.length; i++) {
    const c = controllers[i] as unknown as Record<string, unknown>;
    const sc = controllerTelemetryScore(c);
    if (sc > bestScore) {
      bestScore = sc;
      best = i;
    }
  }
  return best;
}

/** Heuristic: fan drivers report RPM (~thousands), PWM (~0–100), or an ambiguous middle range. */
function inferFanUnit(value: number | null): string | null {
  if (value == null) return null;
  if (value > 500) return "rpm";
  if (value <= 100) return "percent";
  return "ambiguous";
}

const emptyLoaded = (): ReturnType<typeof extractLoadedModelsFromPs> => ({
  active_models_json: "[]",
  primary_loaded_model: null,
  loaded_model_count: 0,
});

export async function collectSample(): Promise<void> {
  const db = getDb();
  const diskPath = pickDiskPath();
  const telem = getTelemetrySamplingConfig();

  const [load, mem, fsSizes, netStats, graphics, cpuStatic, asPmRaw, mmRaw, nvidiaGpus] =
    await Promise.all([
      si.currentLoad(),
      si.mem(),
      si.fsSize(),
      si.networkStats(),
      si.graphics().catch(() => null),
      si.cpu().catch(() => null),
      sampleAppleSiliconPowermetrics(telem),
      sampleMacmonMetrics(telem),
      process.platform === "darwin"
        ? Promise.resolve([] as Awaited<ReturnType<typeof sampleNvidiaSmiGpus>>)
        : sampleNvidiaSmiGpus().catch(() => []),
    ]);
  const asPm = asPmRaw ?? {
    power_platform_watts: null,
    power_cpu_watts: null,
    power_gpu_watts: null,
    gpu_util: null,
  };
  const mm = mmRaw ?? emptyMacmonHardware();

  const cpuPercent =
    typeof load.currentLoad === "number" && !Number.isNaN(load.currentLoad)
      ? load.currentLoad
      : null;

  const pe =
    cpuStatic && load.cpus?.length
      ? splitPeCpuLoad(cpuStatic as SiCpuStatic, load.cpus as SiCpuLoad[])
      : { perf: null, eff: null };

  let diskFree: number | null = null;
  let diskTotal: number | null = null;
  const match = fsSizes.find((f) => diskMountMatches(String(f.mount ?? ""), diskPath));
  const fsRow = match ?? fsSizes[0] ?? null;
  if (fsRow) {
    diskFree = fsRow.available ?? null;
    if (typeof fsRow.size === "number" && Number.isFinite(fsRow.size) && fsRow.size > 0) {
      diskTotal = Math.round(fsRow.size);
    }
  }

  const now = Date.now();
  let rxBps: number | null = null;
  let txBps: number | null = null;
  let totalRx = 0;
  let totalTx = 0;
  for (const row of netStats) {
    const name = typeof (row as { iface?: string }).iface === "string" ? (row as { iface: string }).iface : "";
    if (!includeNetworkIface(name)) continue;
    totalRx += row.rx_bytes ?? 0;
    totalTx += row.tx_bytes ?? 0;
  }
  if (lastNet) {
    const dt = (now - lastNet.ts) / 1000;
    if (dt > 0) {
      rxBps = Math.max(0, (totalRx - lastNet.rx) / dt);
      txBps = Math.max(0, (totalTx - lastNet.tx) / dt);
    }
  }
  lastNet = { ts: now, rx: totalRx, tx: totalTx };

  let gpuUtil: number | null = null;
  let gpuFanSpeed: number | null = null;
  let gpuFanUnit: string | null = null;
  let powerGpuW: number | null = null;
  let gpuControllersJson: string | null = null;
  let gpuMemUsedBytes: number | null = null;
  let gpuMemTotalBytes: number | null = null;
  let gpus: GpuMetric[] = [];

  if (graphics?.controllers?.length) {
    const controllers = graphics.controllers;
    const gi = pickPrimaryGpuControllerIndex(controllers);
    const summaries: Record<string, unknown>[] = [];
    for (let ci = 0; ci < controllers.length; ci++) {
      const c = controllers[ci] as unknown as Record<string, unknown>;
      const u = c.utilizationGpu;
      const fan = c.fanSpeed;
      const temp = c.temperatureGpu;
      const util = typeof u === "number" && !Number.isNaN(u) ? u : null;
      const fanVal = typeof fan === "number" && !Number.isNaN(fan) ? fan : null;
      const pw = readGpuPowerW(c);
      const memU = c.memoryUsed;
      const memT = c.memoryTotal;
      const memF = c.memoryFree;
      const vramMb = c.vram;
      const vr = readGpuVramBytesFromController(c);
      summaries.push({
        vendor: c.vendor,
        model: c.model,
        utilizationGpu: util,
        fanSpeed: fanVal,
        powerWatts: pw,
        memoryUsedMiB: typeof memU === "number" && !Number.isNaN(memU) ? memU : null,
        memoryTotalMiB: typeof memT === "number" && !Number.isNaN(memT) ? memT : null,
        memoryFreeMiB: typeof memF === "number" && !Number.isNaN(memF) ? memF : null,
        vramMb: typeof vramMb === "number" && !Number.isNaN(vramMb) ? vramMb : null,
      });
      gpus.push({
        index: ci,
        name: typeof c.model === "string" && c.model.trim() ? c.model.trim() : `GPU ${ci}`,
        vendor: typeof c.vendor === "string" && c.vendor.trim() ? c.vendor.trim() : "GPU",
        uuid: null,
        source: "systeminformation",
        memoryUsedBytes: vr.usedBytes,
        memoryTotalBytes: vr.totalBytes,
        utilizationGpu: util,
        temperatureC: typeof temp === "number" && !Number.isNaN(temp) ? temp : null,
        powerWatts: pw,
        powerLimitWatts: null,
        clocksSmMhz: null,
        clocksMemMhz: null,
        fanPercent: fanVal,
      });
    }
    gpuControllersJson = JSON.stringify(summaries);
    const c0 = controllers[gi] as unknown as Record<string, unknown>;
    const u = c0.utilizationGpu;
    /** Apple Silicon: `utilizationGpu` / `fanSpeed` from node drivers are often unrelated to IOReport (macmon) / SMC RPM. */
    if (typeof u === "number" && !Number.isNaN(u) && !isAppleSiliconHost()) gpuUtil = u;
    const fan = c0.fanSpeed;
    if (typeof fan === "number" && !Number.isNaN(fan) && !isAppleSiliconHost()) {
      gpuFanSpeed = fan;
      gpuFanUnit = inferFanUnit(fan);
    }
    powerGpuW = readGpuPowerW(c0);
    const vram = readGpuVramBytesFromController(c0);
    gpuMemUsedBytes = vram.usedBytes;
    gpuMemTotalBytes = vram.totalBytes;
  }

  /** Windows/Linux NVIDIA: nvidia-smi is authoritative for per-GPU telemetry. */
  if (nvidiaGpus.length > 0) {
    gpus = nvidiaGpus.map((g) => ({ ...g, source: "nvidia-smi" as const }));
    const primary = gpus[0]!;
    gpuUtil = primary.utilizationGpu;
    if (primary.fanPercent != null) {
      gpuFanSpeed = primary.fanPercent;
      gpuFanUnit = "percent";
    }
    powerGpuW =
      gpus.reduce((s, g) => s + (g.powerWatts ?? 0), 0) > 0
        ? gpus.reduce((s, g) => s + (g.powerWatts ?? 0), 0)
        : null;
    gpuMemUsedBytes = gpus.some((g) => g.memoryUsedBytes != null)
      ? gpus.reduce((s, g) => s + (g.memoryUsedBytes ?? 0), 0)
      : null;
    gpuMemTotalBytes = gpus.some((g) => g.memoryTotalBytes != null)
      ? gpus.reduce((s, g) => s + (g.memoryTotalBytes ?? 0), 0)
      : null;
    gpuControllersJson = JSON.stringify(
      gpus.map((g) => ({
        vendor: g.vendor,
        model: g.name,
        utilizationGpu: g.utilizationGpu,
        fanSpeed: g.fanPercent,
        powerWatts: g.powerWatts,
        powerLimitWatts: g.powerLimitWatts,
        memoryUsedMiB: g.memoryUsedBytes != null ? g.memoryUsedBytes / (1024 * 1024) : null,
        memoryTotalMiB: g.memoryTotalBytes != null ? g.memoryTotalBytes / (1024 * 1024) : null,
      })),
    );
  }

  // On Apple Silicon the controller list describes the iGPU; keep flat fields
  // overridden by macmon/IORegistry below and avoid reporting it as a discrete GPU.
  if (isAppleSiliconHost()) {
    gpus = [];
  }

  if (process.platform === "darwin" && isAppleSiliconHost()) {
    const agx = await sampleDarwinAgxGpuMemoryFromIoreg();
    /** Unified memory: IORegistry "Alloc system memory" shrinks when apps release GPU memory; total VRAM cap should stay the physical pool (system RAM). */
    const unifiedRamBytes =
      typeof mem.total === "number" && Number.isFinite(mem.total) && mem.total > 0
        ? Math.round(mem.total)
        : null;
    if (agx.usedBytes != null) gpuMemUsedBytes = agx.usedBytes;
    if (unifiedRamBytes != null) {
      gpuMemTotalBytes = unifiedRamBytes;
    } else if (agx.totalBytes != null && agx.totalBytes > 0) {
      gpuMemTotalBytes = agx.totalBytes;
    }
    if (
      gpuMemUsedBytes != null &&
      gpuMemTotalBytes != null &&
      gpuMemUsedBytes > gpuMemTotalBytes
    ) {
      gpuMemUsedBytes = gpuMemTotalBytes;
    }
  }

  if (asPm.gpu_util != null) gpuUtil = asPm.gpu_util;
  if (asPm.power_gpu_watts != null) powerGpuW = asPm.power_gpu_watts;

  let powerPlatformW: number | null = null;
  let powerCpuW: number | null = null;
  if (asPm.power_platform_watts != null) powerPlatformW = asPm.power_platform_watts;
  if (asPm.power_cpu_watts != null) powerCpuW = asPm.power_cpu_watts;

  let hwCpuTempC: number | null = null;
  let hwGpuTempC: number | null = null;

  if (mm.gpu_util != null) gpuUtil = mm.gpu_util;
  if (mm.power_gpu_watts != null) powerGpuW = mm.power_gpu_watts;
  if (mm.power_cpu_watts != null) powerCpuW = mm.power_cpu_watts;
  if (mm.power_platform_watts != null) powerPlatformW = mm.power_platform_watts;
  if (mm.hw_cpu_temp_c != null) hwCpuTempC = mm.hw_cpu_temp_c;
  if (mm.hw_gpu_temp_c != null) hwGpuTempC = mm.hw_gpu_temp_c;

  let battPowerInW: number | null = null;
  let battPowerOutW: number | null = null;
  if (process.platform === "darwin") {
    try {
      const raw = await sampleDarwinBatteryFlowFromIoreg();
      const flow = raw && typeof raw === "object" ? raw : null;
      if (flow) {
        battPowerInW = flow.batt_power_in_w ?? null;
        battPowerOutW = flow.batt_power_out_w ?? null;
      }
    } catch {
      /* ignore */
    }
  }

  if (process.platform === "darwin" && isAppleSiliconHost() && gpuFanSpeed == null) {
    let rpm: number | null = null;
    if (telem.lmDashIsmc !== "off") {
      try {
        const raw = await sampleDarwinIsmcFanRpmMax(telem);
        if (typeof raw === "number" && Number.isFinite(raw)) rpm = raw;
      } catch {
        /* ignore */
      }
    }
    if (rpm == null && telem.lmDashPowermetricsFan !== "off") {
      try {
        const raw = await sampleDarwinPowermetricsFanRpmMax(telem);
        if (typeof raw === "number" && Number.isFinite(raw)) rpm = raw;
      } catch {
        /* ignore */
      }
    }
    if (rpm != null) {
      gpuFanSpeed = rpm;
      gpuFanUnit = "rpm";
    }
  }

  const totalVramUsedBytes =
    gpus.length > 0
      ? gpus.some((g) => g.memoryUsedBytes != null)
        ? gpus.reduce((s, g) => s + (g.memoryUsedBytes ?? 0), 0)
        : null
      : gpuMemUsedBytes;
  const totalVramTotalBytes =
    gpus.length > 0
      ? gpus.some((g) => g.memoryTotalBytes != null)
        ? gpus.reduce((s, g) => s + (g.memoryTotalBytes ?? 0), 0)
        : null
      : gpuMemTotalBytes;
  const totalPowerWatts =
    gpus.length > 0
      ? gpus.some((g) => g.powerWatts != null)
        ? gpus.reduce((s, g) => s + (g.powerWatts ?? 0), 0)
        : powerGpuW
      : powerGpuW;
  const gpuTemps = gpus
    .map((g) => g.temperatureC)
    .filter((t): t is number => t != null && Number.isFinite(t));
  const avgGpuTempC =
    gpuTemps.length > 0
      ? gpuTemps.reduce((s, t) => s + t, 0) / gpuTemps.length
      : hwGpuTempC;
  if (hwGpuTempC == null && avgGpuTempC != null) hwGpuTempC = avgGpuTempC;

  const pollEvery = effectiveLmPollIntervalMs();
  const recoverLm = lmSamplerCache != null && lmSamplerCache.lmApiOk === false;
  const shouldPollLm =
    lmSamplerCache == null || now - lmSamplerCache.ts >= pollEvery || recoverLm;

  const shouldFetchModels =
    lmSamplerCache == null ||
    recoverLm ||
    now - lmSamplerCache.lastModelsPollTs >= LM_MODELS_CATALOG_POLL_FLOOR_MS;

  let psJson: string;
  let lsJson: string;
  let psParsed: unknown | null;
  let modelsJson: string;
  let lmOk: boolean;
  let loaded: ReturnType<typeof extractLoadedModelsFromPs>;

  if (shouldPollLm) {
    const psResultPromise = lmsPsJson({ bypassCache: true })
      .then((ps) => ({ ok: true as const, ps }))
      .catch((e: unknown) => ({
        ok: false as const,
        err: toErrMessage(e),
      }));

    const lsResultPromise = lmsLsJson()
      .then((ls) => ({ ok: true as const, ls }))
      .catch((e: unknown) => ({
        ok: false as const,
        err: toErrMessage(e),
      }));

    const lmPromise = shouldFetchModels
      ? fetchLmStudioV0ModelsRaw()
      : Promise.resolve({
          ok: lmSamplerCache!.lmApiOk,
          text: lmSamplerCache!.modelsJson,
        });

    const [psResult, lsResult, lm] = await Promise.all([psResultPromise, lsResultPromise, lmPromise]);

    if (psResult.ok) {
      psParsed = psResult.ps;
      psJson = JSON.stringify(psResult.ps);
    } else {
      psParsed = null;
      insertEvent(db, "lms_error", { step: "ps", message: psResult.err });
      psJson = JSON.stringify({ error: psResult.err });
    }

    if (shouldFetchModels) {
      lmOk = lm.ok;
      modelsJson = lm.ok ? lm.text : JSON.stringify({ error: lm.text });
      if (!lm.ok) {
        insertEvent(db, "http_error", {
          url: `${env.LM_BASE_URL}/api/v0/models`,
          body: lm.text.slice(0, 2000),
        });
      }
    } else {
      lmOk = lmSamplerCache!.lmApiOk;
      modelsJson = lmSamplerCache!.modelsJson;
    }

    const lsParsed = lsResult.ok ? lsResult.ls : null;
    if (lsResult.ok) {
      lsJson = JSON.stringify(lsResult.ls);
    } else {
      insertEvent(db, "lms_error", { step: "ls", message: lsResult.err });
      lsJson = JSON.stringify({ error: lsResult.err });
    }

    loaded =
      psParsed != null ? extractLoadedModelsFromPs(psParsed, lsParsed) : emptyLoaded();

    const ts = Date.now();
    lmSamplerCache = {
      ts,
      lastModelsPollTs: shouldFetchModels ? ts : lmSamplerCache!.lastModelsPollTs,
      psJson: truncateStoredJson(psJson),
      lsJson: truncateStoredJson(lsJson),
      modelsJson: truncateStoredJson(modelsJson),
      lmApiOk: lmOk,
      psParsed,
      loaded,
    };
    psJson = lmSamplerCache.psJson;
    lsJson = lmSamplerCache.lsJson;
    modelsJson = lmSamplerCache.modelsJson;
  } else {
    psParsed = lmSamplerCache!.psParsed;
    psJson = lmSamplerCache!.psJson;
    lsJson = lmSamplerCache!.lsJson;
    modelsJson = lmSamplerCache!.modelsJson;
    lmOk = lmSamplerCache!.lmApiOk;
    loaded = lmSamplerCache!.loaded;
  }

  insertMetricSample(db, {
    cpu_percent: cpuPercent,
    cpu_perf_percent: pe.perf,
    cpu_eff_percent: pe.eff,
    mem_used_bytes: pickHostMemUsedBytes(mem),
    mem_total_bytes: mem.total ?? null,
    disk_free_bytes: diskFree,
    disk_total_bytes: diskTotal,
    disk_path: diskPath,
    net_rx_bps: rxBps,
    net_tx_bps: txBps,
    gpu_util: gpuUtil,
    gpu_fan_speed: gpuFanSpeed,
    gpu_fan_unit: gpuFanUnit,
    power_platform_watts: powerPlatformW,
    power_cpu_watts: powerCpuW,
    power_gpu_watts: powerGpuW,
    active_models_json: loaded.active_models_json,
    primary_loaded_model: loaded.primary_loaded_model,
    loaded_model_count: loaded.loaded_model_count,
    gpu_controllers_json: gpuControllersJson,
    hw_cpu_temp_c: hwCpuTempC,
    hw_gpu_temp_c: hwGpuTempC,
    gpu_mem_used_bytes: gpuMemUsedBytes,
    gpu_mem_total_bytes: gpuMemTotalBytes,
    gpus_json: gpus.length > 0 ? JSON.stringify(gpus) : null,
    gpu_count: gpus.length > 0 ? gpus.length : null,
    total_gpu_vram_used_bytes: totalVramUsedBytes,
    total_gpu_vram_total_bytes: totalVramTotalBytes,
    total_gpu_power_watts: totalPowerWatts,
    avg_gpu_temp_c: avgGpuTempC,
    batt_power_in_w: battPowerInW,
    batt_power_out_w: battPowerOutW,
    ps_json: psJson,
    ls_json: lsJson,
    models_json: modelsJson,
    lm_api_ok: lmOk,
  });

  const retentionMs = telem.metricsRetentionDays * 86_400_000;
  if (Math.random() < 0.05) {
    setImmediate(() => {
      try {
        pruneOldSamples(getDb(), retentionMs);
      } catch {
        /* best-effort maintenance */
      }
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  if (lastRollupDay !== today) {
    const y = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    lastRollupDay = today;
    setImmediate(() => {
      try {
        rollupDay(getDb(), y);
      } catch {
        /* ignore */
      }
    });
  }
}

const samplerLoopState = {
  timer: null as ReturnType<typeof setTimeout> | null,
  stopped: false,
};

export function stopSampler(): void {
  samplerLoopState.stopped = true;
  if (samplerLoopState.timer) {
    clearTimeout(samplerLoopState.timer);
    samplerLoopState.timer = null;
  }
}

/** Schedules `collectSample` on a dynamic interval read from prefs/env after each tick. */
export function startSampler(): void {
  samplerLoopState.stopped = false;
  const tick = async () => {
    if (samplerLoopState.stopped) return;
    try {
      await collectSample();
    } catch (err) {
      if (samplerLog) samplerLog.error({ err }, "sampler tick failed");
      else console.error("sampler error", err);
    }
    if (samplerLoopState.stopped) return;
    const ms = getTelemetrySamplingConfig().sampleIntervalMs;
    samplerLoopState.timer = setTimeout(() => void tick(), ms);
  };
  void tick();
}
