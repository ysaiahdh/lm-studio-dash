import type { getDb } from "./db/index.js";

export type ActiveModelStatus = "active" | "idle";

export type ActiveModelInfo = {
  model: string;
  loaded: boolean;
  active: boolean;
  status: ActiveModelStatus;
  quantization: string | null;
  sizeBytes: number | null;
  contextLength: number | null;
  maxContextLength: number | null;
  publisher: string | null;
  architecture: string | null;
  gpu: string | null;
  recentRequests: number;
  recentPromptTokens: number;
  recentCompletionTokens: number;
  tokensPerSecond: number | null;
  avgTtftMs: number | null;
  avgLatencyMs: number | null;
  lastRequestTs: number | null;
  requests24h: number;
  completionTokens24h: number;
};

export type ActiveModelsSnapshot = {
  at: number;
  windowMs: number;
  models: ActiveModelInfo[];
};

type Db = ReturnType<typeof getDb>;
type MetricRow = {
  ts: number;
  active_models_json: string | null;
  ps_json: string | null;
  ls_json: string | null;
  models_json: string | null;
};

const ACTIVE_IDLE_WINDOW_MS = 120_000;
export const ACTIVE_MODELS_RECENT_WINDOW_MS = 15 * 60 * 1000;

function parseJson(raw: string | null | undefined): unknown {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function normKey(s: string): string {
  return s.trim().replace(/\\/g, "/").toLowerCase();
}

function keysMatch(a: string, b: string): boolean {
  const na = normKey(a);
  const nb = normKey(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  return na.endsWith(`/${nb}`) || nb.endsWith(`/${na}`);
}

function parseActiveKeys(raw: string | null | undefined): string[] {
  const p = parseJson(raw);
  if (!Array.isArray(p)) return [];
  return p
    .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
    .map((x) => x.trim())
    .slice(0, 64);
}

function parseByteSize(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
  if (typeof v !== "string" || !v.trim()) return null;
  const m = v.trim().match(/^([\d.,]+)\s*([kmgt]?i?b)?$/i);
  if (!m) return null;
  const n = Number(m[1]!.replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  if (!unit || unit === "b") return n;
  const mult: Record<string, number> = {
    kb: 1000,
    kib: 1024,
    mb: 1000 ** 2,
    mib: 1024 ** 2,
    gb: 1000 ** 3,
    gib: 1024 ** 3,
    tb: 1000 ** 4,
    tib: 1024 ** 4,
  };
  return Math.round(n * (mult[unit] ?? 1));
}

function readString(o: Record<string, unknown>, keys: string[]): string | null {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return null;
}

function readNumber(o: Record<string, unknown>, keys: string[]): number | null {
  for (const k of keys) {
    const v = o[k];
    if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    if (typeof v === "string" && v.trim()) {
      const n = Number(v.replace(/,/g, ""));
      if (Number.isFinite(n) && n > 0) return n;
    }
  }
  return null;
}

function rowIdentifier(o: Record<string, unknown>): string | null {
  return readString(o, ["id", "modelKey", "model_key", "path", "model", "name", "indexedModelIdentifier"]);
}

/** Collect model-like objects from arbitrary `lms ls` / `lms ps` / v0 JSON shapes. */
function collectMetaRows(root: unknown): { key: string; row: Record<string, unknown> }[] {
  const out: { key: string; row: Record<string, unknown> }[] = [];
  const walk = (node: unknown, depth: number): void => {
    if (depth > 12 || node == null) return;
    if (Array.isArray(node)) {
      for (const x of node) walk(x, depth + 1);
      return;
    }
    if (typeof node !== "object") return;
    const o = node as Record<string, unknown>;
    const key = rowIdentifier(o);
    if (key) out.push({ key, row: o });
    for (const v of Object.values(o)) {
      if (v !== node && typeof v === "object") walk(v, depth + 1);
    }
  };
  walk(root, 0);
  return out;
}

type MetaSearch = {
  v0Rows: { key: string; row: Record<string, unknown> }[];
  lsRows: { key: string; row: Record<string, unknown> }[];
  psRows: { key: string; row: Record<string, unknown> }[];
};

function findRow(rows: { key: string; row: Record<string, unknown> }[], model: string) {
  const exact = rows.find((r) => normKey(r.key) === normKey(model));
  if (exact) return exact.row;
  const match = rows.find((r) => keysMatch(r.key, model));
  return match?.row ?? null;
}

function mergeFirst<T>(...values: T[]): T | null {
  for (const v of values) {
    if (v != null) return v;
  }
  return null;
}

function extractContext(row: Record<string, unknown> | null): {
  loaded: number | null;
  max: number | null;
} {
  if (!row) return { loaded: null, max: null };
  const loaded = readNumber(row, [
    "loaded_context_length",
    "loadedContextLength",
    "contextLength",
    "context_length",
    "n_ctx",
    "ctx",
  ]);
  const max = readNumber(row, [
    "max_context_length",
    "maxContextLength",
    "modelContextLength",
    "model_context_length",
    "context_length",
  ]);
  return {
    loaded: loaded != null ? Math.round(loaded) : null,
    max: max != null ? Math.round(max) : null,
  };
}

function extractGpu(row: Record<string, unknown> | null): string | null {
  if (!row) return null;
  for (const k of ["gpu", "gpuId", "gpu_id", "gpuIndex", "device", "engine", "accelerator"]) {
    const v = row[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (v && typeof v === "object") {
      const s = readString(v as Record<string, unknown>, ["name", "id", "index", "model"]);
      if (s) return s;
    }
  }
  for (const nest of ["loadOptions", "load_config", "config", "runtime", "params"]) {
    const inner = row[nest];
    if (inner && typeof inner === "object") {
      const g = extractGpu(inner as Record<string, unknown>);
      if (g) return g;
    }
  }
  return null;
}

type CompletionStatsRow = {
  model: string;
  n24: number;
  ct24: number;
  n_recent: number;
  pt_recent: number;
  ct_recent: number;
  recent_avg_tps: number | null;
  recent_avg_ttft: number | null;
  recent_avg_latency: number | null;
  last_ts: number | null;
};

function findStats(
  stats: Map<string, CompletionStatsRow>,
  model: string
): CompletionStatsRow | null {
  const exact = stats.get(model);
  if (exact) return exact;
  for (const [k, v] of stats) {
    if (keysMatch(k, model)) return v;
  }
  return null;
}

function buildMeta(
  model: string,
  search: MetaSearch
): Omit<
  ActiveModelInfo,
  | "model"
  | "loaded"
  | "active"
  | "status"
  | "recentRequests"
  | "recentPromptTokens"
  | "recentCompletionTokens"
  | "tokensPerSecond"
  | "avgTtftMs"
  | "avgLatencyMs"
  | "lastRequestTs"
  | "requests24h"
  | "completionTokens24h"
> {
  const v0 = findRow(search.v0Rows, model);
  const ls = findRow(search.lsRows, model);
  const ps = findRow(search.psRows, model);
  const ctxV0 = extractContext(v0);
  const ctxLs = extractContext(ls);
  const ctxPs = extractContext(ps);

  const quant = mergeFirst(
    v0 ? readString(v0, ["quantization", "quantization_type", "quant", "precision", "dtype"]) : null,
    ls ? readString(ls, ["quantization", "quantization_type", "quant", "precision", "dtype"]) : null,
    ps ? readString(ps, ["quantization", "quantization_type", "quant", "precision", "dtype"]) : null
  );
  const sizeBytes = mergeFirst(
    v0 ? parseByteSize(v0.size_bytes ?? v0.sizeBytes ?? v0.file_size ?? v0.fileSize) : null,
    ls
      ? parseByteSize(ls.size_bytes ?? ls.sizeBytes ?? ls.file_size ?? ls.fileSize ?? ls.size)
      : null,
    ps
      ? parseByteSize(ps.size_bytes ?? ps.sizeBytes ?? ps.file_size ?? ps.fileSize ?? ps.size)
      : null
  );

  return {
    quantization: quant,
    sizeBytes,
    contextLength: mergeFirst(ctxV0.loaded, ctxPs.loaded, ctxLs.loaded, ctxV0.max, ctxPs.max, ctxLs.max),
    maxContextLength: mergeFirst(ctxV0.max, ctxLs.max, ctxPs.max, ctxV0.loaded, ctxLs.loaded, ctxPs.loaded),
    publisher: mergeFirst(
      v0 ? readString(v0, ["publisher", "organization", "author"]) : null,
      ls ? readString(ls, ["publisher", "organization", "author"]) : null
    ),
    architecture: mergeFirst(
      v0 ? readString(v0, ["arch", "architecture", "format"]) : null,
      ls ? readString(ls, ["arch", "architecture", "format"]) : null
    ),
    gpu: mergeFirst(extractGpu(ps), extractGpu(v0), extractGpu(ls)),
  };
}

export function buildActiveModelsSnapshot(
  db: Db,
  opts?: { now?: number; windowMs?: number }
): ActiveModelsSnapshot {
  const now = opts?.now ?? Date.now();
  const windowMs = Math.max(60_000, opts?.windowMs ?? ACTIVE_MODELS_RECENT_WINDOW_MS);
  const latest = db
    .prepare(
      `SELECT ts, active_models_json, ps_json, ls_json, models_json
       FROM metric_samples ORDER BY ts DESC LIMIT 1`
    )
    .get() as MetricRow | undefined;

  const activeKeys = parseActiveKeys(latest?.active_models_json);
  const v0Parsed = parseJson(latest?.models_json);
  const lsParsed = parseJson(latest?.ls_json);
  const psParsed = parseJson(latest?.ps_json);
  const v0Rows = collectMetaRows(v0Parsed);
  const lsRows = collectMetaRows(lsParsed);
  const psRows = collectMetaRows(psParsed);

  // Include models LM Studio's v0 API reports as loaded even if ps parsing missed them.
  const loadedFromV0 = v0Rows
    .filter(({ row }) => readString(row, ["state", "status"])?.toLowerCase() === "loaded")
    .map(({ key }) => key);
  const models = [...new Set([...activeKeys, ...loadedFromV0])].slice(0, 64);

  const recentStart = now - windowMs;
  const dayStart = now - 24 * 3600 * 1000;
  const statsRows = db
    .prepare(
      `SELECT model,
              COUNT(*) AS n24,
              COALESCE(SUM(completion_tokens), 0) AS ct24,
              COALESCE(SUM(CASE WHEN ts >= ? THEN 1 ELSE 0 END), 0) AS n_recent,
              COALESCE(SUM(CASE WHEN ts >= ? THEN prompt_tokens ELSE 0 END), 0) AS pt_recent,
              COALESCE(SUM(CASE WHEN ts >= ? THEN completion_tokens ELSE 0 END), 0) AS ct_recent,
              AVG(CASE WHEN ts >= ? AND tps IS NOT NULL AND tps > 0 THEN tps END) AS recent_avg_tps,
              AVG(CASE WHEN ts >= ? AND time_to_first_token_ms IS NOT NULL THEN time_to_first_token_ms END) AS recent_avg_ttft,
              AVG(CASE WHEN ts >= ? AND stream_elapsed_ms IS NOT NULL THEN stream_elapsed_ms END) AS recent_avg_latency,
              MAX(ts) AS last_ts
       FROM completion_observations
       WHERE ts >= ? AND model IS NOT NULL AND TRIM(model) != ''
       GROUP BY model`
    )
    .all(
      recentStart,
      recentStart,
      recentStart,
      recentStart,
      recentStart,
      recentStart,
      dayStart
    ) as CompletionStatsRow[];

  const stats = new Map(statsRows.map((r) => [r.model, r]));
  const search: MetaSearch = { v0Rows, lsRows, psRows };

  const out: ActiveModelInfo[] = models.map((model) => {
    const st = findStats(stats, model);
    const lastRequestTs = typeof st?.last_ts === "number" ? st.last_ts : null;
    const isActive = lastRequestTs != null && now - lastRequestTs <= ACTIVE_IDLE_WINDOW_MS;
    const meta = buildMeta(model, search);
    const tps = st?.recent_avg_tps != null && Number.isFinite(Number(st.recent_avg_tps))
      ? Number(st.recent_avg_tps)
      : null;
    return {
      model,
      loaded: true,
      active: isActive,
      status: isActive ? "active" : "idle",
      ...meta,
      recentRequests: Number(st?.n_recent ?? 0),
      recentPromptTokens: Number(st?.pt_recent ?? 0),
      recentCompletionTokens: Number(st?.ct_recent ?? 0),
      tokensPerSecond: tps,
      avgTtftMs:
        st?.recent_avg_ttft != null && Number.isFinite(Number(st.recent_avg_ttft))
          ? Number(st.recent_avg_ttft)
          : null,
      avgLatencyMs:
        st?.recent_avg_latency != null && Number.isFinite(Number(st.recent_avg_latency))
          ? Number(st.recent_avg_latency)
          : null,
      lastRequestTs,
      requests24h: Number(st?.n24 ?? 0),
      completionTokens24h: Number(st?.ct24 ?? 0),
    };
  });

  out.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return (b.lastRequestTs ?? 0) - (a.lastRequestTs ?? 0);
  });

  return { at: now, windowMs, models: out };
}
