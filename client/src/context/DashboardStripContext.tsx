import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { apiFetch } from "../lib/api";
import { coerceNumber } from "../lib/format";
import { parseActiveModelsJson } from "../lib/activeModels";
import { useUiPrefsOptional } from "./UiPrefsContext";

export type DashboardStripLatest = Record<string, unknown> | null;

export type DashboardStripPayload = {
  latest: DashboardStripLatest;
  completions1h: { n: number; pt: number; ct: number; avg_tps: number };
  completions24h: { n: number; pt: number; ct: number; avg_tps: number };
};

type Ctx = {
  data: DashboardStripPayload | null;
  refresh: () => Promise<void>;
};

const DashboardStripContext = createContext<Ctx | null>(null);

const POLL_MS = 12_000;

export function DashboardStripProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<DashboardStripPayload | null>(null);
  const ui = useUiPrefsOptional();

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const d = await apiFetch<{
        latest: DashboardStripLatest;
        completions1h: DashboardStripPayload["completions1h"];
        completions24h: DashboardStripPayload["completions24h"];
      }>("/api/overview/dashboard", { signal });
      setData({
        latest: d.latest,
        completions1h: d.completions1h,
        completions24h: d.completions24h,
      });
    } catch {
      setData(null);
    }
  }, []);

  const stripHidden = ui?.prefs.shellStripMode === "hidden";

  useEffect(() => {
    if (stripHidden) {
      setData(null);
      return;
    }
    const ac = new AbortController();
    const poll = () => {
      if (document.hidden) return;
      void refresh(ac.signal);
    };
    void poll();
    const id = setInterval(poll, POLL_MS);
    const onVis = () => {
      if (!document.hidden) void refresh(ac.signal);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      ac.abort();
    };
  }, [refresh, stripHidden]);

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
  memUsedGiB: string | null;
  memTotalGiB: string | null;
  loadedCount: number | null;
  primaryModel: string | null;
  activeModels: string[];
  lmApiOk: boolean | null;
  avgTps1h: number | null;
  avgTps24h: number | null;
  completions1hN: number | null;
};

export function deriveShellMetrics(
  latest: DashboardStripLatest,
  completions1h: DashboardStripPayload["completions1h"] | null,
  completions24h: DashboardStripPayload["completions24h"] | null,
): ShellMetricSnapshot {
  const memU = coerceNumber(latest?.mem_used_bytes);
  const memT = coerceNumber(latest?.mem_total_bytes);
  const memUsedGiB = memU != null ? (memU / 1024 ** 3).toFixed(1) : null;
  const memTotalGiB = memT != null ? (memT / 1024 ** 3).toFixed(0) : null;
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
    memUsedGiB,
    memTotalGiB,
    loadedCount: coerceNumber(latest?.loaded_model_count),
    primaryModel:
      typeof latest?.primary_loaded_model === "string" && latest.primary_loaded_model.trim()
        ? latest.primary_loaded_model.trim()
        : null,
    activeModels: parseActiveModelsJson(latest?.active_models_json),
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
    return deriveShellMetrics(data.latest, data.completions1h, data.completions24h);
  }, [data]);
}
