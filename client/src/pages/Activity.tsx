import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import { useSearchParams } from "react-router-dom";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch } from "../lib/api";
import { isAbortError, toErrMessage } from "../lib/errors";
import { formatChartAxisTime } from "../lib/format";
import type { ActiveModelsSnapshot } from "../lib/activeModels";
import { modelAccent } from "../lib/gpu";
import { ActivityTrendsPanel } from "../components/ActivityTrendsPanel";
import { PanelHelp } from "../components/PanelHelp";
import type { PanelHelpContent } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { useUiPrefs } from "../context/UiPrefsContext";
import { Button } from "@/components/ui/button";
import { TableColumnHint } from "@/components/TableColumnHint";
import {
  appendFilterPreset,
  readUiPrefs,
  removeFilterPreset,
  type ActivityFilterPreset,
} from "../lib/uiPrefs";
import * as tcol from "../lib/tableColumnHints";

const PATH_PREFIX_QUICK = [
  "/v1/chat/completions",
  "/api/v0/chat/completions",
  "/v1/embeddings",
  "lms_diagnostics/llm.prediction.output",
];

type Tab = "overview" | "time" | "models" | "rankings" | "sessions";

type TimeSub = "throughput" | "trends";

type RankingsSub = "leaderboards" | "patterns";

type SessionsSub = "threads" | "lm_sessions";

const ACTIVITY_TABS: readonly Tab[] = [
  "overview",
  "time",
  "models",
  "rankings",
  "sessions",
] as const;

function isTab(s: string | null): s is Tab {
  return s != null && (ACTIVITY_TABS as readonly string[]).includes(s);
}

function isTimeSub(s: string | null): s is TimeSub {
  return s === "throughput" || s === "trends";
}

function isRankingsSub(s: string | null): s is RankingsSub {
  return s === "leaderboards" || s === "patterns";
}

function isSessionsSub(s: string | null): s is SessionsSub {
  return s === "threads" || s === "lm_sessions";
}

/** Old Activity tab names → current tab + optional sub-tab (for bookmarks). */
function legacyTabRoute(raw: string): {
  tab: Tab;
  timeSub?: TimeSub;
  rankingsSub?: RankingsSub;
  sessionsSub?: SessionsSub;
} | null {
  switch (raw) {
    case "summary":
      return { tab: "overview" };
    case "throughput":
      return { tab: "time", timeSub: "throughput" };
    case "trends":
      return { tab: "time", timeSub: "trends" };
    case "leaderboards":
      return { tab: "rankings", rankingsSub: "leaderboards" };
    case "patterns":
      return { tab: "rankings", rankingsSub: "patterns" };
    case "threads":
      return { tab: "sessions", sessionsSub: "threads" };
    case "lm_sessions":
      return { tab: "sessions", sessionsSub: "lm_sessions" };
    default:
      return null;
  }
}

type SummaryRow = {
  n: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens?: number;
  avg_tps: number;
  max_tps?: number;
  tps_samples?: number;
  http_errors: number;
  unique_models: number;
  unique_conversations?: number;
  n_with_thread_id?: number;
  avg_completion_tokens_per_thread?: number | null;
  unique_lm_studio_sessions?: number;
  n_with_lm_studio_session_id?: number;
  avg_completion_tokens_per_lm_session?: number | null;
  n_with_api_cached?: number;
  sum_api_cached_tokens?: number;
  sum_prompt_tokens_api_cached?: number;
  lm_log_cache?: {
    n_events: number;
    sum_used: number;
    sum_budget: number;
    note?: string;
  };
};

type TsRow = {
  bucket_ts: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number;
  max_tps: number;
  observation_n: number;
  avg_ttft_ms?: number | null;
  ttft_samples?: number | null;
  api_cached_tokens?: number;
  api_cached_rows?: number;
};

type ModelRow = {
  model: string;
  n: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number;
  avg_ttft_ms: number | null;
  ttft_samples: number;
  n_with_api_cached?: number;
  sum_api_cached_tokens?: number;
};

type CalRow = {
  hour: number;
  dow: number;
  n: number;
  completion_tokens: number;
  uniq_conversations?: number;
  uniq_models?: number;
  uniq_lm_studio_sessions?: number;
};

type CalMetricKey = keyof Pick<
  CalRow,
  | "completion_tokens"
  | "n"
  | "uniq_conversations"
  | "uniq_models"
  | "uniq_lm_studio_sessions"
>;

type Boards = {
  topByCompletionTokens: {
    model: string;
    completion_tokens: number;
    n: number;
  }[];
  topByPromptTokens: { model: string; prompt_tokens: number; n: number }[];
  topByTotalTokens: { model: string; total_tokens: number; n: number }[];
  topByAvgTps: { model: string; avg_tps: number; n: number }[];
  topByAvgTtft: { model: string; avg_ttft_ms: number; n: number }[];
};

type DailyRow = {
  day: string;
  n: number;
  prompt_tokens: number;
  completion_tokens: number;
};

type LmSessionAggRow = {
  lm_studio_session_id: string;
  n: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number | null;
  first_ts: number;
  last_ts: number;
  wall_span_ms: number;
  avg_ttft_ms: number | null;
  avg_stream_ms: number | null;
  n_with_api_cached?: number;
  sum_api_cached_tokens?: number;
};

/** `GET /api/analytics/conversations` — grouped by `conversation_id`. */
type ConversationAggRow = {
  conversation_id: string;
  n: number;
  n_lm_sessions: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number | null;
  first_ts: number;
  last_ts: number;
  wall_span_ms: number;
  avg_ttft_ms: number | null;
  avg_stream_ms: number | null;
  n_with_api_cached?: number;
  sum_api_cached_tokens?: number;
};

function formatMsDur(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

const CAL_METRIC_OPTIONS: {
  key: CalMetricKey;
  label: string;
  unit: string;
  accent: string;
}[] = [
  {
    key: "completion_tokens",
    label: "Output tokens",
    unit: "completion tokens",
    accent: "var(--accent)",
  },
  { key: "n", label: "Rows", unit: "rows", accent: "var(--ok)" },
  {
    key: "uniq_lm_studio_sessions",
    label: "LM session ids",
    unit: "LM sessions",
    accent: "#38bdf8",
  },
  {
    key: "uniq_conversations",
    label: "Threads",
    unit: "threads",
    accent: "var(--warn)",
  },
  {
    key: "uniq_models",
    label: "Model diversity",
    unit: "distinct models",
    accent: "#c084fc",
  },
];

function hourProfileFromCal(
  rows: CalRow[],
  key: CalMetricKey,
): { hour: string; v: number }[] {
  const sums = Array.from({ length: 24 }, () => 0);
  for (const r of rows) {
    if (r.hour >= 0 && r.hour < 24) {
      const raw = r[key];
      sums[r.hour] +=
        raw != null && Number.isFinite(Number(raw)) ? Number(raw) : 0;
    }
  }
  return sums.map((v, h) => ({ hour: `${h}`, v }));
}

const DOW_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function buildCalGrid(
  rows: CalRow[],
  key: CalMetricKey,
): { grid: number[][]; max: number } {
  const grid: number[][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => 0),
  );
  for (const r of rows) {
    if (r.hour >= 0 && r.hour < 24 && r.dow >= 0 && r.dow < 7) {
      const raw = r[key];
      const add = raw != null && Number.isFinite(Number(raw)) ? Number(raw) : 0;
      grid[r.dow][r.hour] += add;
    }
  }
  const max = Math.max(1, ...grid.flat());
  return { grid, max };
}

function peakSlotFromGrid(grid: number[][]): { value: number; label: string } {
  let peakV = 0;
  let peakD = 0;
  let peakH = 0;
  for (let d = 0; d < 7; d++) {
    for (let h = 0; h < 24; h++) {
      const v = grid[d]?.[h] ?? 0;
      if (v > peakV) {
        peakV = v;
        peakD = d;
        peakH = h;
      }
    }
  }
  return {
    value: peakV,
    label: peakV > 0 ? `${DOW_LABELS[peakD]} · ${peakH}:00` : "—",
  };
}

function formatHeatCell(v: number): string {
  if (v <= 0) return "";
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  if (Number.isInteger(v)) return String(v);
  return String(Math.round(v * 10) / 10);
}

function TabButton({
  active,
  label,
  onClick,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={"segment" + (active ? " segment-active" : "")}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function formatActivityWindow(from: number, to: number): string {
  const o: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  };
  return `${new Date(from).toLocaleString(undefined, o)} — ${new Date(to).toLocaleString(undefined, o)}`;
}

function ActivityCalendarHeatmap({
  title,
  helpContent,
  helpLabel,
  subtitle,
  unitLabel,
  rows,
  metric,
  accentVar,
}: {
  title: string;
  helpContent: PanelHelpContent;
  helpLabel: string;
  subtitle: string;
  unitLabel: string;
  rows: CalRow[];
  metric: CalMetricKey;
  accentVar: string;
}) {
  const { grid, max } = useMemo(
    () => buildCalGrid(rows, metric),
    [rows, metric],
  );
  const peak = useMemo(() => peakSlotFromGrid(grid), [grid]);
  return (
    <div
      className="surface-quiet activity-cal-card"
      style={{ borderLeftColor: accentVar }}
    >
      <div className="chart-title-row">
        <h3
          className="activity-card-title"
          style={{ margin: 0, fontSize: "1rem" }}
        >
          {title}
        </h3>
        <PanelHelp content={helpContent} label={helpLabel} />
      </div>
      <p className="muted" style={{ fontSize: "0.75rem", marginBottom: 0 }}>
        {subtitle}
      </p>
      {peak.value > 0 ? (
        <div className="activity-cal-legend">
          <span>
            Peak slot: <strong>{peak.label}</strong>
          </span>
          <span>
            Peak: <strong>{peak.value.toLocaleString()}</strong> {unitLabel}
          </span>
          <span>
            Scale max <strong>{max.toLocaleString()}</strong> {unitLabel}
          </span>
        </div>
      ) : null}
      <div style={{ overflowX: "auto", marginTop: "0.5rem" }}>
        <table className="data-table dense">
          <thead>
            <tr>
              <th scope="col">
                <TableColumnHint hint={tcol.activityCalendarDowHint}>
                  Dow
                </TableColumnHint>
              </th>
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col">
                  <TableColumnHint hint={tcol.activityCalendarHourHint(h)}>
                    {h}
                  </TableColumnHint>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {DOW_LABELS.map((d, di) => (
              <tr key={d}>
                <td>{d}</td>
                {Array.from({ length: 24 }, (_, hi) => {
                  const v = grid[di][hi];
                  const a = v / max;
                  return (
                    <td
                      key={hi}
                      title={`${v} ${unitLabel}`}
                      style={{
                        background: `color-mix(in srgb, ${accentVar} ${Math.round(a * 85)}%, transparent)`,
                        fontSize: "0.65rem",
                        textAlign: "center",
                      }}
                    >
                      {formatHeatCell(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type LbTab = "total" | "prompt" | "completion" | "tps" | "ttft";

function ActivityLeaderboardList({
  boards,
  tab,
}: {
  boards: Boards;
  tab: LbTab;
}) {
  if (tab === "completion") {
    const barMax = Math.max(
      1,
      boards.topByCompletionTokens[0]?.completion_tokens ?? 0,
    );
    return (
      <ul className="activity-leader-list">
        {boards.topByCompletionTokens.map((r, i) => (
          <li key={r.model} className="activity-leader-row">
            <span className="activity-leader-rank">{i + 1}</span>
            <span className="activity-leader-name" title={r.model}>
              {r.model}
            </span>
            <div className="activity-leader-bar-wrap" aria-hidden>
              <div
                className="activity-leader-bar"
                style={{ width: `${(100 * r.completion_tokens) / barMax}%` }}
              />
            </div>
            <div className="activity-leader-stat">
              <span className="activity-leader-stat-val">
                {r.completion_tokens.toLocaleString()} out
              </span>
              <span className="activity-leader-stat-sub">
                {r.n.toLocaleString()} rows
              </span>
            </div>
          </li>
        ))}
      </ul>
    );
  }
  if (tab === "prompt") {
    const barMax = Math.max(1, boards.topByPromptTokens[0]?.prompt_tokens ?? 0);
    return (
      <ul className="activity-leader-list">
        {boards.topByPromptTokens.map((r, i) => (
          <li key={r.model} className="activity-leader-row">
            <span className="activity-leader-rank">{i + 1}</span>
            <span className="activity-leader-name" title={r.model}>
              {r.model}
            </span>
            <div className="activity-leader-bar-wrap" aria-hidden>
              <div
                className="activity-leader-bar"
                style={{ width: `${(100 * r.prompt_tokens) / barMax}%` }}
              />
            </div>
            <div className="activity-leader-stat">
              <span className="activity-leader-stat-val">
                {r.prompt_tokens.toLocaleString()} in
              </span>
              <span className="activity-leader-stat-sub">
                {r.n.toLocaleString()} rows
              </span>
            </div>
          </li>
        ))}
      </ul>
    );
  }
  if (tab === "total") {
    const barMax = Math.max(1, boards.topByTotalTokens[0]?.total_tokens ?? 0);
    return (
      <ul className="activity-leader-list">
        {boards.topByTotalTokens.map((r, i) => (
          <li key={r.model} className="activity-leader-row">
            <span className="activity-leader-rank">{i + 1}</span>
            <span className="activity-leader-name" title={r.model}>
              {r.model}
            </span>
            <div className="activity-leader-bar-wrap" aria-hidden>
              <div
                className="activity-leader-bar"
                style={{ width: `${(100 * r.total_tokens) / barMax}%` }}
              />
            </div>
            <div className="activity-leader-stat">
              <span className="activity-leader-stat-val">
                {r.total_tokens.toLocaleString()} total
              </span>
              <span className="activity-leader-stat-sub">
                {r.n.toLocaleString()} rows
              </span>
            </div>
          </li>
        ))}
      </ul>
    );
  }
  if (tab === "ttft") {
    const rows = boards.topByAvgTtft;
    if (rows.length === 0) {
      return (
        <p className="muted empty-hint" style={{ marginTop: "0.65rem" }}>
          No models with at least three TTFT samples in this window. TTFT is populated when LM
          diagnostics log lines include stream timing for SSE-style runs.
        </p>
      );
    }
    const vals = rows.map((r) => Number(r.avg_ttft_ms));
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const span = Math.max(1e-9, maxV - minV);
    return (
      <ul className="activity-leader-list">
        {rows.map((r, i) => {
          const ms = Number(r.avg_ttft_ms);
          const barW = span < 1e-6 ? 100 : (100 * (maxV - ms)) / span;
          return (
            <li key={r.model} className="activity-leader-row">
              <span className="activity-leader-rank">{i + 1}</span>
              <span className="activity-leader-name" title={r.model}>
                {r.model}
              </span>
              <div className="activity-leader-bar-wrap" aria-hidden>
                <div
                  className="activity-leader-bar"
                  style={{ width: `${barW}%` }}
                />
              </div>
              <div className="activity-leader-stat">
                <span className="activity-leader-stat-val">
                  {formatMsDur(ms)}
                </span>
                <span className="activity-leader-stat-sub">
                  {r.n.toLocaleString()} TTFT samples
                </span>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }
  const barMax = Math.max(1, boards.topByAvgTps[0]?.avg_tps ?? 0);
  return (
    <ul className="activity-leader-list">
      {boards.topByAvgTps.map((r, i) => (
        <li key={r.model} className="activity-leader-row">
          <span className="activity-leader-rank">{i + 1}</span>
          <span className="activity-leader-name" title={r.model}>
            {r.model}
          </span>
          <div className="activity-leader-bar-wrap" aria-hidden>
            <div
              className="activity-leader-bar"
              style={{ width: `${(100 * Number(r.avg_tps)) / barMax}%` }}
            />
          </div>
          <div className="activity-leader-stat">
            <span className="activity-leader-stat-val">
              {Number(r.avg_tps).toFixed(1)} TPS
            </span>
            <span className="activity-leader-stat-sub">
              {r.n.toLocaleString()} rows
            </span>
          </div>
        </li>
      ))}
    </ul>
  );
}

function activityTableScrollVars(visibleRows: number): CSSProperties {
  const v = Math.max(3, Math.min(30, Math.floor(visibleRows)));
  return { ["--activity-vrows" as string]: String(v) } as CSSProperties;
}

function rowsHitCap(rowCount: number, cap: number): boolean {
  return rowCount >= cap && cap > 0;
}

function rowsToChartData(rows: TsRow[]) {
  return rows.map((r) => {
    const ttftRaw = r.avg_ttft_ms;
    const ttftN = Number(r.ttft_samples) || 0;
    const avgTtftMs =
      ttftRaw != null &&
      Number.isFinite(Number(ttftRaw)) &&
      ttftN > 0 &&
      Number(ttftRaw) >= 0
        ? Number(ttftRaw)
        : null;
    return {
      label: formatChartAxisTime(r.bucket_ts),
      prompt: r.prompt_tokens,
      completion: r.completion_tokens,
      avgTps: Number(r.avg_tps) || 0,
      maxTps: Number(r.max_tps) || 0,
      runs: r.observation_n,
      avgTtftMs,
      ttftSamples: ttftN,
      apiCached: Number(r.api_cached_tokens) || 0,
    };
  });
}

export default function Activity() {
  const reportError = useReportError();
  const { prefs } = useUiPrefs();
  const [searchParams, setSearchParams] = useSearchParams();
  const [hours, setHours] = useState<number>(prefs.activityDefaultHours);
  const [modelsCsv, setModelsCsv] = useState("");
  const [ingestChannel, setIngestChannel] = useState<"any" | "lms_log">("any");
  const [pathPrefix, setPathPrefix] = useState("");
  const [tab, setTab] = useState<Tab>("overview");
  const [timeSub, setTimeSub] = useState<TimeSub>("throughput");
  const [rankingsSub, setRankingsSub] = useState<RankingsSub>("leaderboards");
  const [sessionsSub, setSessionsSub] = useState<SessionsSub>("threads");
  const [loadPending, setLoadPending] = useState(true);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [activeModelNames, setActiveModelNames] = useState<string[]>([]);
  const [filterPresets, setFilterPresets] = useState<ActivityFilterPreset[]>(
    prefs.filterPresets,
  );

  const [summary, setSummary] = useState<SummaryRow | null>(null);

  const [ts, setTs] = useState<TsRow[]>([]);

  const [models, setModels] = useState<ModelRow[]>([]);

  const [boards, setBoards] = useState<Boards | null>(null);

  const [cal, setCal] = useState<CalRow[]>([]);

  const [dailyRows, setDailyRows] = useState<DailyRow[]>([]);
  const [sessionRows, setSessionRows] = useState<LmSessionAggRow[]>([]);
  const [conversationRows, setConversationRows] = useState<ConversationAggRow[]>(
    [],
  );
  const [calMetric, setCalMetric] = useState<CalMetricKey>("completion_tokens");
  const [patternsView, setPatternsView] = useState<"heatmap" | "profile">(
    "heatmap",
  );
  const [throughputModelPick, setThroughputModelPick] = useState("");
  const [tsPerModel, setTsPerModel] = useState<TsRow[]>([]);
  const [tsPerModelPending, setTsPerModelPending] = useState(false);
  const [lbTab, setLbTab] = useState<LbTab>("completion");

  const activityTableMaxRows = prefs.activityTableMaxRows;
  const activityTableVisRows = Math.min(
    prefs.activityTableVisibleRows,
    activityTableMaxRows,
  );
  const modelsTableRows = useMemo(
    () => models.slice(0, activityTableMaxRows),
    [models, activityTableMaxRows],
  );

  const range = useMemo(() => {
    const to = Date.now();
    const from = to - hours * 3600000;
    return { from, to };
  }, [hours]);

  const chartBucketHint = useMemo(() => {
    const span = Math.max(1, range.to - range.from);
    const ms = Math.max(60_000, Math.floor(span / 220));
    if (ms >= 3_600_000) {
      const h = ms / 3_600_000;
      const rounded = Math.abs(h - Math.round(h)) < 0.05 ? Math.round(h) : Number(h.toFixed(1));
      return `~${rounded}h chart buckets`;
    }
    if (ms >= 60_000) return `~${Math.round(ms / 60_000)} min chart buckets`;
    return `~${Math.round(ms / 1000)}s chart buckets`;
  }, [range.from, range.to]);

  const baseQs = useMemo(() => {
    const q = new URLSearchParams({
      from: String(range.from),
      to: String(range.to),
      ingestChannel,
    });
    if (modelsCsv.trim()) q.set("models", modelsCsv.trim());
    if (pathPrefix.trim()) q.set("pathPrefix", pathPrefix.trim());
    return q;
  }, [range.from, range.to, ingestChannel, modelsCsv, pathPrefix]);

  useEffect(() => {
    const p = new URLSearchParams(searchParams);
    const m = p.get("models");
    if (m != null && m.trim() !== "") setModelsCsv(m.trim());
    const h = p.get("hours");
    if (h != null) {
      const n = Number(h);
      if ([1, 6, 12, 24, 72, 168].includes(n)) setHours(n);
    }

    const rawTab = p.get("tab");
    if (!rawTab?.trim()) return;

    if (isTab(rawTab)) {
      setTab(rawTab);
      if (rawTab === "time") {
        const ts = p.get("timeSub");
        setTimeSub(isTimeSub(ts) ? ts : "throughput");
      }
      if (rawTab === "rankings") {
        const rs = p.get("rankingsSub");
        setRankingsSub(isRankingsSub(rs) ? rs : "leaderboards");
      }
      if (rawTab === "sessions") {
        const ss = p.get("sessionsSub");
        setSessionsSub(isSessionsSub(ss) ? ss : "threads");
      }
      return;
    }

    const leg = legacyTabRoute(rawTab);
    if (!leg) return;
    setTab(leg.tab);
    if (leg.timeSub) setTimeSub(leg.timeSub);
    if (leg.rankingsSub) setRankingsSub(leg.rankingsSub);
    if (leg.sessionsSub) setSessionsSub(leg.sessionsSub);
  }, [searchParams]);

  const goTab = useCallback(
    (next: Tab) => {
      setTab(next);
      setSearchParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          n.set("tab", next);
          if (next !== "time") n.delete("timeSub");
          if (next !== "rankings") n.delete("rankingsSub");
          if (next !== "sessions") n.delete("sessionsSub");
          if (next === "time") n.set("timeSub", timeSub);
          if (next === "rankings") n.set("rankingsSub", rankingsSub);
          if (next === "sessions") n.set("sessionsSub", sessionsSub);
          return n;
        },
        { replace: true },
      );
    },
    [setSearchParams, timeSub, rankingsSub, sessionsSub],
  );

  const goTimeSub = useCallback(
    (s: TimeSub) => {
      setTimeSub(s);
      setSearchParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          n.set("tab", "time");
          n.set("timeSub", s);
          return n;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const goRankingsSub = useCallback(
    (s: RankingsSub) => {
      setRankingsSub(s);
      setSearchParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          n.set("tab", "rankings");
          n.set("rankingsSub", s);
          return n;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const goSessionsSub = useCallback(
    (s: SessionsSub) => {
      setSessionsSub(s);
      setSearchParams(
        (prev) => {
          const n = new URLSearchParams(prev);
          n.set("tab", "sessions");
          n.set("sessionsSub", s);
          return n;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoadPending(true);
      try {
        const tsQ = new URLSearchParams(baseQs);
        tsQ.set("maxPoints", "220");
        const sessQ = new URLSearchParams(baseQs);
        sessQ.set("limit", String(prefs.activityTableMaxRows));
        const convQ = new URLSearchParams(baseQs);
        convQ.set("limit", String(prefs.activityTableMaxRows));
        const [s, t, m, b, c, d, sess, conv] = await Promise.all([
          apiFetch<SummaryRow>(`/api/analytics/summary?${baseQs}`, { signal }),
          apiFetch<{ bucketMs: number; rows: TsRow[] }>(
            `/api/analytics/timeseries?${tsQ}`,
            { signal },
          ),
          apiFetch<{ rows: ModelRow[] }>(`/api/analytics/models?${baseQs}`, {
            signal,
          }),
          apiFetch<Boards>(`/api/analytics/leaderboards?${baseQs}`, { signal }),
          apiFetch<{ rows: CalRow[] }>(`/api/analytics/calendar?${baseQs}`, {
            signal,
          }),
          apiFetch<{ rows: DailyRow[] }>(`/api/analytics/daily?${baseQs}`, {
            signal,
          }),
          apiFetch<{ rows: LmSessionAggRow[] }>(
            `/api/analytics/sessions?${sessQ}`,
            { signal },
          ),
          apiFetch<{ rows: ConversationAggRow[] }>(
            `/api/analytics/conversations?${convQ}`,
            { signal },
          ),
        ]);
        setSummary(s);
        setTs(t.rows);
        setModels(m.rows);
        setBoards(b);
        setCal(c.rows);
        setDailyRows(d.rows);
        setSessionRows(sess.rows);
        setConversationRows(conv.rows);
      } catch (e) {
        if (isAbortError(e)) return;
        reportError(toErrMessage(e), { title: "Activity" });
        setSummary(null);
        setTs([]);
        setModels([]);
        setBoards(null);
        setCal([]);
        setDailyRows([]);
        setSessionRows([]);
        setConversationRows([]);
      } finally {
        setLoadPending(false);
      }
    },
    [baseQs, reportError, prefs.activityTableMaxRows],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  useEffect(() => {
    const m = throughputModelPick.trim();
    if (!m) {
      setTsPerModel([]);
      setTsPerModelPending(false);
      return;
    }
    const ac = new AbortController();
    setTsPerModelPending(true);
    const tsQ = new URLSearchParams(baseQs);
    tsQ.set("maxPoints", "220");
    tsQ.set("throughputModel", m);
    void apiFetch<{ bucketMs: number; rows: TsRow[] }>(
      `/api/analytics/timeseries?${tsQ}`,
      { signal: ac.signal },
    )
      .then((res) => {
        if (!ac.signal.aborted) setTsPerModel(res.rows);
      })
      .catch((e) => {
        if (isAbortError(e)) return;
        reportError(toErrMessage(e), { title: "Activity throughput" });
        if (!ac.signal.aborted) setTsPerModel([]);
      })
      .finally(() => {
        if (!ac.signal.aborted) setTsPerModelPending(false);
      });
    return () => ac.abort();
  }, [baseQs, throughputModelPick, reportError]);

  const chartData = useMemo(() => rowsToChartData(ts), [ts]);

  const throughputChartData = useMemo(
    () => rowsToChartData(throughputModelPick.trim() ? tsPerModel : ts),
    [ts, tsPerModel, throughputModelPick],
  );

  const heat = useMemo(() => buildCalGrid(cal, "completion_tokens"), [cal]);

  const activityDerived = useMemo(() => {
    if (!summary) return null;
    const n = Number(summary.n) || 0;
    const pt = Number(summary.prompt_tokens) || 0;
    const ct = Number(summary.completion_tokens) || 0;
    const ttRaw = summary.total_tokens;
    const tt =
      ttRaw != null && Number.isFinite(Number(ttRaw)) ? Number(ttRaw) : pt + ct;
    const httpErr = Number(summary.http_errors) || 0;
    const uniq = Number(summary.unique_models) || 0;
    const avgTps = Number(summary.avg_tps) || 0;
    const maxTpsDb = Number(summary.max_tps);
    const tpsSamples = Number(summary.tps_samples);
    const peakFromBuckets = ts.reduce(
      (m, r) => Math.max(m, Number(r.max_tps) || 0),
      0,
    );
    const maxTps =
      Number.isFinite(maxTpsDb) && maxTpsDb > 0
        ? Math.max(maxTpsDb, peakFromBuckets)
        : Math.max(peakFromBuckets, maxTpsDb || 0);
    const activeBuckets = ts.filter(
      (r) => (Number(r.observation_n) || 0) > 0,
    ).length;
    let peakV = 0;
    let peakD = 0;
    let peakH = 0;
    for (let d = 0; d < 7; d++) {
      for (let h = 0; h < 24; h++) {
        const v = heat.grid[d]?.[h] ?? 0;
        if (v > peakV) {
          peakV = v;
          peakD = d;
          peakH = h;
        }
      }
    }
    const uniqueConversations =
      summary.unique_conversations != null &&
      Number.isFinite(Number(summary.unique_conversations))
        ? Number(summary.unique_conversations)
        : 0;
    const nWithThreadId =
      summary.n_with_thread_id != null &&
      Number.isFinite(Number(summary.n_with_thread_id))
        ? Number(summary.n_with_thread_id)
        : 0;
    const acpt = summary.avg_completion_tokens_per_thread;
    const avgCompTokPerThread =
      acpt != null && Number.isFinite(Number(acpt)) ? Number(acpt) : null;
    const threadIdSharePct = n > 0 ? (100 * nWithThreadId) / n : 0;
    const uniqueLmStudioSessions =
      summary.unique_lm_studio_sessions != null &&
      Number.isFinite(Number(summary.unique_lm_studio_sessions))
        ? Number(summary.unique_lm_studio_sessions)
        : 0;
    const nWithLmSessionId =
      summary.n_with_lm_studio_session_id != null &&
      Number.isFinite(Number(summary.n_with_lm_studio_session_id))
        ? Number(summary.n_with_lm_studio_session_id)
        : 0;
    const acplm = summary.avg_completion_tokens_per_lm_session;
    const avgCompTokPerLmSession =
      acplm != null && Number.isFinite(Number(acplm)) ? Number(acplm) : null;
    const lmSessionSharePct = n > 0 ? (100 * nWithLmSessionId) / n : 0;
    const promptShare = tt > 0 ? (100 * pt) / tt : 0;
    const completionShare = tt > 0 ? (100 * ct) / tt : 0;

    const nWithApiCached =
      summary.n_with_api_cached != null &&
      Number.isFinite(Number(summary.n_with_api_cached))
        ? Number(summary.n_with_api_cached)
        : 0;
    const sumApiCached =
      summary.sum_api_cached_tokens != null &&
      Number.isFinite(Number(summary.sum_api_cached_tokens))
        ? Number(summary.sum_api_cached_tokens)
        : 0;
    const sumPtApiCached =
      summary.sum_prompt_tokens_api_cached != null &&
      Number.isFinite(Number(summary.sum_prompt_tokens_api_cached))
        ? Number(summary.sum_prompt_tokens_api_cached)
        : 0;
    const apiCacheHitPct =
      sumPtApiCached > 0 ? (100 * sumApiCached) / sumPtApiCached : null;

    const lc = summary.lm_log_cache;
    const logEvents =
      lc && Number.isFinite(Number(lc.n_events)) ? Number(lc.n_events) : 0;
    const logUsed =
      lc && Number.isFinite(Number(lc.sum_used)) ? Number(lc.sum_used) : 0;
    const logBudget =
      lc && Number.isFinite(Number(lc.sum_budget)) ? Number(lc.sum_budget) : 0;
    const logCacheHitPct = logBudget > 0 ? (100 * logUsed) / logBudget : null;

    return {
      n,
      pt,
      ct,
      tt,
      httpErr,
      uniq,
      avgTps,
      maxTps,
      tpsSamples: Number.isFinite(tpsSamples) ? tpsSamples : 0,
      tokPerRun: n > 0 ? tt / n : 0,
      runsPerHour: hours > 0 ? n / hours : 0,
      activeBuckets,
      bucketCount: ts.length,
      heatPeakLabel: peakV > 0 ? `${DOW_LABELS[peakD]} · ${peakH}:00` : "—",
      heatPeakTok: peakV,
      promptShare,
      completionShare,
      uniqueConversations,
      nWithThreadId,
      avgCompTokPerThread,
      threadIdSharePct,
      uniqueLmStudioSessions,
      nWithLmSessionId,
      avgCompTokPerLmSession,
      lmSessionSharePct,
      nWithApiCached,
      sumApiCached,
      sumPtApiCached,
      apiCacheHitPct,
      logEvents,
      logUsed,
      logBudget,
      logCacheHitPct,
    };
  }, [summary, ts, heat, hours]);

  const modelsOutTokTotal = useMemo(
    () => models.reduce((s, r) => s + (Number(r.completion_tokens) || 0), 0),
    [models],
  );

  useEffect(() => {
    const ac = new AbortController();
    const from = Date.now() - 30 * 24 * 3600000;
    const qs = new URLSearchParams({
      from: String(from),
      to: String(Date.now()),
      ingestChannel: "any",
    });
    void apiFetch<{ rows: { model: string }[] }>(
      `/api/analytics/models?${qs}`,
      { signal: ac.signal },
    )
      .then((r) => setCatalog(r.rows.map((x) => x.model).filter(Boolean)))
      .catch(() => {});
    return () => ac.abort();
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    const loadActive = () => {
      void apiFetch<ActiveModelsSnapshot>("/api/models/active", {
        signal: ac.signal,
      })
        .then((r) =>
          setActiveModelNames(
            (r.models ?? []).map((m) => m.model).filter(Boolean),
          ),
        )
        .catch(() => {});
    };
    loadActive();
    const id = window.setInterval(loadActive, 12_000);
    return () => {
      ac.abort();
      window.clearInterval(id);
    };
  }, []);

  const selectedModelSet = useMemo(() => {
    const s = new Set<string>();
    for (const part of modelsCsv.split(",")) {
      const t = part.trim();
      if (t) s.add(t);
    }
    return s;
  }, [modelsCsv]);

  const modelOptions = useMemo(() => {
    const s = new Set<string>();
    for (const row of models) s.add(row.model);
    for (const m of catalog) s.add(m);
    for (const m of activeModelNames) s.add(m);
    for (const m of selectedModelSet) s.add(m);
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [models, catalog, activeModelNames, selectedModelSet]);

  const applyPreset = useCallback((p: ActivityFilterPreset) => {
    setHours(p.hours);
    setIngestChannel(p.ingestChannel ?? "any");
    setModelsCsv(p.modelsCsv);
    setPathPrefix(p.pathPrefix);
  }, []);

  const toggleModel = (key: string) => {
    const next = new Set(selectedModelSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setModelsCsv([...next].join(","));
  };

  const dailyBars = useMemo(
    () =>
      dailyRows.map((d) => ({
        day: d.day.slice(5),
        dayFull: d.day,
        prompt: d.prompt_tokens,
        completion: d.completion_tokens,
        n: d.n,
      })),
    [dailyRows],
  );

  const hourProfileData = useMemo(
    () => hourProfileFromCal(cal, calMetric),
    [cal, calMetric],
  );

  const calMetricMeta = useMemo(
    () =>
      CAL_METRIC_OPTIONS.find((o) => o.key === calMetric) ??
      CAL_METRIC_OPTIONS[0],
    [calMetric],
  );

  const activityInsightLine = useMemo(() => {
    if (!activityDerived) return null;
    if (activityDerived.n === 0) {
      return "No completion rows in this window for the current filters.";
    }
    const tpsNote =
      activityDerived.tpsSamples > 0 && activityDerived.tpsSamples < activityDerived.n
        ? ` (${activityDerived.n - activityDerived.tpsSamples} runs without TPS).`
        : ".";
    return `${activityDerived.runsPerHour.toFixed(1)} rows/h · ${activityDerived.tokPerRun.toFixed(0)} tokens/run · peak TPS ${activityDerived.maxTps.toFixed(1)} (mean ${activityDerived.avgTps.toFixed(2)} over ${activityDerived.tpsSamples} samples)${tpsNote}`;
  }, [activityDerived]);

  return (
    <div className="activity-shell mx-auto flex max-w-[1320px] flex-col gap-6 px-4 py-6 md:px-6">
      <header className="activity-hero">
        <div className="activity-hero-inner">
          <p className="activity-hero-kicker">Analytics</p>
          <h1 className="activity-hero-title">Activity</h1>
          <p className="activity-hero-sub">
            Completions from <code className="text-xs">lms log</code> (UI, LM Link, direct HTTP). Window and filters apply to every tab.
          </p>
          <span className="activity-hero-window">
            {formatActivityWindow(range.from, range.to)}
          </span>

          {loadPending && !activityDerived ? (
            <div className="activity-hero-body activity-hero-body--loading">
              <div className="activity-hero-stat-grid" aria-hidden>
                {Array.from({ length: 6 }).map((_, i) => (
                  <div key={i} className="activity-hero-stat">
                    <span className="activity-hero-stat-label">…</span>
                    <span className="activity-hero-stat-value muted">Loading</span>
                  </div>
                ))}
              </div>
            </div>
          ) : activityDerived ? (
            <div className="activity-hero-body">
              <div className="activity-hero-stat-grid" aria-label="Key metrics for this window">
                <div className="activity-hero-stat">
                  <span className="activity-hero-stat-label">Completion rows</span>
                  <span className="activity-hero-stat-value">
                    {activityDerived.n.toLocaleString()}
                  </span>
                  <span className="activity-hero-stat-meta">
                    {activityDerived.runsPerHour.toFixed(1)}/h
                  </span>
                </div>
                <div className="activity-hero-stat">
                  <span className="activity-hero-stat-label">Total tokens</span>
                  <span className="activity-hero-stat-value">
                    {activityDerived.tt.toLocaleString()}
                  </span>
                  <span className="activity-hero-stat-meta">Prompt + completion</span>
                </div>
                <div className="activity-hero-stat">
                  <span className="activity-hero-stat-label">Output share</span>
                  <span className="activity-hero-stat-value">
                    {activityDerived.completionShare.toFixed(0)}%
                  </span>
                  <span className="activity-hero-stat-meta">
                    {activityDerived.ct.toLocaleString()} out tok
                  </span>
                </div>
                <div className="activity-hero-stat">
                  <span className="activity-hero-stat-label">Peak / avg TPS</span>
                  <span className="activity-hero-stat-value">
                    {activityDerived.maxTps.toFixed(1)} / {activityDerived.avgTps.toFixed(2)}
                  </span>
                  <span className="activity-hero-stat-meta">
                    {activityDerived.tpsSamples > 0 && activityDerived.tpsSamples < activityDerived.n
                      ? `${activityDerived.n - activityDerived.tpsSamples} runs lack TPS`
                      : activityDerived.tpsSamples > 0
                        ? `${activityDerived.tpsSamples} samples`
                        : "No TPS samples"}
                  </span>
                </div>
                <div className="activity-hero-stat">
                  <span className="activity-hero-stat-label">HTTP errors</span>
                  <span className="activity-hero-stat-value">
                    {String(activityDerived.httpErr)}
                  </span>
                  <span className="activity-hero-stat-meta">
                    Server log · not model/path filtered
                  </span>
                </div>
                <div className="activity-hero-stat">
                  <span className="activity-hero-stat-label">Calendar peak</span>
                  <span className="activity-hero-stat-value">
                    {activityDerived.heatPeakTok > 0
                      ? activityDerived.heatPeakTok.toLocaleString()
                      : "—"}
                  </span>
                  <span className="activity-hero-stat-meta">
                    {activityDerived.heatPeakTok > 0
                      ? `${activityDerived.heatPeakLabel} · completion tok`
                      : "No density in window"}
                  </span>
                </div>
              </div>

              <div className="activity-hero-spark-host">
                <span className="activity-hero-spark-label muted">
                  Prompt vs completion (time buckets)
                </span>
                {chartData.length === 0 ? (
                  <p className="muted empty-hint" style={{ margin: "0.35rem 0 0" }}>
                    No buckets yet.
                  </p>
                ) : (
                  <ResponsiveContainer width="100%" height={120}>
                    <ComposedChart
                      data={chartData}
                      margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
                    >
                      <XAxis dataKey="label" hide />
                      <YAxis hide domain={[0, "auto"]} />
                      <Tooltip
                        contentStyle={{
                          borderRadius: 10,
                          border: "1px solid var(--chart-tooltip-border)",
                          background: "var(--chart-tooltip-bg)",
                          fontSize: "0.75rem",
                        }}
                      />
                      <Area
                        type="monotone"
                        dataKey="prompt"
                        name="Prompt"
                        stackId="s"
                        stroke="var(--accent)"
                        fill="var(--accent)"
                        fillOpacity={0.18}
                        strokeWidth={1}
                        isAnimationActive={false}
                      />
                      <Area
                        type="monotone"
                        dataKey="completion"
                        name="Completion"
                        stackId="s"
                        stroke="var(--ok)"
                        fill="var(--ok)"
                        fillOpacity={0.2}
                        strokeWidth={1}
                        isAnimationActive={false}
                      />
                    </ComposedChart>
                  </ResponsiveContainer>
                )}
              </div>

              <details className="activity-hero-details activity-summary-details">
                <summary>All window metrics</summary>
                <div className="activity-hero-details-toolbar">
                  <PanelHelp content={help.activitySummary} label="Window metrics" />
                </div>
                <div style={{ overflowX: "auto", marginTop: "0.5rem" }}>
                  <table className="data-table dense activity-summary-table">
                    <thead>
                      <tr>
                        <th scope="col">
                          <TableColumnHint hint={tcol.activitySummaryMetricHint}>
                            Metric
                          </TableColumnHint>
                        </th>
                        <th scope="col">
                          <TableColumnHint hint={tcol.activitySummaryValueHint}>
                            Value
                          </TableColumnHint>
                        </th>
                        <th scope="col">
                          <TableColumnHint hint={tcol.activitySummaryNotesHint}>
                            Notes
                          </TableColumnHint>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td>Tokens / run</td>
                        <td>
                          {activityDerived.tokPerRun >= 1000
                            ? `${(activityDerived.tokPerRun / 1000).toFixed(2)}k`
                            : activityDerived.tokPerRun.toFixed(1)}
                        </td>
                        <td className="muted">Mean payload size</td>
                      </tr>
                      <tr>
                        <td>Unique models</td>
                        <td>{String(activityDerived.uniq)}</td>
                        <td className="muted">{models.length} rows in Models tab</td>
                      </tr>
                      <tr>
                        <td>Distinct threads</td>
                        <td>{activityDerived.uniqueConversations.toLocaleString()}</td>
                        <td className="muted">Non-empty conversation_id (or LM id fallback)</td>
                      </tr>
                      <tr>
                        <td>Chart buckets</td>
                        <td>
                          {activityDerived.activeBuckets} / {activityDerived.bucketCount}
                        </td>
                        <td className="muted">Buckets with ≥1 observation row</td>
                      </tr>
                      <tr>
                        <td>Prompt tokens</td>
                        <td>{activityDerived.pt.toLocaleString()}</td>
                        <td className="muted">
                          {activityDerived.promptShare.toFixed(0)}% of all tokens
                        </td>
                      </tr>
                      <tr>
                        <td>Output tokens</td>
                        <td>{activityDerived.ct.toLocaleString()}</td>
                        <td className="muted">
                          {activityDerived.completionShare.toFixed(0)}% of all tokens
                        </td>
                      </tr>
                      <tr>
                        <td>HTTP error events</td>
                        <td>{activityDerived.httpErr.toLocaleString()}</td>
                        <td className="muted">
                          From <code>events</code> (type http_error); wall window only — not filtered by
                          model/path like completion rows
                        </td>
                      </tr>
                      <tr>
                        <td>Avg out tok / thread</td>
                        <td>
                          {activityDerived.avgCompTokPerThread != null
                            ? activityDerived.avgCompTokPerThread >= 1000
                              ? `${(activityDerived.avgCompTokPerThread / 1000).toFixed(2)}k`
                              : activityDerived.avgCompTokPerThread.toFixed(1)
                            : "—"}
                        </td>
                        <td className="muted">
                          {activityDerived.uniqueConversations > 0
                            ? "Completion tokens ÷ distinct threads"
                            : "No thread ids in window"}
                        </td>
                      </tr>
                      <tr>
                        <td>Rows with thread id</td>
                        <td>{`${activityDerived.threadIdSharePct.toFixed(0)}%`}</td>
                        <td className="muted">
                          {activityDerived.nWithThreadId.toLocaleString()} /{" "}
                          {activityDerived.n.toLocaleString()} rows
                        </td>
                      </tr>
                      <tr>
                        <td>LM Studio sessions</td>
                        <td>{activityDerived.uniqueLmStudioSessions.toLocaleString()}</td>
                        <td className="muted">Distinct LM response id / chatcmpl id</td>
                      </tr>
                      <tr>
                        <td>Avg out tok / LM session</td>
                        <td>
                          {activityDerived.avgCompTokPerLmSession != null
                            ? activityDerived.avgCompTokPerLmSession >= 1000
                              ? `${(activityDerived.avgCompTokPerLmSession / 1000).toFixed(2)}k`
                              : activityDerived.avgCompTokPerLmSession.toFixed(1)
                            : "—"}
                        </td>
                        <td className="muted">
                          {activityDerived.uniqueLmStudioSessions > 0
                            ? "Completion tokens ÷ distinct LM ids"
                            : "No LM response id in window"}
                        </td>
                      </tr>
                      <tr>
                        <td>Rows with LM session id</td>
                        <td>{`${activityDerived.lmSessionSharePct.toFixed(0)}%`}</td>
                        <td className="muted">
                          {activityDerived.nWithLmSessionId.toLocaleString()} /{" "}
                          {activityDerived.n.toLocaleString()} rows
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </details>
            </div>
          ) : (
            <p className="muted activity-hero-fallback" style={{ margin: "0.75rem 0 0" }}>
              Statistics unavailable until summary loads.
            </p>
          )}
        </div>
      </header>

      <section
        className="activity-scope-toolbar"
        aria-label="Chart scope and filters"
      >
        <div className="activity-scope-kicker-row">
          <p className="activity-scope-kicker">Window & filters</p>
          <PanelHelp
            content={help.activityFilters}
            label="Scope filters"
          />
        </div>
        <div className="activity-scope-rows">
          <div className="activity-scope-row activity-scope-row--filters-top">
            <div className="activity-field activity-field--scope activity-field--time">
              <label htmlFor="activity-window">Time window</label>
              <select
                id="activity-window"
                value={hours}
                onChange={(e) => setHours(Number(e.target.value))}
              >
                {[1, 6, 12, 24, 72, 168].map((h) => (
                  <option key={h} value={h}>
                    Last {h}h
                  </option>
                ))}
              </select>
            </div>
            <div className="activity-field activity-field--scope activity-field--ingest">
              <label htmlFor="activity-ingest">Completion source</label>
              <select
                id="activity-ingest"
                value={ingestChannel}
                onChange={(e) =>
                  setIngestChannel(e.target.value as typeof ingestChannel)
                }
              >
                <option value="any">All completion rows</option>
                <option value="lms_log">LM diagnostics log only</option>
              </select>
            </div>
            {activeModelNames.length > 0 ? (
              <div
                className="activity-active-models"
                role="group"
                aria-label="Quick filter to loaded models"
              >
                <span className="activity-active-models-label">Loaded</span>
                {activeModelNames.map((name) => {
                  const on = selectedModelSet.has(name);
                  return (
                    <button
                      key={name}
                      type="button"
                      className={
                        "activity-model-quick" + (on ? " activity-model-quick--on" : "")
                      }
                      title={name}
                      onClick={() => toggleModel(name)}
                    >
                      <span
                        className="inline-block size-1.5 shrink-0 rounded-full"
                        style={{ background: modelAccent(name) }}
                        aria-hidden
                      />
                      {name}
                    </button>
                  );
                })}
                {selectedModelSet.size > 0 ? (
                  <button
                    type="button"
                    className="activity-model-quick activity-model-quick--clear"
                    onClick={() => setModelsCsv("")}
                  >
                    All models
                  </button>
                ) : null}
              </div>
            ) : null}
            <details className="activity-model-pick activity-model-pick--toolbar">
              <summary>
                <span className="activity-model-pick-title">
                  Filter to models
                </span>
                <span className="activity-model-pick-meta">
                  {selectedModelSet.size
                    ? `${selectedModelSet.size} selected`
                    : "All models"}
                  <span className="activity-model-pick-dot" aria-hidden>
                    ·
                  </span>
                  {modelOptions.length} in catalog
                </span>
              </summary>
              <div className="activity-model-pick-body">
                <label className="activity-model-csv">
                  <span className="activity-model-csv-label">
                    Comma-separated list
                  </span>
                  <input
                    value={modelsCsv}
                    onChange={(e) => setModelsCsv(e.target.value)}
                    placeholder="Leave empty for all models"
                  />
                </label>
                <div className="activity-model-grid">
                  {modelOptions.map((m) => (
                    <label key={m}>
                      <input
                        type="checkbox"
                        checked={selectedModelSet.has(m)}
                        onChange={() => toggleModel(m)}
                      />
                      <span className="activity-model-name" title={m}>
                        {m}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="activity-model-actions">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setModelsCsv("")}
                  >
                    Clear selection
                  </Button>
                </div>
              </div>
            </details>
            <p
              className="activity-scope-bucket-hint muted"
              title="Matches throughput / trends bucket sizing (maxPoints 220)."
            >
              {chartBucketHint}
            </p>
          </div>
          <div className="activity-scope-row activity-scope-row--filters-path">
            <div className="activity-field activity-field--scope activity-field--path">
              <label htmlFor="activity-path">API path prefix</label>
              <div className="activity-scope-path-wrap">
                <input
                  id="activity-path"
                  value={pathPrefix}
                  onChange={(e) => setPathPrefix(e.target.value)}
                  placeholder="/v1/chat/completions"
                  autoComplete="off"
                  spellCheck={false}
                  aria-describedby="activity-path-hint"
                />
                <div
                  className="activity-path-quick activity-path-quick--inline"
                  role="group"
                  aria-label="Common API path prefixes"
                >
                  {PATH_PREFIX_QUICK.map((pfx) => (
                    <button
                      key={pfx}
                      type="button"
                      className={
                        "activity-path-pill" +
                        (pathPrefix === pfx ? " activity-path-pill--on" : "")
                      }
                      onClick={() =>
                        setPathPrefix(pathPrefix === pfx ? "" : pfx)
                      }
                    >
                      {pfx}
                    </button>
                  ))}
                </div>
                <span className="activity-path-hint muted" id="activity-path-hint">
                  Quick picks toggle the prefix filter.
                </span>
              </div>
            </div>
          </div>
          <div className="activity-scope-row activity-scope-row--presets">
            <div className="activity-preset-chips">
              <span className="activity-preset-heading">Presets</span>
              {filterPresets.map((p) => (
                <span key={p.id} className="filter-preset-chip">
                  <button type="button" onClick={() => applyPreset(p)}>
                    {p.name}
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove preset ${p.name}`}
                    onClick={() => {
                      removeFilterPreset(p.id);
                      setFilterPresets(readUiPrefs().filterPresets);
                    }}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="activity-preset-save"
              onClick={() => {
                const name = window.prompt("Name for this filter set");
                if (!name?.trim()) return;
                appendFilterPreset({
                  name: name.trim(),
                  hours,
                  ingestChannel,
                  modelsCsv,
                  pathPrefix,
                });
                setFilterPresets(readUiPrefs().filterPresets);
              }}
            >
              Save preset
            </Button>
          </div>
        </div>
      </section>

      <div className="activity-tablist-wrap">
        <div
          className="segmented"
          role="tablist"
          aria-label="Activity sections"
        >
          <TabButton
            active={tab === "overview"}
            label="Overview"
            onClick={() => goTab("overview")}
          />
          <TabButton
            active={tab === "time"}
            label="Time"
            onClick={() => goTab("time")}
          />
          <TabButton
            active={tab === "models"}
            label="Models"
            onClick={() => goTab("models")}
          />
          <TabButton
            active={tab === "rankings"}
            label="Rankings"
            onClick={() => goTab("rankings")}
          />
          <TabButton
            active={tab === "sessions"}
            label="Sessions"
            onClick={() => goTab("sessions")}
          />
        </div>
      </div>

      {tab === "overview" && (
        <div className="activity-overview">
          {!activityDerived && loadPending ? (
            <p className="muted">Loading…</p>
          ) : null}
          {activityInsightLine ? (
            <p className="activity-dek">{activityInsightLine}</p>
          ) : null}
          {activityDerived && activityDerived.n === 0 ? (
            <p className="muted empty-hint">
              No recorded rows in this window for the current filters.
            </p>
          ) : null}

          <div className="activity-overview-grid">
            <div className="activity-overview-pane surface-quiet">
              <div className="chart-title-row">
                <h3 className="activity-card-title">Prompt cache</h3>
                <PanelHelp
                  content={{
                    purpose:
                      "Compare prompt-cache reuse from HTTP usage vs LM Studio log lines.",
                    dataSource:
                      "`completion_observations.prompt_cached_tokens` and SQLite `cache_log_events` (from `lms log stream --source server --json`).",
                    underTheHood: [
                      "API hit rate uses sums on rows where `prompt_cached_tokens` IS NOT NULL.",
                      "Log path uses regex on `server.log` JSON `data.content` lines only.",
                    ],
                    caveats:
                      "Log aggregates ignore model/path/ingestChannel filters. LM Studio often omits `cached_tokens` in JSON usage.",
                  }}
                  label="Prompt cache"
                />
              </div>
              {activityDerived ? (
                <ul
                  style={{
                    margin: "0.85rem 0 0",
                    paddingLeft: "1.15rem",
                    color: "var(--text-secondary)",
                    fontSize: "0.88rem",
                    lineHeight: 1.55,
                  }}
                >
                  <li>
                    <strong style={{ color: "var(--text)" }}>From API usage</strong>{" "}
                    (filtered):{" "}
                    {activityDerived.nWithApiCached > 0 ? (
                      <>
                        {activityDerived.sumApiCached.toLocaleString()} cached tok across{" "}
                        {activityDerived.nWithApiCached.toLocaleString()} rows
                        {activityDerived.apiCacheHitPct != null ? (
                          <>
                            {" "}
                            (~{activityDerived.apiCacheHitPct.toFixed(1)}% of prompt tok on those rows).
                          </>
                        ) : (
                          "."
                        )}
                      </>
                    ) : (
                      "no rows with `cached_tokens` in this window (LM Studio often omits the field)."
                    )}
                  </li>
                  <li>
                    <strong style={{ color: "var(--text)" }}>From LM Studio logs</strong>{" "}
                    (same wall window, not scope-filtered):{" "}
                    {activityDerived.logEvents > 0 ? (
                      <>
                        {activityDerived.logUsed.toLocaleString()} /{" "}
                        {activityDerived.logBudget.toLocaleString()} cache tok (
                        {activityDerived.logEvents.toLocaleString()} events
                        {activityDerived.logCacheHitPct != null
                          ? `, ~${activityDerived.logCacheHitPct.toFixed(1)}% reused`
                          : ""}
                        ).
                      </>
                    ) : (
                      "no cache lines recorded yet (ingest runs with the dashboard server; ensure `lms` CLI works)."
                    )}
                  </li>
                </ul>
              ) : null}
            </div>

            <section
              className="chart-surface activity-daily-card activity-overview-chart"
              aria-label="Daily token history"
            >
              <div className="chart-head">
                <h3 className="activity-card-title">Daily tokens (in / out)</h3>
                <PanelHelp
                  content={help.activityDaily}
                  label="About daily token history"
                />
              </div>
              <p
                className="muted"
                style={{ fontSize: "0.78rem", margin: "0 0 0.5rem" }}
              >
                UTC days from observation timestamps; MM-DD on axis, full date in tooltip.
              </p>
              {dailyBars.length === 0 ? (
                <p className="muted empty-hint">
                  No observation rows in this window for the current filters.
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart
                    data={dailyBars}
                    margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="day"
                      tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                      interval={
                        dailyBars.length > 14
                          ? Math.floor(dailyBars.length / 12)
                          : 0
                      }
                    />
                    <YAxis
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      width={52}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 12,
                        border: "1px solid var(--chart-tooltip-border)",
                        background: "var(--chart-tooltip-bg)",
                      }}
                      labelFormatter={(label, payload) =>
                        String(
                          (
                            payload?.[0]?.payload as
                              | { dayFull?: string }
                              | undefined
                          )?.dayFull ??
                            label ??
                            "",
                        )
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: "0.78rem" }} />
                    <Bar
                      dataKey="prompt"
                      name="Prompt"
                      stackId="d"
                      fill="var(--accent)"
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="completion"
                      name="Completion"
                      stackId="d"
                      fill="var(--ok)"
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === "time" && (
        <>
          <div
            className="segmented activity-subtab-bar"
            role="tablist"
            aria-label="Time view"
          >
            <TabButton
              active={timeSub === "throughput"}
              label="Throughput"
              onClick={() => goTimeSub("throughput")}
            />
            <TabButton
              active={timeSub === "trends"}
              label="Trends"
              onClick={() => goTimeSub("trends")}
            />
          </div>

          {timeSub === "trends" ? (
            <ActivityTrendsPanel
              baseQs={baseQs}
              visible={tab === "time" && timeSub === "trends"}
            />
          ) : null}

          {timeSub === "throughput" ? (
        <div className="chart-surface chart-card activity-throughput-card">
          <div className="chart-head">
            <div>
              <h3 className="activity-card-title">Tokens, TPS &amp; TTFT</h3>
              <p
                className="muted"
                style={{ fontSize: "0.78rem", margin: "0.25rem 0 0" }}
              >
                Scope bar applies. One model = single series (<code style={{ fontSize: "0.75rem" }}>throughputModel</code>).
                Right axis: avg TTFT (ms) when buckets have SSE timing.
              </p>
            </div>
            <PanelHelp
              content={help.activityThroughput}
              label="Throughput chart"
            />
          </div>
          <div className="activity-throughput-toolbar">
            <label
              htmlFor="activity-throughput-model"
              className="activity-field"
              style={{ marginBottom: 0 }}
            >
              <span>Series</span>
              <select
                id="activity-throughput-model"
                value={throughputModelPick}
                onChange={(e) => setThroughputModelPick(e.target.value)}
              >
                <option value="">All (filter bar)</option>
                {modelOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>
            {throughputModelPick.trim() ? (
              <span className="muted" style={{ fontSize: "0.75rem" }}>
                {tsPerModelPending
                  ? "Loading model series…"
                  : `${tsPerModel.length} buckets`}
              </span>
            ) : null}
          </div>
          {throughputModelPick.trim() &&
          tsPerModelPending &&
          throughputChartData.length === 0 ? (
            <p className="muted empty-hint">Loading…</p>
          ) : throughputChartData.length === 0 ? (
            <p className="muted empty-hint">No time buckets yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={340}>
              <ComposedChart
                data={throughputChartData}
                margin={{ top: 12, right: 56, left: 4, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <YAxis
                  yAxisId="tok"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  width={48}
                />
                <YAxis
                  yAxisId="tps"
                  orientation="right"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  width={40}
                  domain={[0, "auto"]}
                />
                <YAxis
                  yAxisId="ttft"
                  orientation="right"
                  tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                  width={36}
                  domain={[0, "auto"]}
                  offset={44}
                  tickFormatter={(v) =>
                    Number(v) >= 1000 ? `${(Number(v) / 1000).toFixed(1)}k` : `${Math.round(Number(v))}`
                  }
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: "1px solid var(--chart-tooltip-border)",
                    background: "var(--chart-tooltip-bg)",
                    boxShadow: "var(--shadow-md)",
                  }}
                  labelStyle={{ color: "var(--text)", fontWeight: 650 }}
                  formatter={(value, name, _item, _i, items) => {
                    const row = items?.[0]?.payload as
                      | { ttftSamples?: number }
                      | undefined;
                    if (name === "Avg TTFT") {
                      if (value == null) return ["—", name];
                      const ms = typeof value === "number" ? value : Number(value);
                      if (!Number.isFinite(ms)) return ["—", name];
                      const n = Number(row?.ttftSamples) || 0;
                      const s = formatMsDur(ms);
                      return n > 0 ? [`${s} (${n} samples)`, name] : [s, name];
                    }
                    if (name === "Avg TPS" || name === "Peak TPS") {
                      const n = typeof value === "number" ? value : Number(value);
                      return [Number.isFinite(n) ? n.toFixed(2) : "—", name];
                    }
                    if (
                      name === "Prompt tok" ||
                      name === "Completion tok"
                    ) {
                      const n = typeof value === "number" ? value : Number(value);
                      return [
                        Number.isFinite(n) ? n.toLocaleString() : "—",
                        name,
                      ];
                    }
                    if (name === "API cached tok") {
                      const n = typeof value === "number" ? value : Number(value);
                      return [
                        Number.isFinite(n) ? n.toLocaleString() : "—",
                        name,
                      ];
                    }
                    return [value as string | number, name];
                  }}
                />
                <Legend wrapperStyle={{ fontSize: "0.78rem" }} />
                <Area
                  yAxisId="tok"
                  type="monotone"
                  dataKey="prompt"
                  name="Prompt tok"
                  stackId="a"
                  stroke="var(--accent)"
                  fill="var(--accent)"
                  fillOpacity={0.2}
                  strokeWidth={1.2}
                  isAnimationActive={false}
                />
                <Area
                  yAxisId="tok"
                  type="monotone"
                  dataKey="completion"
                  name="Completion tok"
                  stackId="a"
                  stroke="var(--ok)"
                  fill="var(--ok)"
                  fillOpacity={0.22}
                  strokeWidth={1.2}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="tok"
                  type="monotone"
                  dataKey="apiCached"
                  name="API cached tok"
                  stroke="#34d399"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="tps"
                  type="monotone"
                  dataKey="avgTps"
                  name="Avg TPS"
                  stroke="#f472b6"
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="tps"
                  type="monotone"
                  dataKey="maxTps"
                  name="Peak TPS"
                  stroke="#c084fc"
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                  dot={false}
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="ttft"
                  type="monotone"
                  dataKey="avgTtftMs"
                  name="Avg TTFT"
                  stroke="#22d3ee"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
          ) : null}
        </>
      )}

      {tab === "models" && (
        <div className="surface-quiet">
          <div className="chart-title-row">
            <h3 className="activity-card-title">Models</h3>
            <PanelHelp
              content={help.activityModelsTable}
              label="Models table"
            />
          </div>
          {models.length === 0 ? (
            <p className="muted empty-hint">No model rows for this window.</p>
          ) : (
            <>
              {models.length > modelsTableRows.length ? (
                <p className="muted" style={{ fontSize: "0.78rem", margin: "0.75rem 0 0" }}>
                  Showing {modelsTableRows.length} of {models.length} models (cap {activityTableMaxRows} in Settings → Look &amp; feel).
                </p>
              ) : null}
              <div
                className="activity-table-scroll-wrap"
                style={{ ...activityTableScrollVars(activityTableVisRows), marginTop: "0.75rem" }}
              >
                <table className="data-table activity-models-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsModelHint}>
                          Model
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsRowsHint}>
                          Rows
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsPromptTokHint}>
                          Prompt tok
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsOutputTokHint}>
                          Output tok
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsShareHint}>
                          Share
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsApiCacheHint}>
                          API cache
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsAvgTpsHint}>
                          Avg TPS
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityModelsAvgTtftHint}>
                          Avg TTFT
                        </TableColumnHint>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {modelsTableRows.map((r) => {
                    const share =
                      modelsOutTokTotal > 0
                        ? (
                            (100 * r.completion_tokens) /
                            modelsOutTokTotal
                          ).toFixed(1)
                        : "—";
                    const ttftN = Number(r.ttft_samples) || 0;
                    const ttftMs =
                      r.avg_ttft_ms != null &&
                      Number.isFinite(Number(r.avg_ttft_ms)) &&
                      ttftN > 0
                        ? Number(r.avg_ttft_ms)
                        : null;
                    const nCached = Number(r.n_with_api_cached) || 0;
                    const sumCached = Number(r.sum_api_cached_tokens) || 0;
                    const cacheCell =
                      nCached > 0
                        ? `${sumCached.toLocaleString()} tok (${nCached} rows, ${((100 * sumCached) / Math.max(1, r.prompt_tokens)).toFixed(1)}% of prompt)`
                        : "—";
                    return (
                      <tr key={r.model}>
                        <td title={r.model}>{r.model}</td>
                        <td>{r.n.toLocaleString()}</td>
                        <td>{r.prompt_tokens.toLocaleString()}</td>
                        <td>{r.completion_tokens.toLocaleString()}</td>
                        <td>{share === "—" ? "—" : `${share}%`}</td>
                        <td title="Rows where usage included cached_tokens">{cacheCell}</td>
                        <td>{Number(r.avg_tps).toFixed(1)}</td>
                        <td title={ttftN > 0 ? `${ttftN} rows with TTFT` : undefined}>
                          {formatMsDur(ttftMs)}
                        </td>
                      </tr>
                    );
                  })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      {tab === "rankings" && (
        <>
          <div
            className="segmented activity-subtab-bar"
            role="tablist"
            aria-label="Rankings view"
          >
            <TabButton
              active={rankingsSub === "leaderboards"}
              label="Leaderboards"
              onClick={() => goRankingsSub("leaderboards")}
            />
            <TabButton
              active={rankingsSub === "patterns"}
              label="Patterns"
              onClick={() => goRankingsSub("patterns")}
            />
          </div>

          {rankingsSub === "leaderboards" ? (
        <>
          {!boards ? (
            <p className="muted">Loading…</p>
          ) : (
            <div className="surface-quiet">
              <div className="chart-title-row">
                <h3 className="activity-card-title">Top models</h3>
                <PanelHelp
                  content={help.activityLeaderboards}
                  label="Leaderboards"
                />
              </div>
              <div
                className="segmented activity-lb-tabs"
                role="tablist"
                aria-label="Leaderboard metric"
              >
                <TabButton
                  active={lbTab === "total"}
                  label="Total tok"
                  onClick={() => setLbTab("total")}
                />
                <TabButton
                  active={lbTab === "prompt"}
                  label="Prompt"
                  onClick={() => setLbTab("prompt")}
                />
                <TabButton
                  active={lbTab === "completion"}
                  label="Completion"
                  onClick={() => setLbTab("completion")}
                />
                <TabButton
                  active={lbTab === "tps"}
                  label="Avg TPS"
                  onClick={() => setLbTab("tps")}
                />
                <TabButton
                  active={lbTab === "ttft"}
                  label="Avg TTFT"
                  onClick={() => setLbTab("ttft")}
                />
              </div>
              <div
                className="activity-leader-scroll-wrap"
                style={{ ...activityTableScrollVars(activityTableVisRows), marginTop: "0.65rem" }}
              >
                <ActivityLeaderboardList boards={boards} tab={lbTab} />
              </div>
            </div>
          )}
        </>
          ) : null}

          {rankingsSub === "patterns" ? (
        <div className="surface-quiet activity-patterns-card">
          <div className="chart-title-row">
            <h3 className="activity-card-title">Hour × weekday patterns</h3>
            <PanelHelp content={help.activityPatterns} label="Patterns" />
          </div>
          <p
            className="muted"
            style={{ fontSize: "0.78rem", margin: "0 0 0.65rem" }}
          >
            Rows Sun–Sat, hours 0–23 (UTC). Pick a metric; switch heatmap vs hour profile (sums metric across weekdays in the window).
          </p>
          <div className="activity-patterns-toolbar">
            <label className="activity-field" style={{ marginBottom: 0 }}>
              <span>Metric</span>
              <select
                value={calMetric}
                onChange={(e) => setCalMetric(e.target.value as CalMetricKey)}
                aria-label="Calendar metric"
              >
                {CAL_METRIC_OPTIONS.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="segmented" role="tablist" aria-label="Pattern view">
              <TabButton
                active={patternsView === "heatmap"}
                label="Heatmap"
                onClick={() => setPatternsView("heatmap")}
              />
              <TabButton
                active={patternsView === "profile"}
                label="Hour profile"
                onClick={() => setPatternsView("profile")}
              />
            </div>
          </div>
          {patternsView === "heatmap" ? (
            <ActivityCalendarHeatmap
              title={calMetricMeta.label}
              helpContent={help.activityCalendar}
              helpLabel="Calendar heatmap"
              subtitle={`${calMetricMeta.unit} per cell; color = relative peak in this window.`}
              unitLabel={calMetricMeta.unit}
              rows={cal}
              metric={calMetric}
              accentVar={calMetricMeta.accent}
            />
          ) : (
            <div style={{ marginTop: "0.75rem" }}>
              <p
                className="muted"
                style={{ fontSize: "0.75rem", marginBottom: "0.5rem" }}
              >
                Sum of <strong>{calMetricMeta.unit}</strong> per clock hour (0–23) across the window (not normalized by weekday count).
              </p>
              {hourProfileData.every((d) => d.v === 0) ? (
                <p className="muted empty-hint">
                  No data for this metric in the window.
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart
                    data={hourProfileData}
                    margin={{ top: 8, right: 12, left: 4, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="hour"
                      tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                      label={{
                        value: "Hour (UTC)",
                        position: "insideBottom",
                        offset: -2,
                        fill: "var(--chart-axis)",
                        fontSize: 10,
                      }}
                    />
                    <YAxis
                      tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                      width={52}
                    />
                    <Tooltip
                      contentStyle={{
                        borderRadius: 12,
                        border: "1px solid var(--chart-tooltip-border)",
                        background: "var(--chart-tooltip-bg)",
                      }}
                    />
                    <Bar
                      dataKey="v"
                      name={calMetricMeta.label}
                      fill={calMetricMeta.accent}
                      isAnimationActive={false}
                      radius={[3, 3, 0, 0]}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          )}
        </div>
          ) : null}
        </>
      )}

      {tab === "sessions" && (
        <>
          <div
            className="segmented activity-subtab-bar"
            role="tablist"
            aria-label="Session view"
          >
            <TabButton
              active={sessionsSub === "threads"}
              label="Threads"
              onClick={() => goSessionsSub("threads")}
            />
            <TabButton
              active={sessionsSub === "lm_sessions"}
              label="LM sessions"
              onClick={() => goSessionsSub("lm_sessions")}
            />
          </div>

          {sessionsSub === "threads" ? (
        <section
          className="surface-quiet activity-sessions-section"
          aria-label="Per-conversation activity"
        >
            <div className="chart-title-row">
              <h3 className="activity-card-title">Per-conversation activity</h3>
              <PanelHelp
                content={help.activityConversations}
                label="Threads"
              />
            </div>
            <p
              className="muted"
              style={{ fontSize: "0.78rem", margin: "0 0 0.75rem" }}
            >
              By <code>conversation_id</code> when set, else <code>lm_studio_session_id</code>.{" "}
              <strong>LM ids</strong> = distinct LM completion ids in the thread.
            </p>
            {!summary && loadPending ? (
              <p className="muted">Loading…</p>
            ) : conversationRows.length === 0 ? (
              <p className="muted empty-hint">
                No threads for this window or filters. Widen the range, clear filters, or check ingest in Settings.
              </p>
            ) : (
              <>
                {rowsHitCap(conversationRows.length, activityTableMaxRows) ? (
                  <p className="muted" style={{ fontSize: "0.78rem", margin: "0 0 0.5rem" }}>
                    First {activityTableMaxRows} threads by last activity. Raise the row cap in Look &amp; feel for more.
                  </p>
                ) : null}
                <div
                  className="activity-table-scroll-wrap"
                  style={activityTableScrollVars(activityTableVisRows)}
                >
                  <table className="data-table dense activity-session-table">
                    <thead>
                    <tr>
                      <th scope="col">
                        <TableColumnHint
                          hint={tcol.activityConvConversationIdHint}
                        >
                          Conversation id
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvLmIdsHint}>
                          LM ids
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvRowsHint}>
                          Rows
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvPromptTokHint}>
                          Prompt tok
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvOutputTokHint}>
                          Output tok
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvAvgTpsHint}>
                          Avg TPS
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint
                          hint={tcol.activityConvLastActivityHint}
                        >
                          Last activity
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvWallSpanHint}>
                          Wall span
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvAvgTtftHint}>
                          Avg TTFT
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvAvgStreamHint}>
                          Avg stream
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityConvApiCachedHint}>
                          API cached
                        </TableColumnHint>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {conversationRows.map((r) => {
                      const cid = r.conversation_id;
                      const cidShort =
                        cid.length > 36
                          ? `${cid.slice(0, 20)}…${cid.slice(-10)}`
                          : cid;
                      const avgTps = r.avg_tps;
                      const nCached = Number(r.n_with_api_cached) || 0;
                      const sumCached = Number(r.sum_api_cached_tokens) || 0;
                      const cacheCell =
                        nCached > 0
                          ? `${sumCached.toLocaleString()} / ${Number(r.prompt_tokens).toLocaleString()} prompt (${nCached} rows)`
                          : "—";
                      return (
                        <tr key={cid}>
                          <td>
                            <code
                              className="activity-session-id"
                              title={cid}
                              style={{ fontSize: "0.72rem" }}
                            >
                              {cidShort}
                            </code>
                          </td>
                          <td title="Distinct LM completion ids in this thread">
                            {Number(r.n_lm_sessions).toLocaleString()}
                          </td>
                          <td>{Number(r.n).toLocaleString()}</td>
                          <td>{Number(r.prompt_tokens).toLocaleString()}</td>
                          <td>
                            {Number(r.completion_tokens).toLocaleString()}
                          </td>
                          <td>
                            {avgTps != null && Number.isFinite(Number(avgTps))
                              ? Number(avgTps).toFixed(2)
                              : "—"}
                          </td>
                          <td>{formatChartAxisTime(Number(r.last_ts))}</td>
                          <td>{formatMsDur(Number(r.wall_span_ms))}</td>
                          <td>{formatMsDur(r.avg_ttft_ms)}</td>
                          <td>{formatMsDur(r.avg_stream_ms)}</td>
                          <td title="Sum of cached prompt tokens where LM reported them">
                            {cacheCell}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
        </section>
          ) : null}

          {sessionsSub === "lm_sessions" ? (
        <section
          className="surface-quiet activity-sessions-section"
          aria-label="LM session statistics"
        >
          <div className="chart-title-row">
            <h3 className="activity-card-title">Per-session activity</h3>
            <PanelHelp
              content={help.activitySessions}
              label="LM sessions"
            />
          </div>
          <p
            className="muted"
            style={{ fontSize: "0.78rem", margin: "0 0 0.75rem" }}
          >
            By <code>lm_studio_session_id</code> (LM ids or burst synthetics — see help). TTFT/stream need SSE timing on rows.
          </p>
          {!summary && loadPending ? (
            <p className="muted">Loading…</p>
          ) : sessionRows.length === 0 ? (
            <p className="muted empty-hint">
              No sessions for this window or filters. Widen the range, clear filters, or enable model log ingest.
            </p>
          ) : (
            <>
              {rowsHitCap(sessionRows.length, activityTableMaxRows) ? (
                <p className="muted" style={{ fontSize: "0.78rem", margin: "0 0 0.5rem" }}>
                  First {activityTableMaxRows} sessions by last activity. Raise the row cap in Look &amp; feel for more.
                </p>
              ) : null}
              <div
                className="activity-table-scroll-wrap"
                style={activityTableScrollVars(activityTableVisRows)}
              >
                <table className="data-table dense activity-session-table">
                  <thead>
                    <tr>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmSessionIdHint}>
                          Session id
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmRowsHint}>
                          Rows
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmPromptTokHint}>
                          Prompt tok
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmOutputTokHint}>
                          Output tok
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmAvgTpsHint}>
                          Avg TPS
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmLastActivityHint}>
                          Last activity
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmWallSpanHint}>
                          Wall span
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmAvgTtftHint}>
                          Avg TTFT
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmAvgStreamHint}>
                          Avg stream
                        </TableColumnHint>
                      </th>
                      <th scope="col">
                        <TableColumnHint hint={tcol.activityLmApiCachedHint}>
                          API cached
                        </TableColumnHint>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {sessionRows.map((r) => {
                      const sid = r.lm_studio_session_id;
                      const sidShort =
                        sid.length > 40
                          ? `${sid.slice(0, 22)}…${sid.slice(-12)}`
                          : sid;
                      const avgTps = r.avg_tps;
                      const nCached = Number(r.n_with_api_cached) || 0;
                      const sumCached = Number(r.sum_api_cached_tokens) || 0;
                      const cacheCell =
                        nCached > 0
                          ? `${sumCached.toLocaleString()} / ${Number(r.prompt_tokens).toLocaleString()} prompt (${nCached} rows)`
                          : "—";
                      return (
                        <tr key={sid}>
                          <td>
                            <code
                              className="activity-session-id"
                              title={sid}
                              style={{ fontSize: "0.72rem" }}
                            >
                              {sidShort}
                            </code>
                          </td>
                          <td>{Number(r.n).toLocaleString()}</td>
                          <td>{Number(r.prompt_tokens).toLocaleString()}</td>
                          <td>{Number(r.completion_tokens).toLocaleString()}</td>
                          <td>
                            {avgTps != null && Number.isFinite(Number(avgTps))
                              ? Number(avgTps).toFixed(2)
                              : "—"}
                          </td>
                          <td>{formatChartAxisTime(Number(r.last_ts))}</td>
                          <td>{formatMsDur(Number(r.wall_span_ms))}</td>
                          <td>{formatMsDur(r.avg_ttft_ms)}</td>
                          <td>{formatMsDur(r.avg_stream_ms)}</td>
                          <td title="Sum of cached prompt tokens where LM reported them">
                            {cacheCell}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
          ) : null}
        </>
      )}
    </div>
  );
}
