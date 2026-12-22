import { useEffect, useMemo, useState } from "react";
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
import { isAbortError, toErrMessage } from "../lib/errors";
import { formatChartAxisTime } from "../lib/format";
import { modelAccent } from "../lib/gpu";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { PanelHelp } from "./PanelHelp";

type TsByModelRow = {
  bucket_ts: number;
  model: string;
  observation_n: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number | null;
  avg_ttft_ms: number | null;
  avg_latency_ms?: number | null;
  ttft_samples: number | null;
};

type TsSessionRow = {
  bucket_ts: number;
  observation_n: number;
  unique_lm_sessions: number;
  prompt_tokens: number;
  completion_tokens: number;
  avg_tps: number | null;
  avg_ttft_ms: number | null;
  ttft_samples: number | null;
};

export type TrendsModelMetric =
  | "avg_tps"
  | "completion_tokens"
  | "prompt_tokens"
  | "observation_n"
  | "avg_ttft_ms"
  | "avg_latency_ms";

function modelSeriesKey(i: number): string {
  return `m${i}`;
}

function metricValue(r: TsByModelRow, m: TrendsModelMetric): number | null {
  switch (m) {
    case "avg_tps":
      return r.avg_tps != null && Number.isFinite(Number(r.avg_tps))
        ? Number(r.avg_tps)
        : null;
    case "avg_ttft_ms": {
      const n = Number(r.ttft_samples) || 0;
      if (n <= 0) return null;
      const v = r.avg_ttft_ms;
      return v != null && Number.isFinite(Number(v)) ? Number(v) : null;
    }
    case "avg_latency_ms": {
      const v = r.avg_latency_ms;
      return v != null && Number.isFinite(Number(v)) ? Number(v) : null;
    }
    case "completion_tokens":
      return Number(r.completion_tokens) || 0;
    case "prompt_tokens":
      return Number(r.prompt_tokens) || 0;
    case "observation_n":
      return Number(r.observation_n) || 0;
    default:
      return null;
  }
}

function buildModelPivot(
  modelOrder: string[],
  rows: TsByModelRow[],
  metric: TrendsModelMetric,
): Record<string, string | number | null>[] {
  const keys = modelOrder.map((_, i) => modelSeriesKey(i));
  const byTs = new Map<number, Record<string, string | number | null>>();
  for (const r of rows) {
    const ts = Number(r.bucket_ts);
    if (!Number.isFinite(ts)) continue;
    let row = byTs.get(ts);
    if (!row) {
      row = { label: formatChartAxisTime(ts), bucket_ts: ts };
      for (const k of keys) row[k] = null;
      byTs.set(ts, row);
    }
    const mi = modelOrder.indexOf(r.model);
    if (mi < 0) continue;
    row[keys[mi]!] = metricValue(r, metric);
  }
  return [...byTs.keys()]
    .sort((a, b) => a - b)
    .map((ts) => byTs.get(ts)!);
}

const MODEL_METRIC_OPTIONS: {
  value: TrendsModelMetric;
  label: string;
  axis: string;
}[] = [
  { value: "avg_tps", label: "Avg TPS", axis: "TPS" },
  {
    value: "completion_tokens",
    label: "Output tokens / bucket",
    axis: "Tokens",
  },
  { value: "prompt_tokens", label: "Prompt tokens / bucket", axis: "Tokens" },
  { value: "observation_n", label: "Rows / bucket", axis: "Rows" },
  { value: "avg_ttft_ms", label: "Avg TTFT", axis: "ms" },
  { value: "avg_latency_ms", label: "Avg latency", axis: "ms" },
];

export function ActivityTrendsPanel({
  baseQs,
  visible,
}: {
  baseQs: URLSearchParams | string;
  visible: boolean;
}) {
  const reportError = useReportError();
  const [topModels, setTopModels] = useState(6);
  const [modelMetric, setModelMetric] = useState<TrendsModelMetric>("avg_tps");
  const [pending, setPending] = useState(false);
  const [models, setModels] = useState<string[]>([]);
  const [modelRows, setModelRows] = useState<TsByModelRow[]>([]);
  const [sessionRows, setSessionRows] = useState<TsSessionRow[]>([]);

  const hasModelsFilter = useMemo(() => {
    const p =
      typeof baseQs === "string" ? new URLSearchParams(baseQs) : new URLSearchParams(baseQs);
    return Boolean(p.get("models")?.trim());
  }, [baseQs]);

  useEffect(() => {
    if (!visible) return;
    const ac = new AbortController();
    setPending(true);
    const mQ =
      typeof baseQs === "string"
        ? new URLSearchParams(baseQs)
        : new URLSearchParams(baseQs);
    mQ.set("maxPoints", "220");
    mQ.set("topModels", String(topModels));
    const sQ =
      typeof baseQs === "string"
        ? new URLSearchParams(baseQs)
        : new URLSearchParams(baseQs);
    sQ.set("maxPoints", "220");
    void Promise.all([
      apiFetch<{ bucketMs: number; models: string[]; rows: TsByModelRow[] }>(
        `/api/analytics/timeseries-by-model?${mQ}`,
        { signal: ac.signal },
      ),
      apiFetch<{ bucketMs: number; rows: TsSessionRow[] }>(
        `/api/analytics/timeseries-sessions?${sQ}`,
        { signal: ac.signal },
      ),
    ])
      .then(([byModel, sess]) => {
        if (ac.signal.aborted) return;
        setModels(byModel.models);
        setModelRows(byModel.rows);
        setSessionRows(sess.rows);
      })
      .catch((e) => {
        if (isAbortError(e)) return;
        reportError(toErrMessage(e), { title: "Activity trends" });
        if (!ac.signal.aborted) {
          setModels([]);
          setModelRows([]);
          setSessionRows([]);
        }
      })
      .finally(() => {
        if (!ac.signal.aborted) setPending(false);
      });
    return () => ac.abort();
  }, [visible, baseQs, topModels, reportError]);

  const modelMetricMeta = useMemo(
    () =>
      MODEL_METRIC_OPTIONS.find((o) => o.value === modelMetric) ??
      MODEL_METRIC_OPTIONS[0],
    [modelMetric],
  );

  const modelChart = useMemo(
    () => buildModelPivot(models, modelRows, modelMetric),
    [models, modelRows, modelMetric],
  );

  const sessionChart = useMemo(
    () =>
      sessionRows.map((r) => {
        const sess = Number(r.unique_lm_sessions) || 0;
        const ct = Number(r.completion_tokens) || 0;
        return {
          label: formatChartAxisTime(r.bucket_ts),
          sessions: sess,
          avgTps:
            r.avg_tps != null && Number.isFinite(Number(r.avg_tps))
              ? Number(r.avg_tps)
              : 0,
          runs: Number(r.observation_n) || 0,
          avgTtft:
            r.avg_ttft_ms != null && Number.isFinite(Number(r.avg_ttft_ms))
              ? Number(r.avg_ttft_ms)
              : null,
          outTokPerLmSession: sess > 0 ? ct / sess : null,
        };
      }),
    [sessionRows],
  );

  const modelKeys = useMemo(
    () => models.map((_, i) => modelSeriesKey(i)),
    [models],
  );

  if (!visible) return null;

  return (
    <div className="flex flex-col gap-6">
      <p
        className="muted"
        style={{ fontSize: "0.84rem", lineHeight: 1.55, margin: 0 }}
      >
        Same time buckets as throughput, broken out by model and by LM session
        id. Use the scope bar to narrow models or path; without a model list we
        chart the busiest models in the window.
      </p>

      <section className="chart-surface chart-card" aria-label="Model trends">
        <div className="chart-head">
          <div>
            <h3 className="activity-card-title">Models over time</h3>
            <p
              className="muted"
              style={{ fontSize: "0.78rem", margin: "0.25rem 0 0" }}
            >
              One line per model; metric is averaged or summed inside each time
              bucket (not a rolling average across buckets).
            </p>
          </div>
          <PanelHelp
            content={help.activityTrendsModels}
            label="About model trends"
          />
        </div>
        <div className="activity-throughput-toolbar flex-wrap gap-3">
          <label className="activity-field" style={{ marginBottom: 0 }}>
            <span>Metric</span>
            <select
              value={modelMetric}
              onChange={(e) =>
                setModelMetric(e.target.value as TrendsModelMetric)
              }
            >
              {MODEL_METRIC_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
          {!hasModelsFilter ? (
            <label className="activity-field" style={{ marginBottom: 0 }}>
              <span>Top models</span>
              <select
                value={topModels}
                onChange={(e) => setTopModels(Number(e.target.value))}
              >
                {[4, 6, 8, 10, 12].map((n) => (
                  <option key={n} value={n}>
                    {n} by output volume
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <span className="muted" style={{ fontSize: "0.78rem" }}>
              Using models from scope (CSV / picker).
            </span>
          )}
          {pending ? (
            <span className="muted" style={{ fontSize: "0.75rem" }}>
              Loading…
            </span>
          ) : (
            <span className="muted" style={{ fontSize: "0.75rem" }}>
              {models.length} series · {modelChart.length} buckets
            </span>
          )}
        </div>
        {!pending && models.length === 0 ? (
          <p className="muted empty-hint">
            No models with observations in this window for the current filters.
          </p>
        ) : !pending && modelChart.length === 0 ? (
          <p className="muted empty-hint">No time buckets in range.</p>
        ) : modelChart.length > 0 ? (
          <ResponsiveContainer width="100%" height={320}>
            <ComposedChart
              data={modelChart}
              margin={{ top: 8, right: 16, left: 4, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={modelMetric === "avg_ttft_ms" || modelMetric === "avg_latency_ms" ? 44 : 48}
                domain={modelMetric === "avg_tps" ? [0, "auto"] : undefined}
                tickFormatter={(v) =>
                  modelMetric === "avg_ttft_ms" || modelMetric === "avg_latency_ms"
                    ? `${Math.round(Number(v))}`
                    : String(v)
                }
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 12,
                  border: "1px solid var(--chart-tooltip-border)",
                  background: "var(--chart-tooltip-bg)",
                }}
                formatter={(value: number | string, label: string) => {
                  if (value == null || value === "") return ["—", label];
                  if (modelMetric === "avg_ttft_ms" || modelMetric === "avg_latency_ms") {
                    return [`${Number(value).toFixed(0)} ms`, label];
                  }
                  if (modelMetric === "avg_tps") {
                    return [Number(value).toFixed(2), label];
                  }
                  return [Number(value).toLocaleString(), label];
                }}
              />
              <Legend wrapperStyle={{ fontSize: "0.72rem", paddingTop: 4 }} />
              {modelKeys.map((k, i) => (
                <Line
                  key={k}
                  type="monotone"
                  dataKey={k}
                  name={models[i] ?? k}
                  stroke={modelAccent(models[i] ?? k)}
                  strokeWidth={2}
                  dot={false}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              ))}
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <p className="muted empty-hint">Loading…</p>
        )}
        <p
          className="muted"
          style={{ fontSize: "0.72rem", margin: "0.5rem 0 0" }}
        >
          Y-axis: {modelMetricMeta.axis}
          {modelMetric === "avg_ttft_ms"
            ? " (gaps where no TTFT samples in that bucket)."
            : modelMetric === "avg_latency_ms"
              ? " (mean stream elapsed time per model and bucket)."
              : "."}
        </p>
      </section>

      <section
        className="chart-surface chart-card"
        aria-label="Session aggregates over time"
      >
        <div className="chart-head">
          <div>
            <h3 className="activity-card-title">LM sessions over time</h3>
            <p
              className="muted"
              style={{ fontSize: "0.78rem", margin: "0.25rem 0 0" }}
            >
              Distinct LM Studio completion ids per bucket vs mean TPS. Output
              tokens ÷ sessions approximates load per session when ids are
              present.
            </p>
          </div>
          <PanelHelp
            content={help.activityTrendsSessions}
            label="About session trends"
          />
        </div>
        {!pending && sessionChart.length === 0 ? (
          <p className="muted empty-hint">
            No observations in this window for the current filters.
          </p>
        ) : sessionChart.length > 0 ? (
          <ResponsiveContainer width="100%" height={300}>
            <ComposedChart
              data={sessionChart}
              margin={{ top: 8, right: 48, left: 4, bottom: 4 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 10 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                yAxisId="sess"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={36}
                allowDecimals={false}
              />
              <YAxis
                yAxisId="tps"
                orientation="right"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={40}
                domain={[0, "auto"]}
              />
              <Tooltip
                contentStyle={{
                  borderRadius: 12,
                  border: "1px solid var(--chart-tooltip-border)",
                  background: "var(--chart-tooltip-bg)",
                }}
                formatter={(v: number | string, name: string) => {
                  if (name === "sessions")
                    return [Number(v).toLocaleString(), "Distinct LM sessions"];
                  if (name === "avgTps")
                    return [Number(v).toFixed(2), "Avg TPS"];
                  if (name === "runs")
                    return [Number(v).toLocaleString(), "Observation rows"];
                  if (name === "avgTtft" && v != null && v !== "")
                    return [`${Number(v).toFixed(0)} ms`, "Avg TTFT"];
                  if (name === "outTokPerLmSession" && v != null && v !== "")
                    return [
                      Number(v).toFixed(1),
                      "Out tok / LM session (approx)",
                    ];
                  return [String(v), name];
                }}
              />
              <Legend wrapperStyle={{ fontSize: "0.75rem" }} />
              <Area
                yAxisId="sess"
                type="monotone"
                dataKey="sessions"
                name="LM sessions"
                fill="rgba(56, 189, 248, 0.22)"
                stroke="#38bdf8"
                strokeWidth={1.5}
                isAnimationActive={false}
              />
              <Line
                yAxisId="tps"
                type="monotone"
                dataKey="avgTps"
                name="Avg TPS"
                stroke="var(--accent)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <p className="muted empty-hint">Loading…</p>
        )}
      </section>
    </div>
  );
}
