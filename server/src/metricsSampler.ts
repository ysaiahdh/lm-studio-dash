import si from "systeminformation";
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

export async function collectSample(): Promise<void> {
  const db = getDb();
  const diskPath = pickDiskPath();

  const [load, mem, fsSizes, netStats, graphics] = await Promise.all([
    si.currentLoad(),
    si.mem(),
    si.fsSize(),
    si.networkStats(),
    si.graphics().catch(() => null),
  ]);

  const cpuPercent =
    typeof load.currentLoad === "number" && !Number.isNaN(load.currentLoad)
      ? load.currentLoad
      : null;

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
  if (graphics?.controllers?.length) {
    const c = graphics.controllers[0];
    const u = c.utilizationGpu;
    if (typeof u === "number" && !Number.isNaN(u)) gpuUtil = u;
  }

  let psJson: string | null = null;
  try {
    const ps = await lmsPsJson();
    psJson = JSON.stringify(ps);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    insertEvent(db, "lms_error", { step: "ps", message: msg });
    psJson = JSON.stringify({ error: msg });
  }

  const lm = await fetchLmModelsJson();
  if (!lm.ok) {
    insertEvent(db, "http_error", {
      url: `${env.LM_BASE_URL}/api/v0/models`,
      body: lm.text.slice(0, 2000),
    });
  }

  insertMetricSample(db, {
    cpu_percent: cpuPercent,
    mem_used_bytes: mem.active ?? mem.used ?? null,
    mem_total_bytes: mem.total ?? null,
    disk_free_bytes: diskFree,
    disk_path: diskPath,
    net_rx_bps: rxBps,
    net_tx_bps: txBps,
    gpu_util: gpuUtil,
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
