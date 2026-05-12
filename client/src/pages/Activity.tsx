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
  avg_tps: number;
  http_errors: number;
  unique_models: number;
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

export default function Activity() {
  const prefs0 = readUiPrefs();
  const [hours, setHours] = useState<number>(prefs0.activityDefaultHours);
  const [modelsCsv, setModelsCsv] = useState("");
  const [viaProxy, setViaProxy] = useState<"any" | "true" | "false">("any");
  const [pathPrefix, setPathPrefix] = useState("");
  const [tab, setTab] = useState<Tab>("summary");
  const [err, setErr] = useState<string | null>(null);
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
      setErr(null);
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
        setErr(e instanceof Error ? e.message : String(e));
      }
    },
    [baseQs]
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

  const setTabTo = (t: Tab) => () => setTab(t);

  return (
    <div className="grid activity-shell">
      <div className="card activity-filter-card">
        <div className="chart-title-row">
          <h3 style={{ margin: 0 }}>Filters</h3>
          <PanelHelp content={help.activityFilters} label="About analytics filters" />
        </div>
        <div className="row" style={{ flexWrap: "wrap", gap: "0.75rem", marginTop: "0.5rem" }}>
          <label style={{ maxWidth: 200 }}>
            Window
            <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {[1, 6, 12, 24, 72, 168].map((h) => (
                <option key={h} value={h}>
                  Last {h}h
                </option>
              ))}
            </select>
          </label>
          <label style={{ maxWidth: 160 }}>
            Via proxy
            <select
              value={viaProxy}
              onChange={(e) => setViaProxy(e.target.value as typeof viaProxy)}
            >
              <option value="any">Any</option>
              <option value="true">Proxy only</option>
              <option value="false">Direct only</option>
            </select>
          </label>
          <label style={{ minWidth: 200, flex: "1 1 200px" }}>
            Path prefix
            <input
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
          </label>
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
        {err && <p className="error">{err}</p>}
      </div>

      <div className="activity-tablist-wrap">
        <div className="segmented" role="tablist" aria-label="Activity sections" style={{ width: "fit-content" }}>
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
            <h3 style={{ margin: 0 }}>Window summary</h3>
            <PanelHelp content={help.activitySummary} label="About summary metrics" />
          </div>
          {!summary && !err && <p className="muted">Loading…</p>}
          {summary && (
            <div className="summary-strip" style={{ marginTop: "0.75rem" }}>
              <div>
                <span className="muted">Completions </span>
                <strong>{Number(summary.n).toLocaleString()}</strong>
              </div>
              <div>
                <span className="muted">Prompt tok </span>
                <strong>{Number(summary.prompt_tokens).toLocaleString()}</strong>
              </div>
              <div>
                <span className="muted">Output tok </span>
                <strong>{Number(summary.completion_tokens).toLocaleString()}</strong>
              </div>
              <div>
                <span className="muted">Avg TPS </span>
                <strong>{Number(summary.avg_tps).toFixed(2)}</strong>
              </div>
              <div>
                <span className="muted">HTTP errors </span>
                <strong>{Number(summary.http_errors)}</strong>
              </div>
              <div>
                <span className="muted">Unique models </span>
                <strong>{Number(summary.unique_models)}</strong>
              </div>
            </div>
          )}
          {summary && summary.n === 0 && (
            <p className="muted empty-hint">No completions in this window for the current filters.</p>
          )}
        </div>
      )}

      {tab === "throughput" && (
        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>Tokens &amp; TPS</h3>
            <PanelHelp content={help.activityThroughput} label="About throughput chart" />
          </div>
          {chartData.length === 0 ? (
            <p className="muted empty-hint">No time buckets yet.</p>
          ) : (
            <ResponsiveContainer width="100%" height={320}>
              <ComposedChart data={chartData} margin={{ top: 8, right: 16, left: 4, bottom: 0 }}>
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
                <Tooltip />
                <Legend />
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
            <h3 style={{ margin: 0 }}>Models</h3>
            <PanelHelp content={help.activityModelsTable} label="About models table" />
          </div>
          {models.length === 0 ? (
            <p className="muted empty-hint">No model rows for this window.</p>
          ) : (
            <div style={{ overflowX: "auto", marginTop: "0.75rem" }}>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Model</th>
                    <th>Runs</th>
                    <th>Prompt tok</th>
                    <th>Output tok</th>
                    <th>Avg TPS</th>
                  </tr>
                </thead>
                <tbody>
                  {models.map((r) => (
                    <tr key={r.model}>
                      <td title={r.model}>{r.model}</td>
                      <td>{r.n}</td>
                      <td>{r.prompt_tokens.toLocaleString()}</td>
                      <td>{r.completion_tokens.toLocaleString()}</td>
                      <td>{Number(r.avg_tps).toFixed(1)}</td>
                    </tr>
                  ))}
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
                  <h3 style={{ margin: 0 }}>By output tokens</h3>
                  <PanelHelp content={help.activityLeaderboards} label="About leaderboards" />
                </div>
                <ol style={{ margin: "0.75rem 0 0", paddingLeft: "1.2rem" }}>
                  {boards.topByCompletionTokens.map((r) => (
                    <li key={r.model}>
                      <code>{r.model}</code> — {r.completion_tokens.toLocaleString()} tok · {r.n} runs
                    </li>
                  ))}
                </ol>
              </div>
              <div className="card">
                <h3 style={{ marginTop: 0 }}>By avg TPS (≥3 samples)</h3>
                <ol style={{ margin: "0.75rem 0 0", paddingLeft: "1.2rem" }}>
                  {boards.topByAvgTps.map((r) => (
                    <li key={r.model}>
                      <code>{r.model}</code> — {Number(r.avg_tps).toFixed(1)} TPS · {r.n} runs
                    </li>
                  ))}
                </ol>
              </div>
            </div>
          )}
        </>
      )}

      {tab === "calendar" && (
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Completion tokens · hour × weekday</h3>
            <PanelHelp content={help.activityCalendar} label="About calendar heatmap" />
          </div>
          <p className="muted" style={{ fontSize: "0.78rem" }}>
            Rows Sun–Sat, columns hour 0–23 (local time, SQLite strftime).
          </p>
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
