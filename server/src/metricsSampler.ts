import si from "systeminformation";
import fs from "node:fs";
import path from "node:path";
import { env } from "./env.js";
import { getDb, insertMetricSample, insertEvent, pruneOldSamples, rollupDay } from "./db/index.js";
import { lmsPsJson } from "./lmsRunner.js";

let lastNet: { ts: number; rx: number; tx: number } | null = null;
let lastRollupDay: string | null = null;

async function fetchLmModelsJson(): Promise<{ ok: boolean; text: string }> {
  const url = new URL("/api/v0/models", env.LM_BASE_URL).toString();
  const headers: Record<string, string> = {};
  if (env.LM_API_TOKEN) {
    headers.Authorization = `Bearer ${env.LM_API_TOKEN}`;
  }
  try {
    const res = await fetch(url, { headers });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, text };
    }
    return { ok: true, text };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, text: msg };
  }
}

function pickDiskPath(): string {
  if (env.DISK_CHECK_PATH) return pathNormalize(env.DISK_CHECK_PATH);
  return "/";
}

function pathNormalize(p: string): string {
  return p;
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

/** Best-effort parse of `lms ps --json` into loaded model identifiers. */
export function extractLoadedModelsFromPs(ps: unknown): {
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
      add(o.id);
      add(o.name);
      add(o.model);
      if (o.models) walk(o.models, depth + 1);
      if (o.data) walk(o.data, depth + 1);
      if (o.instances) walk(o.instances, depth + 1);
      if (o.loaded) walk(o.loaded, depth + 1);
      if (o.items) walk(o.items, depth + 1);
    }
  };

  walk(ps);
  const uniq = [...new Set(keys)].slice(0, 64);
  return {
    active_models_json: JSON.stringify(uniq),
    primary_loaded_model: uniq[0] ?? null,
    loaded_model_count: uniq.length,
  };
}

function readGpuPowerW(c: Record<string, unknown>): number | null {
  for (const key of ["powerDraw", "powerUsage", "powerMax", "powerLimit", "power"]) {
    const v = c[key];
    if (typeof v === "number" && !Number.isNaN(v) && v >= 0) return v;
  }
  return null;
}

function inferFanUnit(value: number | null): string | null {
  if (value == null) return null;
  if (value > 500) return "rpm";
  if (value <= 100) return "percent";
  return "unknown";
}

type FileHwPower = {
  power_system_watts?: number | null;
  power_cpu_watts?: number | null;
  power_gpu_watts?: number | null;
};

function readOptionalHwMetricsFile(): FileHwPower {
  const rawPath = env.LM_DASH_HW_METRICS_FILE?.trim();
  if (!rawPath) return {};
  try {
    const abs = path.isAbsolute(rawPath) ? rawPath : path.resolve(process.cwd(), rawPath);
    const j = JSON.parse(fs.readFileSync(abs, "utf8")) as Record<string, unknown>;
    const num = (k: string): number | null => {
      const v = j[k];
      if (typeof v === "number" && !Number.isNaN(v) && v >= 0) return v;
      return null;
    };
    return {
      power_system_watts: num("power_system_watts"),
      power_cpu_watts: num("power_cpu_watts"),
      power_gpu_watts: num("power_gpu_watts"),
    };
  } catch {
    return {};
  }
}

export async function collectSample(): Promise<void> {
  const db = getDb();
  const diskPath = pickDiskPath();

  const [load, mem, fsSizes, netStats, graphics, cpuStatic, battery] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.networkStats(),
    si.graphics().catch(() => null),
    si.cpu().catch(() => null),
    si.battery().catch(() => null),
  ]);

  const cpuPercent =
    typeof load.currentLoad === "number" && !Number.isNaN(load.currentLoad)
      ? load.currentLoad
      : null;

  const pe =
    cpuStatic && load.cpus?.length
      ? splitPeCpuLoad(cpuStatic as SiCpuStatic, load.cpus as SiCpuLoad[])
      : { perf: null, eff: null };

  let diskFree: number | null = null;
  const match = fsSizes.find(
    (f) => f.mount === diskPath || f.mount.startsWith(diskPath)
  );
  if (match) {
    diskFree = match.available ?? null;
  } else if (fsSizes[0]) {
    diskFree = fsSizes[0].available ?? null;
  }

  const now = Date.now();
  let rxBps: number | null = null;
  let txBps: number | null = null;
  let totalRx = 0;
  let totalTx = 0;
  for (const iface of netStats) {
    totalRx += iface.rx_bytes ?? 0;
    totalTx += iface.tx_bytes ?? 0;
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
  let gpuFanRpm: number | null = null;
  let gpuFanUnit: string | null = null;
  let powerGpuW: number | null = null;
  let gpuControllersJson: string | null = null;

  if (graphics?.controllers?.length) {
    const summaries: Record<string, unknown>[] = [];
    for (const raw of graphics.controllers) {
      const c = raw as unknown as Record<string, unknown>;
      const u = c.utilizationGpu;
      const fan = c.fanSpeed;
      const util = typeof u === "number" && !Number.isNaN(u) ? u : null;
      const fanVal = typeof fan === "number" && !Number.isNaN(fan) ? fan : null;
      const pw = readGpuPowerW(c);
      summaries.push({
        vendor: c.vendor,
        model: c.model,
        utilizationGpu: util,
        fanSpeed: fanVal,
        powerWatts: pw,
      });
    }
    gpuControllersJson = JSON.stringify(summaries);
    const c0 = graphics.controllers[0] as unknown as Record<string, unknown>;
    const u = c0.utilizationGpu;
    if (typeof u === "number" && !Number.isNaN(u)) gpuUtil = u;
    const fan = c0.fanSpeed;
    if (typeof fan === "number" && !Number.isNaN(fan)) {
      gpuFanRpm = fan;
      gpuFanUnit = inferFanUnit(fan);
    }
    powerGpuW = readGpuPowerW(c0);
  }

  let powerSystemW: number | null = null;
  let powerCpuW: number | null = null;
  if (battery && typeof battery === "object") {
    const b = battery as unknown as Record<string, unknown>;
    const rate = b.rate;
    if (typeof rate === "number" && !Number.isNaN(rate)) {
      powerSystemW = Math.abs(rate);
    }
  }

  const fileHw = readOptionalHwMetricsFile();
  if (powerSystemW == null && fileHw.power_system_watts != null) powerSystemW = fileHw.power_system_watts;
  if (powerCpuW == null && fileHw.power_cpu_watts != null) powerCpuW = fileHw.power_cpu_watts;
  if (powerGpuW == null && fileHw.power_gpu_watts != null) powerGpuW = fileHw.power_gpu_watts;

  let psJson: string | null = null;
  let psParsed: unknown = null;
  try {
    const ps = await lmsPsJson();
    psParsed = ps;
    psJson = JSON.stringify(ps);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    insertEvent(db, "lms_error", { step: "ps", message: msg });
    psJson = JSON.stringify({ error: msg });
  }

  const loaded =
    psParsed != null ? extractLoadedModelsFromPs(psParsed) : {
      active_models_json: "[]",
      primary_loaded_model: null,
      loaded_model_count: 0,
    };

  const lm = await fetchLmModelsJson();
  if (!lm.ok) {
    insertEvent(db, "http_error", {
      url: `${env.LM_BASE_URL}/api/v0/models`,
      body: lm.text.slice(0, 2000),
    });
  }

  insertMetricSample(db, {
    cpu_percent: cpuPercent,
    cpu_perf_percent: pe.perf,
    cpu_eff_percent: pe.eff,
    mem_used_bytes: mem.active ?? mem.used ?? null,
    mem_total_bytes: mem.total ?? null,
    disk_free_bytes: diskFree,
    disk_path: diskPath,
    net_rx_bps: rxBps,
    net_tx_bps: txBps,
    gpu_util: gpuUtil,
    gpu_fan_rpm: gpuFanRpm,
    gpu_fan_unit: gpuFanUnit,
    power_system_watts: powerSystemW,
    power_cpu_watts: powerCpuW,
    power_gpu_watts: powerGpuW,
    active_models_json: loaded.active_models_json,
    primary_loaded_model: loaded.primary_loaded_model,
    loaded_model_count: loaded.loaded_model_count,
    gpu_controllers_json: gpuControllersJson,
    ps_json: psJson,
    models_json: lm.ok ? lm.text : JSON.stringify({ error: lm.text }),
    lm_api_ok: lm.ok,
  });

  const retentionMs = env.METRICS_RETENTION_DAYS * 86_400_000;
  if (Math.random() < 0.05) {
    pruneOldSamples(db, retentionMs);
  }

  const today = new Date().toISOString().slice(0, 10);
  if (lastRollupDay !== today) {
    const y = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
    try {
      rollupDay(db, y);
    } catch {
      /* ignore */
    }
    lastRollupDay = today;
  }
}

export function startSampler(): NodeJS.Timeout {
  const interval = setInterval(() => {
    void collectSample().catch((err) => {
      console.error("sampler error", err);
    });
  }, env.SAMPLE_INTERVAL_MS);
  void collectSample().catch((err) => console.error("initial sample", err));
  return interval;
}
