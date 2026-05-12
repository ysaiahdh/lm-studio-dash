import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch } from "../lib/api";

type ChartRow = {
  bucket_ts: number;
  cpu_percent: number | null;
  mem_used_bytes: number | null;
  net_rx_bps: number | null;
  net_tx_bps: number | null;
  disk_free_bytes: number | null;
  lm_api_ok: number | null;
};

type TokenRow = {
  bucket_ts: number;
  prompt_tokens: number;
  completion_tokens: number;
  completion_n: number;
};

function formatTime(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatNet(bps: number | null | undefined): string {
  if (bps == null || Number.isNaN(bps)) return "—";
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(2)} MB/s`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(1)} KB/s`;
  return `${bps.toFixed(0)} B/s`;
}

function SampleTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { dataKey: string; value: number; name: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">{label}</div>
      {payload.map((p) => (
        <div key={p.dataKey} className="chart-tooltip-row">
          <span>{p.name}</span>
          <span>{typeof p.value === "number" ? p.value.toFixed(2) : p.value}</span>
        </div>
      ))}
    </div>
  );
}

export default function Metrics() {
  const [hours, setHours] = useState(6);
  const [rows, setRows] = useState<ChartRow[]>([]);
  const [tokenRows, setTokenRows] = useState<TokenRow[]>([]);
  const [bucketMs, setBucketMs] = useState(60_000);
  const [summary, setSummary] = useState<{
    n: number;
    prompt_tokens: number;
    completion_tokens: number;
    avg_tps: number;
    http_errors: number;
  } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const range = useMemo(() => {
    const to = Date.now();
    const from = to - hours * 3600000;
    return { from, to };
  }, [hours]);

  const load = useCallback(async (signal: AbortSignal) => {
    setErr(null);
    try {
      const q = new URLSearchParams({
        from: String(range.from),
        to: String(range.to),
        maxPoints: "520",
      });
      const [chart, sum] = await Promise.all([
        apiFetch<{ bucketMs: number; rows: ChartRow[]; tokenBuckets: TokenRow[] }>(
          `/api/metrics/chart?${q.toString()}`,
          { signal }
        ),
        apiFetch<{
          n: number;
          prompt_tokens: number;
          completion_tokens: number;
          avg_tps: number;
          http_errors: number;
        }>(`/api/metrics/summary?from=${range.from}&to=${range.to}`, { signal }),
      ]);
      setRows(chart.rows);
      setTokenRows(chart.tokenBuckets);
      setBucketMs(chart.bucketMs);
      setSummary(sum);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [range.from, range.to]);

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  const hardwareSeries = useMemo(
    () =>
      rows.map((r) => ({
        t: r.bucket_ts,
        label: formatTime(r.bucket_ts),
        cpu: r.cpu_percent ?? 0,
        memGiB: r.mem_used_bytes != null ? r.mem_used_bytes / 1024 ** 3 : 0,
        netDown: (r.net_rx_bps ?? 0) / 1024,
        netUp: (r.net_tx_bps ?? 0) / 1024,
        diskGiB: r.disk_free_bytes != null ? r.disk_free_bytes / 1024 ** 3 : 0,
        apiOk: r.lm_api_ok == null ? 1 : r.lm_api_ok,
      })),
    [rows]
  );

  const tokenSeries = useMemo(
    () =>
      tokenRows.map((r) => ({
        t: r.bucket_ts,
        label: formatTime(r.bucket_ts),
        prompt: r.prompt_tokens,
        completion: r.completion_tokens,
        runs: r.completion_n,
      })),
    [tokenRows]
  );

  const bucketLabel =
    bucketMs >= 3600000
      ? `~${(bucketMs / 3600000).toFixed(1)} h buckets`
      : `~${Math.round(bucketMs / 60000)} min buckets`;

  return (
    <div>
      <h1 className="page-title">Metrics</h1>
      <p className="page-sub">
        Server-side aggregation for fast charts. Token totals reflect observed completions
        only (proxy + chat-test).
      </p>
      <div className="grid">
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <label style={{ maxWidth: 220 }}>
              Time window
              <select value={hours} onChange={(e) => setHours(Number(e.target.value))}>
                {[1, 3, 6, 12, 24, 72].map((h) => (
                  <option key={h} value={h}>
                    Last {h} hours
                  </option>
                ))}
              </select>
            </label>
            <span className="muted" style={{ alignSelf: "flex-end", fontSize: "0.85rem" }}>
              {bucketLabel}
            </span>
          </div>
          {err && <p className="error">{err}</p>}
        </div>

        {summary && (
          <div className="card">
            <h3>Window summary</h3>
            <div className="summary-strip">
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
            </div>
          </div>
        )}

        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>CPU load</h3>
            <span className="chart-kicker">%</span>
          </div>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="cpuFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={42}
                domain={[0, "auto"]}
                tickFormatter={(v) => `${v}`}
              />
              <Tooltip content={<SampleTooltip />} />
              <Area
                type="monotone"
                dataKey="cpu"
                name="CPU %"
                stroke="var(--accent)"
                fill="url(#cpuFill)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>Memory used</h3>
            <span className="chart-kicker">GiB</span>
          </div>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="memFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--ok)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--ok)" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={48}
                domain={[0, "auto"]}
                tickFormatter={(v) => v.toFixed(1)}
              />
              <Tooltip content={<SampleTooltip />} />
              <Area
                type="monotone"
                dataKey="memGiB"
                name="Memory GiB"
                stroke="var(--ok)"
                fill="url(#memFill)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>Network throughput</h3>
            <span className="chart-kicker">KiB/s</span>
          </div>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={44}
                tickFormatter={(v) => `${v}`}
              />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = hardwareSeries.find((x) => x.label === label);
                  return (
                    <div className="chart-tooltip">
                      <div className="chart-tooltip-title">{label}</div>
                      <div className="chart-tooltip-row">
                        <span>Download</span>
                        <span>{formatNet((row?.netDown ?? 0) * 1024)}</span>
                      </div>
                      <div className="chart-tooltip-row">
                        <span>Upload</span>
                        <span>{formatNet((row?.netUp ?? 0) * 1024)}</span>
                      </div>
                    </div>
                  );
                }}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="netDown"
                name="↓ KiB/s"
                stroke="var(--accent)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="netUp"
                name="↑ KiB/s"
                stroke="var(--warn)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>Disk free</h3>
            <span className="chart-kicker">GiB</span>
          </div>
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="diskFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fbbf24" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="#fbbf24" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                width={52}
                domain={["auto", "auto"]}
                tickFormatter={(v) => v.toFixed(0)}
              />
              <Tooltip content={<SampleTooltip />} />
              <Area
                type="monotone"
                dataKey="diskGiB"
                name="Free GiB"
                stroke="#f59e0b"
                fill="url(#diskFill)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {tokenSeries.some((r) => r.prompt + r.completion > 0) && (
          <div className="card chart-card">
            <div className="chart-head">
              <h3 style={{ margin: 0 }}>Observed tokens</h3>
              <span className="chart-kicker">per bucket</span>
            </div>
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={tokenSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis tick={{ fill: "var(--chart-axis)", fontSize: 11 }} width={48} />
                <Tooltip content={<SampleTooltip />} />
                <Legend />
                <Area
                  type="monotone"
                  dataKey="prompt"
                  name="Prompt"
                  stackId="a"
                  stroke="var(--accent)"
                  fill="var(--accent)"
                  fillOpacity={0.25}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
                <Area
                  type="monotone"
                  dataKey="completion"
                  name="Completion"
                  stackId="a"
                  stroke="var(--ok)"
                  fill="var(--ok)"
                  fillOpacity={0.28}
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>
    </div>
  );
}
