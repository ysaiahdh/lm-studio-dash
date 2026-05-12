import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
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
import { isAbortError } from "../lib/errors";
import { formatChartAxisTime } from "../lib/format";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import {
  appendFilterPreset,
  readUiPrefs,
  removeFilterPreset,
  type ActivityFilterPreset,
} from "../lib/uiPrefs";

const PATH_PREFIX_QUICK = ["/v1/chat/completions", "/api/v0/chat/completions", "/v1/embeddings"];

type Tab = "summary" | "throughput" | "models" | "leaderboards" | "calendar";

type SummaryRow = {
  n: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens?: number;
  avg_tps: number;
  avg_tps_nonempty?: number;
  max_tps?: number;
  tps_samples?: number;
  http_errors: number;
  unique_models: number;
  median_tps?: number | null;
};

type TsRow = {
  bucket_ts: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number;
  max_tps: number;
  completion_n: number;
};

type ModelRow = {
  model: string;
  n: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number;
};

type Boards = {
  topByCompletionTokens: { model: string; completion_tokens: number; n: number }[];
  topByAvgTps: { model: string; avg_tps: number; n: number }[];
};

type CalRow = { hour: number; dow: number; n: number; completion_tokens: number };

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

function ActivityKpi({
  label,
  value,
  hint,
  wide,
}: {
  label: string;
  value: string;
  hint?: string;
  wide?: boolean;
}) {
  return (
    <div className={"activity-kpi-tile" + (wide ? " activity-kpi-tile--wide" : "")}>
      <span className="activity-kpi-label">{label}</span>
      <span className="activity-kpi-value">{value}</span>
      {hint ? <span className="activity-kpi-hint">{hint}</span> : null}
    </div>
  );
}

export default function Activity() {
  const reportError = useReportError();
  const prefs0 = readUiPrefs();
  const [hours, setHours] = useState<number>(prefs0.activityDefaultHours);
  const [modelsCsv, setModelsCsv] = useState("");
  const [viaProxy, setViaProxy] = useState<"any" | "true" | "false">("any");
  const [pathPrefix, setPathPrefix] = useState("");
  const [tab, setTab] = useState<Tab>("summary");
  const [loadPending, setLoadPending] = useState(true);
  const [catalog, setCatalog] = useState<string[]>([]);
  const [filterPresets, setFilterPresets] = useState<ActivityFilterPreset[]>(prefs0.filterPresets);

  const [summary, setSummary] = useState<SummaryRow | null>(null);

  const [ts, setTs] = useState<TsRow[]>([]);

  const [models, setModels] = useState<ModelRow[]>([]);

  const [boards, setBoards] = useState<Boards | null>(null);

  const [cal, setCal] = useState<CalRow[]>([]);

  const range = useMemo(() => {
    const to = Date.now();
    const from = to - hours * 3600000;
    return { from, to };
  }, [hours]);

  const baseQs = useMemo(() => {
    const q = new URLSearchParams({
      from: String(range.from),
      to: String(range.to),
      viaProxy,
    });
    if (modelsCsv.trim()) q.set("models", modelsCsv.trim());
    if (pathPrefix.trim()) q.set("pathPrefix", pathPrefix.trim());
    return q;
  }, [range.from, range.to, viaProxy, modelsCsv, pathPrefix]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setLoadPending(true);
      try {
        const tsQ = new URLSearchParams(baseQs);
        tsQ.set("maxPoints", "220");
        const [s, t, m, b, c] = await Promise.all([
          apiFetch<SummaryRow>(`/api/analytics/summary?${baseQs}`, { signal }),
          apiFetch<{ bucketMs: number; rows: TsRow[] }>(`/api/analytics/timeseries?${tsQ}`, { signal }),
          apiFetch<{ rows: ModelRow[] }>(`/api/analytics/models?${baseQs}`, { signal }),
          apiFetch<Boards>(`/api/analytics/leaderboards?${baseQs}`, { signal }),
          apiFetch<{ rows: CalRow[] }>(`/api/analytics/calendar?${baseQs}`, { signal }),
        ]);
        setSummary(s);
        setTs(t.rows);
        setModels(m.rows);
        setBoards(b);
        setCal(c.rows);
      } catch (e) {
        if (isAbortError(e)) return;
        reportError(e instanceof Error ? e.message : String(e), { title: "Activity" });
        setSummary(null);
        setTs([]);
        setModels([]);
        setBoards(null);
        setCal([]);
      } finally {
        setLoadPending(false);
      }
    },
    [baseQs, reportError]
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  const chartData = useMemo(
    () =>
      ts.map((r) => ({
        label: formatChartAxisTime(r.bucket_ts),
        prompt: r.prompt_tokens,
        completion: r.completion_tokens,
        avgTps: Number(r.avg_tps) || 0,
        maxTps: Number(r.max_tps) || 0,
        runs: r.completion_n,
      })),
    [ts]
  );

  const heat = useMemo(() => {
    const grid: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
    for (const r of cal) {
      if (r.hour >= 0 && r.hour < 24 && r.dow >= 0 && r.dow < 7) {
        grid[r.dow][r.hour] += r.completion_tokens;
      }
    }
    const max = Math.max(1, ...grid.flat());
    return { grid, max };
  }, [cal]);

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
    const avgTpsNe = Number(summary.avg_tps_nonempty);
    const avgTpsNonempty = Number.isFinite(avgTpsNe) ? avgTpsNe : avgTps;
    const maxTpsDb = Number(summary.max_tps);
    const tpsSamples = Number(summary.tps_samples);
    const peakFromBuckets = ts.reduce((m, r) => Math.max(m, Number(r.max_tps) || 0), 0);
    const maxTps =
      Number.isFinite(maxTpsDb) && maxTpsDb > 0
        ? Math.max(maxTpsDb, peakFromBuckets)
        : Math.max(peakFromBuckets, maxTpsDb || 0);
    const activeBuckets = ts.filter((r) => (Number(r.completion_n) || 0) > 0).length;
    const dowLabels = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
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
    const promptShare = tt > 0 ? (100 * pt) / tt : 0;
    const completionShare = tt > 0 ? (100 * ct) / tt : 0;
    return {
      n,
      pt,
      ct,
      tt,
      httpErr,
      uniq,
      avgTps,
      avgTpsNonempty,
      maxTps,
      tpsSamples: Number.isFinite(tpsSamples) ? tpsSamples : 0,
      tokPerRun: n > 0 ? tt / n : 0,
      runsPerHour: hours > 0 ? n / hours : 0,
      activeBuckets,
      bucketCount: ts.length,
      heatPeakLabel: peakV > 0 ? `${dowLabels[peakD]} · ${peakH}:00` : "—",
      heatPeakTok: peakV,
      promptShare,
      completionShare,
    };
  }, [summary, ts, heat, hours]);

  const modelsOutTokTotal = useMemo(
    () => models.reduce((s, r) => s + (Number(r.completion_tokens) || 0), 0),
    [models]
  );

  useEffect(() => {
    const ac = new AbortController();
    const from = Date.now() - 30 * 24 * 3600000;
    const qs = new URLSearchParams({
      from: String(from),
      to: String(Date.now()),
      viaProxy: "any",
    });
    void apiFetch<{ rows: { model: string }[] }>(`/api/analytics/models?${qs}`, { signal: ac.signal })
      .then((r) => setCatalog(r.rows.map((x) => x.model).filter(Boolean)))
      .catch(() => {});
    return () => ac.abort();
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
    for (const m of selectedModelSet) s.add(m);
    return [...s].sort((a, b) => a.localeCompare(b));
  }, [models, catalog, selectedModelSet]);

  const applyPreset = useCallback((p: ActivityFilterPreset) => {
    setHours(p.hours);
    setViaProxy(p.viaProxy);
    setModelsCsv(p.modelsCsv);
    setPathPrefix(p.pathPrefix);
  }, []);

  const toggleModel = (key: string) => {
    const next = new Set(selectedModelSet);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setModelsCsv([...next].join(","));
  };

  const lbTokBarMax = useMemo(
    () => Math.max(1, boards?.topByCompletionTokens[0]?.completion_tokens ?? 0),
    [boards]
  );
  const lbTpsBarMax = useMemo(
    () => Math.max(1, boards?.topByAvgTps[0]?.avg_tps ?? 0),
    [boards]
  );

  const setTabTo = (t: Tab) => () => setTab(t);

  return (
    <div className="activity-shell mx-auto flex max-w-[1320px] flex-col gap-6 px-4 py-6 md:px-6">
      <header className="activity-hero">
        <div className="activity-hero-inner">
          <p className="activity-hero-kicker">Analytics</p>
          <h1 className="activity-hero-title">Activity</h1>
          <p className="activity-hero-sub">
            Completion traffic, token economics, and model mix for the LM Studio proxy — tuned with filters
            below.
          </p>
          <span className="activity-hero-window">{formatActivityWindow(range.from, range.to)}</span>
        </div>
      </header>

      <div className="card activity-filter-card">
        <div className="chart-title-row">
          <h3 className="activity-card-title" style={{ margin: 0 }}>
            Filters
          </h3>
          <PanelHelp content={help.activityFilters} label="About analytics filters" />
        </div>
        <div className="activity-filter-fields">
          <div className="activity-field">
            <label htmlFor="activity-window">Window</label>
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
          <div className="activity-field">
            <label htmlFor="activity-via">Via proxy</label>
            <select
              id="activity-via"
              value={viaProxy}
              onChange={(e) => setViaProxy(e.target.value as typeof viaProxy)}
            >
              <option value="any">Any</option>
              <option value="true">Proxy only</option>
              <option value="false">Direct only</option>
            </select>
          </div>
          <div className="activity-field">
            <label htmlFor="activity-path">Path prefix</label>
            <input
              id="activity-path"
              value={pathPrefix}
              onChange={(e) => setPathPrefix(e.target.value)}
              placeholder="/v1/chat/completions"
            />
            <div className="path-prefix-chips" role="group" aria-label="Quick path prefixes">
              {PATH_PREFIX_QUICK.map((pfx) => (
                <button
                  key={pfx}
                  type="button"
                  className={"segment" + (pathPrefix === pfx ? " segment-active" : "")}
                  onClick={() => setPathPrefix(pathPrefix === pfx ? "" : pfx)}
                >
                  {pfx}
                </button>
              ))}
            </div>
          </div>
        </div>
        <details className="activity-model-pick">
          <summary>
            Models filter · {selectedModelSet.size ? `${selectedModelSet.size} in CSV` : "all models"} ·{" "}
            {modelOptions.length} known names
          </summary>
          <label style={{ display: "block", marginBottom: "0.45rem" }}>
            <span className="muted" style={{ fontSize: "0.72rem" }}>
              Comma-separated (advanced)
            </span>
            <input
              value={modelsCsv}
              onChange={(e) => setModelsCsv(e.target.value)}
              placeholder="leave empty for all"
              style={{ marginTop: "0.2rem" }}
            />
          </label>
          <div className="activity-model-grid">
            {modelOptions.map((m) => (
              <label key={m}>
                <input
                  type="checkbox"
                  checked={selectedModelSet.has(m)}
                  onChange={() => toggleModel(m)}
                  style={{ width: "auto", marginTop: "0.15rem" }}
                />
                <span style={{ wordBreak: "break-all" }} title={m}>
                  {m}
                </span>
              </label>
            ))}
          </div>
          <div className="row" style={{ marginTop: "0.45rem" }}>
            <button type="button" onClick={() => setModelsCsv("")}>
              Clear model filter
            </button>
          </div>
        </details>
        <div className="filter-preset-row">
          <span className="muted" style={{ fontSize: "0.78rem" }}>
            Presets
          </span>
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
          <button
            type="button"
            className="primary"
            style={{ padding: "0.28rem 0.55rem", fontSize: "0.72rem" }}
            onClick={() => {
              const name = window.prompt("Name for this filter set");
              if (!name?.trim()) return;
              appendFilterPreset({ name: name.trim(), hours, viaProxy, modelsCsv, pathPrefix });
              setFilterPresets(readUiPrefs().filterPresets);
            }}
          >
            Save preset
          </button>
        </div>
      </div>

      <section className="flex flex-col gap-3" aria-label="Window statistics">
        <div className="chart-title-row" style={{ marginBottom: 0 }}>
          <h2 className="activity-card-title" style={{ margin: 0, fontSize: "1.05rem" }}>
            Window statistics
          </h2>
          <span className="muted" style={{ fontSize: "0.72rem" }}>
            Updates when filters change
          </span>
        </div>
        {loadPending && !activityDerived ? (
          <div className="activity-kpi-grid">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="activity-kpi-tile">
                <span className="activity-kpi-label">…</span>
                <span className="activity-kpi-value muted">Loading</span>
              </div>
            ))}
          </div>
        ) : activityDerived ? (
          <div className="activity-kpi-grid">
            <ActivityKpi
              label="Completions"
              value={activityDerived.n.toLocaleString()}
              hint={`${activityDerived.runsPerHour.toFixed(1)} / hour in window`}
            />
            <ActivityKpi
              label="Total tokens"
              value={activityDerived.tt.toLocaleString()}
              hint="Prompt + completion"
            />
            <ActivityKpi
              label="Output tokens"
              value={activityDerived.ct.toLocaleString()}
              hint={`${activityDerived.completionShare.toFixed(0)}% of all tokens`}
            />
            <ActivityKpi
              label="Prompt tokens"
              value={activityDerived.pt.toLocaleString()}
              hint={`${activityDerived.promptShare.toFixed(0)}% of all tokens`}
            />
            <ActivityKpi
              label="Tokens / run"
              value={activityDerived.tokPerRun >= 1000 ? `${(activityDerived.tokPerRun / 1000).toFixed(2)}k` : activityDerived.tokPerRun.toFixed(1)}
              hint="Mean payload size"
            />
            <ActivityKpi
              label="Peak TPS"
              value={activityDerived.maxTps.toFixed(1)}
              hint="Max observed decode speed"
            />
            <ActivityKpi
              label="Avg TPS"
              value={activityDerived.avgTps.toFixed(2)}
              hint={
                activityDerived.tpsSamples > 0
                  ? `${activityDerived.tpsSamples} runs with TPS · nonempty avg ${activityDerived.avgTpsNonempty.toFixed(2)}`
                  : "Including null TPS rows"
              }
            />
            <ActivityKpi
              label="Unique models"
              value={String(activityDerived.uniq)}
              hint={`${models.length} rows in breakdown table`}
            />
            <ActivityKpi
              label="HTTP errors"
              value={String(activityDerived.httpErr)}
              hint="Event log (not per-completion)"
            />
            <ActivityKpi
              label="Chart buckets"
              value={`${activityDerived.activeBuckets} / ${activityDerived.bucketCount}`}
              hint="Buckets with ≥1 completion"
            />
            <ActivityKpi
              label="Heatmap peak"
              value={activityDerived.heatPeakTok > 0 ? activityDerived.heatPeakTok.toLocaleString() : "—"}
              hint={activityDerived.heatPeakTok > 0 ? `${activityDerived.heatPeakLabel} · completion tok` : "No calendar density"}
              wide
            />
          </div>
        ) : (
          <p className="muted" style={{ margin: 0 }}>
            Statistics unavailable until summary loads.
          </p>
        )}
      </section>

      <div className="activity-tablist-wrap">
        <div className="segmented" role="tablist" aria-label="Activity sections">
          <TabButton active={tab === "summary"} label="Summary" onClick={setTabTo("summary")} />
          <TabButton active={tab === "throughput"} label="Throughput" onClick={setTabTo("throughput")} />
          <TabButton active={tab === "models"} label="Models" onClick={setTabTo("models")} />
          <TabButton active={tab === "leaderboards"} label="Leaderboards" onClick={setTabTo("leaderboards")} />
          <TabButton active={tab === "calendar"} label="Calendar" onClick={setTabTo("calendar")} />
        </div>
      </div>

      {tab === "summary" && (
        <div className="card">
          <div className="chart-title-row">
            <h3 className="activity-card-title">Window insights</h3>
            <PanelHelp content={help.activitySummary} label="About summary metrics" />
          </div>
          {!activityDerived && loadPending ? <p className="muted">Loading…</p> : null}
          {activityDerived && activityDerived.n > 0 ? (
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
                Throughput sits at{" "}
                <strong style={{ color: "var(--text)" }}>{activityDerived.runsPerHour.toFixed(1)}</strong>{" "}
                completions/hour with{" "}
                <strong style={{ color: "var(--text)" }}>{activityDerived.tokPerRun.toFixed(0)}</strong>{" "}
                tokens on average each run.
              </li>
              <li>
                Decode headroom peaks at{" "}
                <strong style={{ color: "var(--text)" }}>{activityDerived.maxTps.toFixed(1)}</strong> TPS; mean
                stream speed is <strong style={{ color: "var(--text)" }}>{activityDerived.avgTps.toFixed(2)}</strong>{" "}
                TPS overall
                {activityDerived.tpsSamples > 0
                  ? ` and ${activityDerived.avgTpsNonempty.toFixed(2)} when TPS was recorded (${activityDerived.tpsSamples} runs).`
                  : "."}
              </li>
              <li>
                Calendar density peaks on{" "}
                <strong style={{ color: "var(--text)" }}>
                  {activityDerived.heatPeakTok > 0 ? activityDerived.heatPeakLabel : "quiet hours"}
                </strong>
                {activityDerived.heatPeakTok > 0
                  ? ` with ${activityDerived.heatPeakTok.toLocaleString()} completion tokens logged in that slot.`
                  : " — widen the window or keep collecting data."}
              </li>
            </ul>
          ) : null}
          {activityDerived && activityDerived.n === 0 ? (
            <p className="muted empty-hint">No completions in this window for the current filters.</p>
          ) : null}
        </div>
      )}

      {tab === "throughput" && (
        <div className="card chart-card">
          <div className="chart-head">
            <h3 className="activity-card-title">Tokens &amp; TPS</h3>
            <PanelHelp content={help.activityThroughput} label="About throughput chart" />
          </div>
          {chartData.length === 0 ? (
            <p className="muted empty-hint">No time buckets yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={340}>
              <ComposedChart data={chartData} margin={{ top: 12, right: 18, left: 4, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                  interval="preserveStartEnd"
                  minTickGap={24}
                />
                <YAxis yAxisId="tok" tick={{ fill: "var(--chart-axis)", fontSize: 11 }} width={48} />
                <YAxis
                  yAxisId="tps"
                  orientation="right"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  width={44}
                  domain={[0, "auto"]}
                />
                <Tooltip
                  contentStyle={{
                    borderRadius: 12,
                    border: "1px solid var(--chart-tooltip-border)",
                    background: "var(--chart-tooltip-bg)",
                    boxShadow: "var(--shadow-md)",
                  }}
                  labelStyle={{ color: "var(--text)", fontWeight: 650 }}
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
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      )}

      {tab === "models" && (
        <div className="card">
          <div className="chart-title-row">
            <h3 className="activity-card-title">Models</h3>
            <PanelHelp content={help.activityModelsTable} label="About models table" />
          </div>
          {models.length === 0 ? (
            <p className="muted empty-hint">No model rows for this window.</p>
          ) : (
            <div style={{ overflowX: "auto", marginTop: "0.75rem" }}>
              <table className="data-table activity-models-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Runs</th>
                    <th>Prompt tok</th>
                    <th>Output tok</th>
                    <th>Share</th>
                    <th>Avg TPS</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((r) => {
                    const share =
                      modelsOutTokTotal > 0
                        ? ((100 * r.completion_tokens) / modelsOutTokTotal).toFixed(1)
                        : "—";
                    return (
                      <tr key={r.model}>
                        <td title={r.model}>{r.model}</td>
                        <td>{r.n.toLocaleString()}</td>
                        <td>{r.prompt_tokens.toLocaleString()}</td>
                        <td>{r.completion_tokens.toLocaleString()}</td>
                        <td>{share === "—" ? "—" : `${share}%`}</td>
                        <td>{Number(r.avg_tps).toFixed(1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "leaderboards" && (
        <>
          {!boards ? (
            <p className="muted">Loading…</p>
          ) : (
            <div className="grid cols-2">
              <div className="card">
                <div className="chart-title-row">
                  <h3 className="activity-card-title">By output tokens</h3>
                  <PanelHelp content={help.activityLeaderboards} label="About leaderboards" />
                </div>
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
                          style={{ width: `${(100 * r.completion_tokens) / lbTokBarMax}%` }}
                        />
                      </div>
                      <div className="activity-leader-stat">
                        <span className="activity-leader-stat-val">
                          {r.completion_tokens.toLocaleString()} tok
                        </span>
                        <span className="activity-leader-stat-sub">{r.n.toLocaleString()} runs</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
              <div className="card">
                <div className="chart-title-row">
                  <h3 className="activity-card-title">By avg TPS (≥3 samples)</h3>
                </div>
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
                          style={{ width: `${(100 * Number(r.avg_tps)) / lbTpsBarMax}%` }}
                        />
                      </div>
                      <div className="activity-leader-stat">
                        <span className="activity-leader-stat-val">{Number(r.avg_tps).toFixed(1)} TPS</span>
                        <span className="activity-leader-stat-sub">{r.n.toLocaleString()} runs</span>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </>
      )}

      {tab === "calendar" && (
        <div className="card">
          <div className="chart-title-row">
            <h3 className="activity-card-title">Completion tokens · hour × weekday</h3>
            <PanelHelp content={help.activityCalendar} label="About calendar heatmap" />
          </div>
          <p className="muted" style={{ fontSize: "0.78rem", marginBottom: 0 }}>
            Rows Sun–Sat, columns hour 0–23 (local time, SQLite strftime).
          </p>
          {activityDerived && activityDerived.heatPeakTok > 0 ? (
            <div className="activity-cal-legend">
              <span>
                Busiest slot: <strong>{activityDerived.heatPeakLabel}</strong>
              </span>
              <span>
                Peak volume: <strong>{activityDerived.heatPeakTok.toLocaleString()}</strong> completion tokens
              </span>
              <span>
                Intensity scaled to max cell <strong>{heat.max.toLocaleString()}</strong> completion tokens
              </span>
            </div>
          ) : null}
          <div style={{ overflowX: "auto", marginTop: "0.5rem" }}>
            <table className="data-table dense">
              <thead>
                <tr>
                  <th>Dow</th>
                  {Array.from({ length: 24 }, (_, h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d, di) => (
                  <tr key={d}>
                    <td>{d}</td>
                    {Array.from({ length: 24 }, (_, hi) => {
                      const v = heat.grid[di][hi];
                      const a = v / heat.max;
                      return (
                        <td
                          key={hi}
                          title={`${v} completion tokens`}
                          style={{
                            background: `color-mix(in srgb, var(--accent) ${Math.round(a * 85)}%, transparent)`,
                            fontSize: "0.65rem",
                            textAlign: "center",
                          }}
                        >
                          {v > 0 ? (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v)) : ""}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
