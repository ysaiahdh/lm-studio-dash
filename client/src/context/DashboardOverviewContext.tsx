import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useLocation } from "react-router-dom";
import { apiFetch } from "../lib/api";
import type { ActiveModelInfo } from "../lib/activeModels";
import { useVisibilityIntervalPoll } from "../lib/useVisibilityIntervalPoll";
import { useUiPrefsOptional } from "./UiPrefsContext";

export type OverviewLatest = Record<string, unknown> | null;

export type OverviewCompletionRollup = {
  n: number;
  pt: number;
  ct: number;
  avg_tps: number;
  uniq_models?: number;
  uniq_conversations?: number;
  uniq_lm_sessions?: number;
};

export type OverviewDashboard = {
  latest: OverviewLatest;
  completions1h: OverviewCompletionRollup;
  completions24h: OverviewCompletionRollup;
  errorEvents24h?: number;
  topModels24h: { model: string; ct: number; n: number }[];
  activeModels?: ActiveModelInfo[];
  recentErrors: { id: number; ts: number; type: string; payload: unknown }[];
  spark24h: { bucket_ts: number; completion_tokens: number }[];
  psSummary: unknown;
  serverStatusText: string;
  listenHost: string;
  listenPort: number;
  lmBaseUrl: string;
  proxyEnabled: boolean;
  proxyPort: number | null;
  sampleIntervalMs: number;
  livePreviewMode: string;
};

export type LiveActivitySnapshot = {
  entries: {
    model: string;
    lastTs: number;
    chunks: number;
    snippet?: string;
  }[];
  mode: string;
};

type Ctx = {
  dashboard: OverviewDashboard | null;
  liveActivity: LiveActivitySnapshot | null;
  refresh: (signal?: AbortSignal) => Promise<void>;
};

const DashboardOverviewContext = createContext<Ctx | null>(null);

/** Single poll for `/api/overview/dashboard` + `/api/live/activity` (dedupes shell strip vs Overview page). */
const POLL_MS = 12_000;

export function DashboardOverviewProvider({ children }: { children: ReactNode }) {
  const [dashboard, setDashboard] = useState<OverviewDashboard | null>(null);
  const [liveActivity, setLiveActivity] = useState<LiveActivitySnapshot | null>(null);
  const { pathname } = useLocation();
  const ui = useUiPrefsOptional();

  const isHome = pathname === "/" || pathname === "";
  const stripHidden = ui?.prefs.shellStripMode === "hidden";
  const pollEnabled = !stripHidden || isHome;

  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const [d, l] = await Promise.all([
        apiFetch<OverviewDashboard>("/api/overview/dashboard", { signal }),
        apiFetch<LiveActivitySnapshot>("/api/live/activity", { signal }),
      ]);
      setDashboard(d);
      setLiveActivity(l);
    } catch {
      setDashboard(null);
      setLiveActivity(null);
    }
  }, []);

  useVisibilityIntervalPoll(pollEnabled, refresh, POLL_MS);

  const value = useMemo(
    () => ({ dashboard, liveActivity, refresh }),
    [dashboard, liveActivity, refresh],
  );

  return (
    <DashboardOverviewContext.Provider value={value}>{children}</DashboardOverviewContext.Provider>
  );
}

export function useDashboardOverview(): Ctx {
  const v = useContext(DashboardOverviewContext);
  if (!v) throw new Error("useDashboardOverview outside DashboardOverviewProvider");
  return v;
}
