import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { SampleTooltip } from "../components/charts/SampleTooltip";
import { apiFetch } from "../lib/api";
import { isAbortError } from "../lib/errors";
import { formatBps, formatChartAxisTime } from "../lib/format";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";

type ChartRow = {
  bucket_ts: number;
  cpu_percent: number | null;
  cpu_perf_percent: number | null;
  cpu_eff_percent: number | null;
  mem_used_bytes: number | null;
  net_rx_bps: number | null;
  net_tx_bps: number | null;
  disk_free_bytes: number | null;
  gpu_util: number | null;
  gpu_fan_rpm: number | null;
  lm_api_ok: number | null;
  power_system_watts: number | null;
  power_cpu_watts: number | null;
  power_gpu_watts: number | null;
};

export default function Hardware() {
  const [hours, setHours] = useState(6);
  const [modelKey, setModelKey] = useState("");
  const [modelChoices, setModelChoices] = useState<string[]>([]);
  const [wideCatalog, setWideCatalog] = useState<string[]>([]);
  const [rows, setRows] = useState<ChartRow[]>([]);
  const [bucketMs, setBucketMs] = useState(60_000);
  const [err, setErr] = useState<string | null>(null);

  const range = useMemo(() => {
    const to = Date.now();
    const from = to - hours * 3600000;
    return { from, to };
  }, [hours]);

  useEffect(() => {
    const ac = new AbortController();
    const from = Date.now() - 30 * 24 * 3600000;
    const qs = new URLSearchParams({
      from: String(from),
      to: String(Date.now()),
      viaProxy: "any",
    });
    void apiFetch<{ rows: { model: string }[] }>(`/api/analytics/models?${qs}`, { signal: ac.signal })
      .then((r) => setWideCatalog(r.rows.map((x) => x.model).filter(Boolean)))
      .catch(() => {});
    return () => ac.abort();
  }, []);

  const modelPickList = useMemo(
    () => [...new Set([...modelChoices, ...wideCatalog])].sort((a, b) => a.localeCompare(b)),
    [modelChoices, wideCatalog]
  );

  const modelSelectValue = useMemo(() => {
    const t = modelKey.trim();
    if (!t) return "";
    if (modelPickList.includes(t)) return t;
    return "__custom__";
  }, [modelKey, modelPickList]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      setErr(null);
      const rangeQ = new URLSearchParams({
        from: String(range.from),
        to: String(range.to),
      });
      const hwQ = new URLSearchParams(rangeQ);
      hwQ.set("maxPoints", "520");
      if (modelKey.trim()) hwQ.set("modelKey", modelKey.trim());
      try {
        const [chart, names] = await Promise.all([
          apiFetch<{ bucketMs: number; rows: ChartRow[] }>(`/api/metrics/hardware?${hwQ}`, { signal }),
          apiFetch<{ rows: { model: string }[] }>(`/api/analytics/models?${rangeQ}`, { signal }).catch(
            () => ({ rows: [] as { model: string }[] })
          ),
        ]);
        setRows(chart.rows);
        setBucketMs(chart.bucketMs);
        setModelChoices(names.rows.map((r) => r.model).filter(Boolean));
      } catch (e) {
        if (isAbortError(e)) return;
        setErr(e instanceof Error ? e.message : String(e));
      }
    },
    [range.from, range.to, modelKey]
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  const hardwareSeries = useMemo(
    () =>
      rows.map((r) => ({
        t: r.bucket_ts,
        label: formatChartAxisTime(r.bucket_ts),
        cpu: r.cpu_percent ?? 0,
        cpuPerf: r.cpu_perf_percent ?? null,
        cpuEff: r.cpu_eff_percent ?? null,
        memGiB: r.mem_used_bytes != null ? r.mem_used_bytes / 1024 ** 3 : 0,
        netDown: (r.net_rx_bps ?? 0) / 1024,
        netUp: (r.net_tx_bps ?? 0) / 1024,
        diskGiB: r.disk_free_bytes != null ? r.disk_free_bytes / 1024 ** 3 : 0,
        gpuUtil: r.gpu_util ?? null,
        gpuFan: r.gpu_fan_rpm ?? null,
        apiOk: r.lm_api_ok == null ? 1 : r.lm_api_ok,
        pSys: r.power_system_watts ?? null,
        pCpu: r.power_cpu_watts ?? null,
        pGpu: r.power_gpu_watts ?? null,
      })),
    [rows]
  );

  const hasPeCpu = useMemo(
    () => hardwareSeries.some((d) => d.cpuPerf != null || d.cpuEff != null),
    [hardwareSeries]
  );

  const hasPower = useMemo(
    () =>
      hardwareSeries.some(
        (d) => d.pSys != null || d.pCpu != null || d.pGpu != null
      ),
    [hardwareSeries]
  );

  const bucketLabel =
    bucketMs >= 3600000
      ? `~${(bucketMs / 3600000).toFixed(1)} h buckets`
      : `~${Math.round(bucketMs / 60000)} min buckets`;

  return (
    <div>
      <div className="grid">
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Window &amp; attribution</h3>
            <PanelHelp content={help.hardwareCharts} label="Hardware data sources" />
          </div>
          <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "0.75rem" }}>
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
            <label style={{ minWidth: 200, flex: "1 1 200px" }}>
              Filter to model (optional)
              <select
                value={modelSelectValue}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === "") setModelKey("");
                  else if (v === "__custom__") {
                    if (modelPickList.includes(modelKey.trim())) setModelKey("");
                  } else setModelKey(v);
                }}
              >
                <option value="">All models</option>
                {modelPickList.map((m) => (
                  <option key={m} value={m} title={m}>
                    {m.length > 72 ? `${m.slice(0, 34)}…${m.slice(-28)}` : m}
                  </option>
                ))}
                <option value="__custom__">Custom key…</option>
              </select>
              {(modelSelectValue === "__custom__" ||
                (modelKey.trim() !== "" && !modelPickList.includes(modelKey.trim()))) && (
                <input
                  style={{ marginTop: "0.35rem" }}
                  value={modelKey}
                  onChange={(e) => setModelKey(e.target.value)}
                  placeholder="matches primary or active_models_json"
                />
              )}
            </label>
            <span className="muted" style={{ alignSelf: "flex-end", fontSize: "0.85rem" }}>
              {bucketLabel}
            </span>
          </div>
          {err && <p className="error">{err}</p>}
          {!err && rows.length === 0 && (
            <p className="muted empty-hint" style={{ marginTop: "0.75rem" }}>
              No metric buckets in this window yet.
            </p>
          )}
        </div>

        {!hasPower && rows.length > 0 && (
          <div className="card" style={{ borderStyle: "dashed" }}>
            <div className="chart-title-row">
              <h3 style={{ margin: 0 }}>Power metrics</h3>
              <PanelHelp content={help.hardwarePower} label="About power metrics" />
            </div>
            <p className="muted" style={{ marginTop: "0.5rem", fontSize: "0.86rem" }}>
              No system / CPU / GPU power samples in this window. On many desktops the sampler cannot read
              package power. You can merge optional readings from a JSON sidecar by setting{" "}
              <code>LM_DASH_HW_METRICS_FILE</code> in <code>.env</code> (see <code>.env.example</code>).
            </p>
          </div>
        )}

        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>CPU load</h3>
            <PanelHelp content={help.hardwareCpu} label="About CPU chart" />
          </div>
          <span className="chart-kicker">% · total + clusters</span>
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
                domain={[0, 100]}
                tickFormatter={(v) => `${v}`}
              />
              <Tooltip content={<SampleTooltip />} />
              <Legend />
              <Line
                type="monotone"
                dataKey="cpu"
                name="Total"
                stroke="var(--accent)"
                strokeWidth={2.5}
                dot={false}
                isAnimationActive={false}
              />
              {hasPeCpu && (
                <>
                  <Line
                    type="monotone"
                    dataKey="cpuPerf"
                    name="Performance cores"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="cpuEff"
                    name="Efficiency cores"
                    stroke="#a78bfa"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </>
              )}
            </LineChart>
          </ResponsiveContainer>
        </div>

        {hasPower && (
          <div className="card chart-card">
            <div className="chart-head">
              <h3 style={{ margin: 0 }}>Power</h3>
              <PanelHelp content={help.hardwarePower} label="About power metrics" />
            </div>
            <span className="chart-kicker">W · nullable per OS / driver</span>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis tick={{ fill: "var(--chart-axis)", fontSize: 11 }} width={48} domain={[0, "auto"]} />
                <Tooltip content={<SampleTooltip />} />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="pSys"
                  name="System W"
                  stroke="#f472b6"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="pCpu"
                  name="CPU W"
                  stroke="#34d399"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  type="monotone"
                  dataKey="pGpu"
                  name="GPU W"
                  stroke="#60a5fa"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}

        {hardwareSeries.length > 0 && (
          <div className="card chart-card">
            <div className="chart-head">
              <h3 style={{ margin: 0 }}>GPU</h3>
              <PanelHelp content={help.hardwareGpu} label="About GPU chart" />
            </div>
            <span className="chart-kicker">util % · fan (unit varies)</span>
            <ResponsiveContainer width="100%" height={260}>
              <ComposedChart data={hardwareSeries} margin={{ top: 8, right: 16, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis
                  yAxisId="left"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  width={40}
                  domain={[0, 100]}
                  tickFormatter={(v) => `${v}`}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                  width={52}
                  tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : `${Math.round(v)}`)}
                />
                <Tooltip content={<SampleTooltip />} />
                <Legend />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="gpuUtil"
                  name="GPU util %"
                  stroke="var(--accent)"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="gpuFan"
                  name="Fan (reported)"
                  stroke="var(--warn)"
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        )}

        <div className="card chart-card">
          <div className="chart-head">
            <h3 style={{ margin: 0 }}>Memory used</h3>
            <PanelHelp content={help.hardwareMem} label="About memory chart" />
          </div>
          <span className="chart-kicker">GiB</span>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="memFillHw" x1="0" y1="0" x2="0" y2="1">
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
                fill="url(#memFillHw)"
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
            <PanelHelp content={help.hardwareNet} label="About network chart" />
          </div>
          <span className="chart-kicker">KiB/s</span>
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                interval="preserveStartEnd"
                minTickGap={28}
              />
              <YAxis tick={{ fill: "var(--chart-axis)", fontSize: 11 }} width={44} tickFormatter={(v) => `${v}`} />
              <Tooltip
                content={({ active, payload, label }) => {
                  if (!active || !payload?.length) return null;
                  const row = hardwareSeries.find((x) => x.label === label);
                  return (
                    <div className="chart-tooltip">
                      <div className="chart-tooltip-title">{label}</div>
                      <div className="chart-tooltip-row">
                        <span>Download</span>
                        <span>{formatBps((row?.netDown ?? 0) * 1024)}</span>
                      </div>
                      <div className="chart-tooltip-row">
                        <span>Upload</span>
                        <span>{formatBps((row?.netUp ?? 0) * 1024)}</span>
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
            <PanelHelp content={help.hardwareDisk} label="About disk chart" />
          </div>
          <span className="chart-kicker">GiB</span>
          <ResponsiveContainer width="100%" height={240}>
            <AreaChart data={hardwareSeries} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="diskFillHw" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--warn)" stopOpacity={0.35} />
                  <stop offset="100%" stopColor="var(--warn)" stopOpacity={0} />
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
                stroke="var(--warn)"
                fill="url(#diskFillHw)"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
