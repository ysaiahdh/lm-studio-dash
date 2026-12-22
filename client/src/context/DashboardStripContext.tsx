import {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from "react";
import { parseActiveModelsJson, type ActiveModelInfo } from "../lib/activeModels";
import { coerceNumber } from "../lib/format";
import { parseGpusFromLatest, computeGpuTotals, type GpuMetric, type GpuTotals } from "../lib/gpu";
import { useUiPrefsOptional } from "./UiPrefsContext";
import { useDashboardOverview } from "./DashboardOverviewContext";

export type DashboardStripLatest = Record<string, unknown> | null;

export type DashboardStripPayload = {
  latest: DashboardStripLatest;
  completions1h: { n: number; pt: number; ct: number; avg_tps: number };
  completions24h: { n: number; pt: number; ct: number; avg_tps: number };
  activeModels?: ActiveModelInfo[];
};

type Ctx = {
  data: DashboardStripPayload | null;
  refresh: (signal?: AbortSignal) => Promise<void>;
};

const DashboardStripContext = createContext<Ctx | null>(null);

export function DashboardStripProvider({ children }: { children: ReactNode }) {
  const { dashboard, refresh } = useDashboardOverview();
  const ui = useUiPrefsOptional();

  const stripHidden = ui?.prefs.shellStripMode === "hidden";

  const data = useMemo<DashboardStripPayload | null>(() => {
    if (stripHidden || !dashboard) return null;
    return {
      latest: dashboard.latest,
      completions1h: dashboard.completions1h,
      completions24h: dashboard.completions24h,
      activeModels: dashboard.activeModels,
    };
  }, [stripHidden, dashboard]);

  const value = useMemo(() => ({ data, refresh }), [data, refresh]);

  return <DashboardStripContext.Provider value={value}>{children}</DashboardStripContext.Provider>;
}

export function useDashboardStrip(): Ctx {
  const v = useContext(DashboardStripContext);
  if (!v) throw new Error("useDashboardStrip outside DashboardStripProvider");
  return v;
}

export function useDashboardStripOptional(): Ctx | null {
  return useContext(DashboardStripContext);
}

export type ShellMetricSnapshot = {
  sampleTs: number | null;
  cpuPct: number | null;
  gpuPct: number | null;
  vramUsedGiB: string | null;
  vramTotalGiB: string | null;
  loadedCount: number | null;
  primaryModel: string | null;
  activeModels: string[];
  activeModelInfo: ActiveModelInfo[];
  gpus: GpuMetric[];
  gpuTotals: GpuTotals;
  lmApiOk: boolean | null;
  avgTps1h: number | null;
  avgTps24h: number | null;
  completions1hN: number | null;
};

export function deriveShellMetrics(
  latest: DashboardStripLatest,
  completions1h: DashboardStripPayload["completions1h"] | null,
  completions24h: DashboardStripPayload["completions24h"] | null,
  activeModelInfo: ActiveModelInfo[] = [],
): ShellMetricSnapshot {
  const vramU = coerceNumber(latest?.gpu_mem_used_bytes);
  const vramT = coerceNumber(latest?.gpu_mem_total_bytes);
  const vramUsedGiB = vramU != null ? (vramU / 1024 ** 3).toFixed(1) : null;
  const vramTotalGiB = vramT != null ? (vramT / 1024 ** 3).toFixed(1) : null;
  const rawLm = latest?.lm_api_ok;
  const lmApiOk = rawLm === true || rawLm === 1 ? true : rawLm === false || rawLm === 0 ? false : null;
  const avg1 = completions1h?.avg_tps;
  const avgTps1h = typeof avg1 === "number" && Number.isFinite(avg1) ? avg1 : null;
  const avg24 = completions24h?.avg_tps;
  const avgTps24h = typeof avg24 === "number" && Number.isFinite(avg24) ? avg24 : null;

  return {
    sampleTs: coerceNumber(latest?.ts),
    cpuPct: coerceNumber(latest?.cpu_percent),
    gpuPct: coerceNumber(latest?.gpu_util),
    vramUsedGiB,
    vramTotalGiB,
    loadedCount: coerceNumber(latest?.loaded_model_count),
    primaryModel:
      typeof latest?.primary_loaded_model === "string" && latest.primary_loaded_model.trim()
        ? latest.primary_loaded_model.trim()
        : null,
    activeModels: parseActiveModelsJson(latest?.active_models_json),
    activeModelInfo,
    gpus: parseGpusFromLatest(latest),
    gpuTotals: computeGpuTotals(parseGpusFromLatest(latest), latest),
    lmApiOk,
    avgTps1h,
    avgTps24h,
    completions1hN: typeof completions1h?.n === "number" ? completions1h.n : null,
  };
}

export function useShellMetricSnapshot(): ShellMetricSnapshot | null {
  const { data } = useDashboardStrip();
  return useMemo(() => {
    if (!data?.latest) return null;
    return deriveShellMetrics(data.latest, data.completions1h, data.completions24h, data.activeModels ?? []);
  }, [data]);
}
