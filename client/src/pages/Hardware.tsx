import {
  type CSSProperties,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useState,
} from "react";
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
import {
  Battery,
  BatteryCharging,
  Cpu,
  Fan,
  MemoryStick,
  Layers,
  type LucideIcon,
  Zap,
} from "lucide-react";
import { SampleTooltip } from "../components/charts/SampleTooltip";
import { apiFetch } from "../lib/api";
import { isAbortError, toErrMessage } from "../lib/errors";
import { formatBps, formatChartAxisTime, coerceNumber } from "../lib/format";
import { dataExtent } from "../lib/chartDomain";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { useVisibilityIntervalPoll } from "../lib/useVisibilityIntervalPoll";
import "./hardware-console.css";

/** Match `DashboardOverviewContext` strip poll so gauges track the same snapshot cadence. */
const HARDWARE_LIVE_POLL_MS = 12_000;

function hardwareAnalyticsModelsQuery(from: number, to: number): URLSearchParams {
  return new URLSearchParams({
    from: String(from),
    to: String(to),
    ingestChannel: "any",
  });
}

type ChartRow = {
  bucket_ts: number;
  cpu_percent: number | null;
  cpu_perf_percent: number | null;
  cpu_eff_percent: number | null;
  mem_used_bytes: number | null;
  mem_total_bytes: number | null;
  gpu_mem_used_bytes?: number | null;
  gpu_mem_total_bytes?: number | null;
  net_rx_bps: number | null;
  net_tx_bps: number | null;
  disk_free_bytes: number | null;
  disk_total_bytes: number | null;
  gpu_util: number | null;
  gpu_fan_speed: number | null;
  gpu_fan_unit: string | null;
  lm_api_ok: number | null;
  power_platform_watts: number | null;
  power_cpu_watts: number | null;
  power_gpu_watts: number | null;
  hw_cpu_temp_c?: number | null;
  hw_gpu_temp_c?: number | null;
  batt_power_in_w?: number | null;
  batt_power_out_w?: number | null;
};

type WindowAvgTile = {
  id: string;
  label: string;
  value: string;
  hint: string;
  accent: string;
  Icon: LucideIcon;
};

type LatestRow = {
  ts: number;
  cpu_percent: number | null;
  mem_used_bytes: number | null;
  mem_total_bytes: number | null;
  gpu_mem_used_bytes?: number | null;
  gpu_mem_total_bytes?: number | null;
  disk_total_bytes: number | null;
  gpu_util: number | null;
  gpu_fan_speed: number | null;
  gpu_fan_unit: string | null;
  power_platform_watts: number | null;
  power_cpu_watts: number | null;
  power_gpu_watts: number | null;
  batt_power_in_w: number | null;
  batt_power_out_w: number | null;
};

/** Upper semicircle speedometer: 0 = left, 1 = right. SVG rotate() is clockwise; use negative sweep to match the upper arc (through 12 o'clock). */
function SpeedometerGauge(props: {
  label: string;
  display: string;
  capLine?: string;
  fraction: number;
  accent: string;
}) {
  const uid = useId().replace(/:/g, "");
  const { label, display, capLine, fraction, accent } = props;
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  const cx = 60;
  const cy = 74;
  const R = 46;
  const rOuter = R - 1;
  const rInnerMajor = R - 12;
  const rInnerMinor = R - 8;
  const needleLen = R - 6;
  /** Needle base along +x; rotate so tip follows the upper arc (left → top → right). */
  const rotDeg = -180 * (1 - f);
  const rimGradId = `hw-rim-${uid}`;

  const tickLines: {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    major: boolean;
  }[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const rad = Math.PI * (1 - t);
    const major = i % 5 === 0;
    const r0 = major ? rInnerMajor : rInnerMinor;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    tickLines.push({
      x1: cx + r0 * c,
      y1: cy - r0 * s,
      x2: cx + rOuter * c,
      y2: cy - rOuter * s,
      major,
    });
  }

  return (
    <div className="hw-speedo">
      <div className="hw-speedo-label">{label}</div>
      <svg className="hw-speedo-svg" viewBox="0 0 120 86" aria-hidden>
        <defs>
          <linearGradient id={rimGradId} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop
              offset="0%"
              stopColor="color-mix(in srgb, var(--border) 70%, transparent)"
            />
            <stop
              offset="50%"
              stopColor="color-mix(in srgb, var(--panel-solid) 55%, transparent)"
            />
            <stop
              offset="100%"
              stopColor="color-mix(in srgb, var(--border) 70%, transparent)"
            />
          </linearGradient>
        </defs>
        <path
          className="hw-speedo-track"
          d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 0 ${cx + R} ${cy}`}
          fill="none"
          stroke="var(--hw-arc-dim)"
          strokeWidth="10"
          strokeLinecap="round"
        />
        <path
          d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 0 ${cx + R} ${cy}`}
          fill="none"
          stroke={`url(#${rimGradId})`}
          strokeWidth="2"
          strokeLinecap="round"
          opacity={0.55}
        />
        {tickLines.map((ln, i) => (
          <line
            key={i}
            x1={ln.x1}
            y1={ln.y1}
            x2={ln.x2}
            y2={ln.y2}
            className={
              ln.major
                ? "hw-speedo-tick hw-speedo-tick--major"
                : "hw-speedo-tick"
            }
          />
        ))}
        <path
          d={`M ${cx - R} ${cy} A ${R} ${R} 0 0 0 ${cx + R} ${cy}`}
          fill="none"
          stroke={accent}
          strokeWidth="3"
          strokeLinecap="round"
          pathLength={1}
          strokeDasharray={`${f} ${1 - f}`}
          style={{ transition: "stroke-dasharray 0.55s var(--ease-out)" }}
          opacity={0.35}
        />
        <g transform={`translate(${cx},${cy}) rotate(${rotDeg})`}>
          <polygon
            className="hw-speedo-needle"
            points={`0,-2.5 ${needleLen},0 0,2.5`}
            fill={accent}
          />
        </g>
        <circle className="hw-speedo-hub" cx={cx} cy={cy} r={5} />
        <circle
          className="hw-speedo-hub-ring"
          cx={cx}
          cy={cy}
          r={5}
          fill="none"
          stroke={accent}
          strokeWidth="1.5"
        />
      </svg>
      <div className="hw-speedo-value">{display}</div>
      {capLine ? <div className="hw-speedo-cap">{capLine}</div> : null}
    </div>
  );
}

type HardwareHistoryTab =
  | "cpu"
  | "power"
  | "gpu"
  | "temp"
  | "memory"
  | "network"
  | "disk";

function HardwareHistoryTabButton({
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

function windowMean(values: (number | null | undefined)[]): number | null {
  const xs = values.filter((x): x is number => x != null && Number.isFinite(x));
  if (!xs.length) return null;
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

export default function Hardware() {
  const reportError = useReportError();
  const [hours, setHours] = useState(6);
  const [modelKey, setModelKey] = useState("");
  const [modelChoices, setModelChoices] = useState<string[]>([]);
  const [wideCatalog, setWideCatalog] = useState<string[]>([]);
  const [rows, setRows] = useState<ChartRow[]>([]);
  const [bucketMs, setBucketMs] = useState(60_000);
  const [latest, setLatest] = useState<LatestRow | null>(null);

  const range = useMemo(() => {
    const to = Date.now();
    const from = to - hours * 3600000;
    return { from, to };
  }, [hours]);

  useEffect(() => {
    const ac = new AbortController();
    const from = Date.now() - 30 * 24 * 3600000;
    const qs = hardwareAnalyticsModelsQuery(from, Date.now());
    void apiFetch<{ rows: { model: string }[] }>(
      `/api/analytics/models?${qs}`,
      { signal: ac.signal },
    )
      .then((r) => setWideCatalog(r.rows.map((x) => x.model).filter(Boolean)))
      .catch(() => {});
    return () => ac.abort();
  }, []);

  const modelPickList = useMemo(
    () =>
      [...new Set([...modelChoices, ...wideCatalog])].sort((a, b) =>
        a.localeCompare(b),
      ),
    [modelChoices, wideCatalog],
  );

  const modelSelectValue = useMemo(() => {
    const t = modelKey.trim();
    if (!t) return "";
    if (modelPickList.includes(t)) return t;
    return "__custom__";
  }, [modelKey, modelPickList]);

  const load = useCallback(
    async (signal: AbortSignal) => {
      const rangeQ = hardwareAnalyticsModelsQuery(range.from, range.to);
      const hwQ = new URLSearchParams(rangeQ);
      hwQ.set("maxPoints", "520");
      if (modelKey.trim()) hwQ.set("modelKey", modelKey.trim());
      try {
        const [chart, names, live] = await Promise.all([
          apiFetch<{ bucketMs: number; rows: ChartRow[] }>(
            `/api/metrics/hardware?${hwQ}`,
            { signal },
          ),
          apiFetch<{ rows: { model: string }[] }>(
            `/api/analytics/models?${rangeQ}`,
            { signal },
          ).catch(() => ({ rows: [] as { model: string }[] })),
          apiFetch<{ row: LatestRow | null }>(`/api/metrics/latest`, {
            signal,
          }).catch(() => ({
            row: null as LatestRow | null,
          })),
        ]);
        setRows(chart.rows);
        setBucketMs(chart.bucketMs);
        setModelChoices(names.rows.map((r) => r.model).filter(Boolean));
        setLatest(live.row ?? null);
      } catch (e) {
        if (isAbortError(e)) return;
        reportError(toErrMessage(e), { title: "Hardware metrics" });
      }
    },
    [range.from, range.to, modelKey, reportError],
  );

  useEffect(() => {
    const ac = new AbortController();
    void load(ac.signal);
    return () => ac.abort();
  }, [load]);

  const refreshLatestOnly = useCallback(async (signal: AbortSignal) => {
    try {
      const live = await apiFetch<{ row: LatestRow | null }>(`/api/metrics/latest`, {
        signal,
      });
      setLatest(live.row ?? null);
    } catch (e) {
      if (isAbortError(e)) return;
    }
  }, []);

  useVisibilityIntervalPoll(true, refreshLatestOnly, HARDWARE_LIVE_POLL_MS);

  const hardwareSeries = useMemo(
    () =>
      rows.map((r) => ({
        t: r.bucket_ts,
        label: formatChartAxisTime(r.bucket_ts),
        cpu: r.cpu_percent ?? null,
        cpuPerf: r.cpu_perf_percent ?? null,
        cpuEff: r.cpu_eff_percent ?? null,
        memGiB: r.mem_used_bytes != null ? r.mem_used_bytes / 1024 ** 3 : null,
        vramGiB:
          r.gpu_mem_used_bytes != null ? r.gpu_mem_used_bytes / 1024 ** 3 : null,
        netDown: r.net_rx_bps != null ? r.net_rx_bps / 1024 : null,
        netUp: r.net_tx_bps != null ? r.net_tx_bps / 1024 : null,
        diskGiB:
          r.disk_free_bytes != null ? r.disk_free_bytes / 1024 ** 3 : null,
        gpuUtil: r.gpu_util ?? null,
        gpuFan: r.gpu_fan_speed ?? null,
        apiOk: r.lm_api_ok == null ? 1 : r.lm_api_ok,
        pPlatform: r.power_platform_watts ?? null,
        pCpu: r.power_cpu_watts ?? null,
        pGpu: r.power_gpu_watts ?? null,
        hwCpuTemp: r.hw_cpu_temp_c ?? null,
        hwGpuTemp: r.hw_gpu_temp_c ?? null,
        battIn: r.batt_power_in_w ?? null,
        battOut: r.batt_power_out_w ?? null,
      })),
    [rows],
  );

  const memCapGiB = useMemo(() => {
    let cap = 0;
    for (const r of rows) {
      if (r.mem_total_bytes != null)
        cap = Math.max(cap, r.mem_total_bytes / 1024 ** 3);
    }
    const lt = latest?.mem_total_bytes;
    if (lt != null) cap = Math.max(cap, lt / 1024 ** 3);
    if (cap > 0) return cap;
    const peak = hardwareSeries.reduce((m, d) => Math.max(m, d.memGiB ?? 0), 0);
    return peak > 0 ? peak * 1.06 : 8;
  }, [rows, latest, hardwareSeries]);

  const vramCapGiB = useMemo(() => {
    let cap = 0;
    for (const r of rows) {
      if (r.gpu_mem_total_bytes != null)
        cap = Math.max(cap, r.gpu_mem_total_bytes / 1024 ** 3);
    }
    const lt = latest?.gpu_mem_total_bytes;
    if (lt != null) cap = Math.max(cap, lt / 1024 ** 3);
    if (cap > 0) return cap;
    const peak = hardwareSeries.reduce((m, d) => Math.max(m, d.vramGiB ?? 0), 0);
    return peak > 0 ? peak * 1.06 : 0;
  }, [rows, latest, hardwareSeries]);

  const diskCapGiB = useMemo(() => {
    let cap = 0;
    for (const r of rows) {
      if (r.disk_total_bytes != null)
        cap = Math.max(cap, r.disk_total_bytes / 1024 ** 3);
    }
    const lt = latest?.disk_total_bytes;
    if (lt != null) cap = Math.max(cap, lt / 1024 ** 3);
    if (cap > 0) return cap;
    const peak = hardwareSeries.reduce(
      (m, d) => Math.max(m, d.diskGiB ?? 0),
      0,
    );
    return peak > 0 ? peak * 1.06 : 256;
  }, [rows, latest, hardwareSeries]);

  const powerGaugeCapW = useMemo(() => {
    let m = 0;
    for (const d of hardwareSeries) {
      if (d.pPlatform != null) m = Math.max(m, d.pPlatform);
      if (d.pCpu != null) m = Math.max(m, d.pCpu);
      if (d.pGpu != null) m = Math.max(m, d.pGpu);
    }
    const l = coerceNumber(latest?.power_platform_watts);
    if (l != null) m = Math.max(m, l);
    const lc = coerceNumber(latest?.power_cpu_watts);
    const lg = coerceNumber(latest?.power_gpu_watts);
    if (lc != null) m = Math.max(m, lc);
    if (lg != null) m = Math.max(m, lg);
    return Math.max(24, m * 1.1, 1);
  }, [hardwareSeries, latest]);

  const fanGaugeCapRpm = useMemo(() => {
    let m = 0;
    for (const d of hardwareSeries) {
      if (d.gpuFan != null) m = Math.max(m, d.gpuFan);
    }
    const lf = coerceNumber(latest?.gpu_fan_speed);
    if (lf != null) m = Math.max(m, lf);
    return Math.max(7200, m * 1.12, 1);
  }, [hardwareSeries, latest]);

  const battGaugeCapW = useMemo(() => {
    let m = 0;
    for (const d of hardwareSeries) {
      if (d.battIn != null) m = Math.max(m, d.battIn);
      if (d.battOut != null) m = Math.max(m, d.battOut);
    }
    const li = latest?.batt_power_in_w;
    const lo = latest?.batt_power_out_w;
    if (li != null) m = Math.max(m, li);
    if (lo != null) m = Math.max(m, lo);
    return Math.max(6, m * 1.15, 1);
  }, [hardwareSeries, latest]);

  const hasPeCpu = useMemo(
    () => hardwareSeries.some((d) => d.cpuPerf != null || d.cpuEff != null),
    [hardwareSeries],
  );

  const hasPowerWatts = useMemo(
    () =>
      hardwareSeries.some(
        (d) =>
          d.pPlatform != null ||
          d.pCpu != null ||
          d.pGpu != null ||
          d.battIn != null ||
          d.battOut != null,
      ),
    [hardwareSeries],
  );

  const hasBattFlow = useMemo(
    () => hardwareSeries.some((d) => d.battIn != null || d.battOut != null),
    [hardwareSeries],
  );

  const hasFanRpm = useMemo(
    () => hardwareSeries.some((d) => d.gpuFan != null),
    [hardwareSeries],
  );

  const showPowerChart = useMemo(
    () => hasPowerWatts || hasFanRpm,
    [hasPowerWatts, hasFanRpm],
  );

  const hasGpuUtil = useMemo(
    () => hardwareSeries.some((d) => d.gpuUtil != null),
    [hardwareSeries],
  );

  const hasDieTemp = useMemo(
    () =>
      hardwareSeries.some((d) => d.hwCpuTemp != null || d.hwGpuTemp != null),
    [hardwareSeries],
  );

  const hasVramSeries = useMemo(
    () => hardwareSeries.some((d) => d.vramGiB != null),
    [hardwareSeries],
  );

  const cpuYDomain = useMemo((): [number, number] => {
    const keys = hasPeCpu
      ? (["cpu", "cpuPerf", "cpuEff"] as const)
      : (["cpu"] as const);
    const ext = dataExtent(hardwareSeries, keys);
    if (!ext) return [0, 100];
    let lo = Math.max(0, ext[0]);
    let hi = Math.min(100, ext[1]);
    if (hi <= lo) hi = Math.min(100, lo + 1e-3);
    return [lo, hi];
  }, [hardwareSeries, hasPeCpu]);

  const powerYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, [
      "pPlatform",
      "pCpu",
      "pGpu",
      "battIn",
      "battOut",
    ]);
    if (!ext) return [0, 1];
    const [lo, hi] = ext;
    const lo2 = lo >= 0 ? lo : 0;
    return [lo2, Math.max(lo2 + 1e-6, hi)];
  }, [hardwareSeries]);

  const gpuUtilYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, ["gpuUtil"]);
    if (!ext) return [0, 100];
    let lo = Math.max(0, ext[0]);
    let hi = Math.min(100, ext[1]);
    if (hi <= lo) hi = Math.min(100, lo + 1e-3);
    return [lo, hi];
  }, [hardwareSeries]);

  const fanRpmYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, ["gpuFan"], { padRatio: 0.08 });
    if (!ext) return [0, 1];
    const [lo, hi] = ext;
    const lo2 = lo >= 0 ? lo : 0;
    return [lo2, Math.max(lo2 + 1e-6, hi)];
  }, [hardwareSeries]);

  const memoryChartYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, ["memGiB", "vramGiB"], {
      padRatio: 0.02,
    });
    const hiData = ext ? ext[1] : 0;
    const capFloor = Math.max(memCapGiB * 1.01, vramCapGiB * 1.01, 0.25);
    const hi = Math.max(capFloor, hiData);
    return [0, hi];
  }, [hardwareSeries, memCapGiB, vramCapGiB]);

  const netYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, ["netDown", "netUp"], {
      padRatio: 0.06,
    });
    if (!ext) return [0, 1];
    const [lo, hi] = ext;
    const lo2 = Math.max(0, lo);
    return [lo2, Math.max(lo2 + 1e-6, hi)];
  }, [hardwareSeries]);

  const diskYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, ["diskGiB"], { padRatio: 0.02 });
    const hiData = ext ? ext[1] : 0;
    const hi = Math.max(diskCapGiB * 1.01, hiData, 0.25);
    return [0, hi];
  }, [hardwareSeries, diskCapGiB]);

  const dieTempYDomain = useMemo((): [number, number] => {
    const ext = dataExtent(hardwareSeries, ["hwCpuTemp", "hwGpuTemp"], {
      padRatio: 0.06,
    });
    if (!ext) return [30, 100];
    const [lo, hi] = ext;
    return [Math.max(0, lo - 1), Math.min(120, hi + 2)];
  }, [hardwareSeries]);

  const avgCpu = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.cpu)),
    [hardwareSeries],
  );
  const avgMemGiB = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.memGiB)),
    [hardwareSeries],
  );
  const avgVramGiB = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.vramGiB)),
    [hardwareSeries],
  );
  const avgPlatformW = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.pPlatform)),
    [hardwareSeries],
  );
  const avgBattIn = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.battIn)),
    [hardwareSeries],
  );
  const avgBattOut = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.battOut)),
    [hardwareSeries],
  );
  const avgFan = useMemo(
    () => windowMean(hardwareSeries.map((d) => d.gpuFan)),
    [hardwareSeries],
  );

  const latestMemTotal = coerceNumber(latest?.mem_total_bytes);
  const latestMemUsed = coerceNumber(latest?.mem_used_bytes);
  const latestVramTotal = coerceNumber(latest?.gpu_mem_total_bytes);
  const latestVramUsed = coerceNumber(latest?.gpu_mem_used_bytes);
  const memFrac =
    latestMemTotal != null && latestMemTotal > 0 && latestMemUsed != null
      ? Math.min(1, latestMemUsed / latestMemTotal)
      : 0;
  const vramFrac =
    latestVramTotal != null &&
    latestVramTotal > 0 &&
    latestVramUsed != null &&
    latestVramUsed >= 0
      ? Math.min(1, latestVramUsed / latestVramTotal)
      : 0;
  const latestCpu = coerceNumber(latest?.cpu_percent);
  const latestGpu = coerceNumber(latest?.gpu_util);
  const latestFan = coerceNumber(latest?.gpu_fan_speed);
  const latestFanUnit = latest?.gpu_fan_unit?.trim() || "";
  const latestPlatformW = coerceNumber(latest?.power_platform_watts);
  const latestChipW =
    latest != null
      ? (coerceNumber(latest.power_cpu_watts) ?? 0) +
        (coerceNumber(latest.power_gpu_watts) ?? 0)
      : 0;
  const displayPlatformW =
    latestPlatformW != null && latestPlatformW > 0
      ? `${latestPlatformW.toFixed(1)} W`
      : latestChipW > 0.001
        ? `Σ ${latestChipW.toFixed(2)} W`
        : "—";
  const platformGaugeFrac =
    latestPlatformW != null && latestPlatformW > 0
      ? latestPlatformW / powerGaugeCapW
      : latestChipW > 0
        ? latestChipW / powerGaugeCapW
        : 0;
  const latestBattIn = coerceNumber(latest?.batt_power_in_w);
  const latestBattOut = coerceNumber(latest?.batt_power_out_w);

  const bucketLabel =
    bucketMs >= 3600000
      ? `~${(bucketMs / 3600000).toFixed(1)} h buckets`
      : `~${Math.round(bucketMs / 60000)} min buckets`;

  const windowAvgTiles = useMemo((): WindowAvgTile[] => {
    const tiles: WindowAvgTile[] = [];
    if (avgCpu != null) {
      tiles.push({
        id: "cpu",
        label: "CPU load",
        value: `${avgCpu.toFixed(1)}%`,
        hint: "Mean across buckets",
        accent: "var(--accent)",
        Icon: Cpu,
      });
    }
    if (avgMemGiB != null) {
      tiles.push({
        id: "ram",
        label: "Memory used",
        value: `${avgMemGiB.toFixed(2)} GiB`,
        hint: "Mean across buckets",
        accent: "var(--ok)",
        Icon: MemoryStick,
      });
    }
    if (avgVramGiB != null) {
      tiles.push({
        id: "vram",
        label: "VRAM used",
        value: `${avgVramGiB.toFixed(2)} GiB`,
        hint: "GPU framebuffer (when driver reports it)",
        accent: "#c084fc",
        Icon: Layers,
      });
    }
    if (avgPlatformW != null) {
      tiles.push({
        id: "sysw",
        label: "Platform power",
        value: `${avgPlatformW.toFixed(1)} W`,
        hint: "Mean IOReport / macmon (not pack draw)",
        accent: "#f472b6",
        Icon: Zap,
      });
    }
    if (avgBattIn != null) {
      tiles.push({
        id: "batt-in",
        label: "Pack charge",
        value: `${avgBattIn.toFixed(2)} W`,
        hint: "Mean inflow",
        accent: "#fbbf24",
        Icon: BatteryCharging,
      });
    }
    if (avgBattOut != null) {
      tiles.push({
        id: "batt-out",
        label: "Pack discharge",
        value: `${avgBattOut.toFixed(2)} W`,
        hint: "Mean outflow",
        accent: "#fb923c",
        Icon: Battery,
      });
    }
    if (avgFan != null) {
      const fanUnit = latestFanUnit.trim() || "RPM";
      tiles.push({
        id: "fan",
        label: "SMC fan RPM",
        value: `${avgFan.toFixed(0)} ${fanUnit}`,
        hint: "Mean across buckets",
        accent: "#a78bfa",
        Icon: Fan,
      });
    }
    return tiles;
  }, [
    avgCpu,
    avgMemGiB,
    avgVramGiB,
    avgPlatformW,
    avgBattIn,
    avgBattOut,
    avgFan,
    latestFanUnit,
  ]);

  const battDisplay =
    latestBattOut != null && latestBattOut > 0
      ? `${latestBattOut.toFixed(1)} W`
      : latestBattIn != null && latestBattIn > 0
        ? `${latestBattIn.toFixed(1)} W`
        : "—";
  const battCap =
    latestBattOut != null && latestBattOut > 0
      ? "discharge · ioreg V×I"
      : latestBattIn != null && latestBattIn > 0
        ? "charge · ioreg V×I"
        : "pack flow";
  const battFrac =
    latestBattOut != null && latestBattOut > 0
      ? latestBattOut / battGaugeCapW
      : latestBattIn != null && latestBattIn > 0
        ? latestBattIn / battGaugeCapW
        : 0;

  const [historyTab, setHistoryTab] = useState<HardwareHistoryTab>("cpu");

  useEffect(() => {
    if (historyTab === "power" && !showPowerChart) setHistoryTab("cpu");
    if (historyTab === "temp" && !hasDieTemp) setHistoryTab("cpu");
  }, [historyTab, showPowerChart, hasDieTemp]);

  return (
    <div className="hw-console-page">
      <header className="hw-console-hero">
        <div className="hw-console-hero-inner">
          <p className="hw-console-kicker">Live host telemetry</p>
          <h1 className="hw-console-title">Hardware console</h1>
          <p className="hw-console-sub">
            Gauges show the latest sample; <strong>History</strong> charts bucket the same metrics over time. Under History, use{" "}
            <strong>Window &amp; attribution</strong> for the time span and optional model filter.
            On Apple Silicon, GPU load and <strong>platform</strong> power (IOReport; not the same as battery drain) usually come from{" "}
            <code>macmon</code>. Pack charge and discharge use <code>ioreg</code>. SMC fan RPM is sampled via{" "}
            <code>ismc</code> when installed, or an optional root <code>powermetrics</code> SMC pass.{" "}
            <strong>VRAM</strong> on Apple Silicon uses IORegistry for usage and system RAM total as the unified-memory cap; discrete GPUs still use the <code>systeminformation</code> graphics probe. The memory chart shares one GiB axis for RAM and VRAM when both appear.
          </p>

          <div className="hw-gauge-grid" aria-label="Hardware gauges">
            <SpeedometerGauge
              label="CPU"
              display={latestCpu != null ? `${latestCpu.toFixed(1)}%` : "—"}
              capLine="vs 100%"
              fraction={(latestCpu ?? 0) / 100}
              accent="var(--accent)"
            />
            <SpeedometerGauge
              label="GPU"
              display={latestGpu != null ? `${latestGpu.toFixed(1)}%` : "—"}
              capLine="load vs 100% (macmon IOReport)"
              fraction={(latestGpu ?? 0) / 100}
              accent="#38bdf8"
            />
            <SpeedometerGauge
              label="Memory"
              display={
                latestMemUsed != null && latestMemTotal != null
                  ? `${(latestMemUsed / 1024 ** 3).toFixed(2)} / ${(latestMemTotal / 1024 ** 3).toFixed(1)} GiB`
                  : "—"
              }
              capLine={
                latestMemTotal != null
                  ? `cap ${(latestMemTotal / 1024 ** 3).toFixed(1)} GiB`
                  : "unknown cap"
              }
              fraction={memFrac}
              accent="var(--ok)"
            />
            <SpeedometerGauge
              label="VRAM"
              display={
                latestVramUsed != null && latestVramTotal != null
                  ? `${(latestVramUsed / 1024 ** 3).toFixed(2)} / ${(latestVramTotal / 1024 ** 3).toFixed(1)} GiB`
                  : latestVramTotal != null
                    ? `— / ${(latestVramTotal / 1024 ** 3).toFixed(1)} GiB`
                    : "—"
              }
              capLine={
                latestVramTotal != null
                  ? `cap ${(latestVramTotal / 1024 ** 3).toFixed(1)} GiB · sampler`
                  : "often null on integrated Apple GPU"
              }
              fraction={vramFrac}
              accent="#c084fc"
            />
            <SpeedometerGauge
              label="SMC fans"
              display={
                latestFan != null
                  ? `${Math.round(latestFan)}${latestFanUnit ? ` ${latestFanUnit}` : ""}`
                  : "—"
              }
              capLine={`≤ ${Math.round(fanGaugeCapRpm)}`}
              fraction={latestFan != null ? latestFan / fanGaugeCapRpm : 0}
              accent="#a78bfa"
            />
            <SpeedometerGauge
              label="Platform power"
              display={displayPlatformW}
              capLine={
                latestPlatformW != null && latestPlatformW > 0
                  ? `gauge ≤ ${powerGaugeCapW.toFixed(0)} W · not battery draw`
                  : latestChipW > 0
                    ? "chip CPU+GPU (no PSTR)"
                    : `gauge ≤ ${powerGaugeCapW.toFixed(0)} W`
              }
              fraction={platformGaugeFrac}
              accent="#f472b6"
            />
            <SpeedometerGauge
              label="Battery pack"
              display={battDisplay}
              capLine={battCap}
              fraction={battFrac}
              accent="#fbbf24"
            />
            <SpeedometerGauge
              label="CPU + GPU W"
              display={
                coerceNumber(latest?.power_cpu_watts) != null ||
                coerceNumber(latest?.power_gpu_watts) != null
                  ? `${(coerceNumber(latest?.power_cpu_watts) ?? 0).toFixed(1)} + ${(coerceNumber(latest?.power_gpu_watts) ?? 0).toFixed(1)}`
                  : "—"
              }
              capLine="package split"
              fraction={(() => {
                const c = coerceNumber(latest?.power_cpu_watts) ?? 0;
                const g = coerceNumber(latest?.power_gpu_watts) ?? 0;
                const t = c + g;
                if (t <= 0) return 0;
                return Math.min(1, t / Math.max(powerGaugeCapW, t));
              })()}
              accent="#34d399"
            />
          </div>

          {windowAvgTiles.length > 0 ? (
            <div
              className="hw-window-avg"
              role="region"
              aria-labelledby="hw-window-avg-title"
            >
              <div className="hw-window-avg-head">
                <p className="hw-window-avg-kicker">Roll-up</p>
                <h2 id="hw-window-avg-title" className="hw-window-avg-title">
                  Window averages
                </h2>
                <p className="hw-window-avg-sub">
                  Means over the buckets in your selected time window (same
                  series as the history charts).
                </p>
              </div>
              <ul className="hw-window-avg-grid">
                {windowAvgTiles.map((t) => (
                  <li
                    key={t.id}
                    className="hw-window-avg-tile"
                    style={{ "--hw-tile-accent": t.accent } as CSSProperties}
                  >
                    <t.Icon
                      className="hw-window-avg-tile-icon"
                      aria-hidden
                      strokeWidth={1.65}
                      size={22}
                    />
                    <div className="hw-window-avg-tile-body">
                      <span className="hw-window-avg-tile-label">
                        {t.label}
                      </span>
                      <span className="hw-window-avg-tile-value">
                        {t.value}
                      </span>
                      <span className="hw-window-avg-tile-hint">{t.hint}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      </header>

      <div className="hw-stack">
        {!hasPowerWatts && !hasFanRpm && rows.length > 0 && (
          <div className="card" style={{ borderStyle: "dashed" }}>
            <div className="chart-title-row">
              <h3 style={{ margin: 0 }}>Power metrics</h3>
              <PanelHelp
                content={help.hardwarePower}
                label="About power metrics"
              />
            </div>
            <p
              className="muted"
              style={{ marginTop: "0.5rem", fontSize: "0.86rem" }}
            >
              No platform / CPU / GPU power or SMC fan RPM samples in this window. On
              Apple Silicon install{" "}
              <a href="https://github.com/vladkens/macmon">macmon</a> (
              <code>brew install macmon</code>) for watts without sudo; for fan RPM
              install{" "}
              <a href="https://github.com/dkorunic/iSMC">iSMC</a> (
              <code>brew install ismc</code>) so <code>ismc fans -o json</code> can
              run (set <code>LM_DASH_ISMC_PATH</code> if the binary is not on{" "}
              <code>PATH</code>). Some hosts still need a privileged process for SMC
              reads. As a fallback you can enable <code>LM_DASH_POWERMETRICS_FAN</code>{" "}
              when root <code>powermetrics -s smc</code> exists on your OS build.
            </p>
          </div>
        )}

        <section className="hw-history-section" aria-label="History charts">
          <h2 className="hw-section-label">History</h2>
          <div
            className="hw-history-filters"
            aria-label="Window and attribution"
          >
            <div className="hw-history-filters-head">
              <h3 className="hw-history-filters-title">Window &amp; attribution</h3>
              <PanelHelp
                content={help.hardwareCharts}
                label="Hardware data sources"
              />
            </div>
            <div
              className="hw-history-filters-controls row"
              style={{
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: "0.75rem",
              }}
            >
              <label style={{ maxWidth: 220 }}>
                Time window
                <select
                  value={hours}
                  onChange={(e) => setHours(Number(e.target.value))}
                >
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
                      if (modelPickList.includes(modelKey.trim()))
                        setModelKey("");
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
                  (modelKey.trim() !== "" &&
                    !modelPickList.includes(modelKey.trim()))) && (
                  <input
                    style={{ marginTop: "0.35rem" }}
                    value={modelKey}
                    onChange={(e) => setModelKey(e.target.value)}
                    placeholder="matches primary or active_models_json"
                  />
                )}
              </label>
              <span
                className="muted"
                style={{ alignSelf: "flex-end", fontSize: "0.85rem" }}
              >
                {bucketLabel}
              </span>
            </div>
            {rows.length === 0 && (
              <p className="muted empty-hint" style={{ marginTop: "0.35rem" }}>
                No metric buckets in this window yet.
              </p>
            )}
          </div>
          <div className="activity-tablist-wrap">
            <div
              className="segmented"
              role="tablist"
              aria-label="Hardware history charts"
            >
              <HardwareHistoryTabButton
                active={historyTab === "cpu"}
                label="CPU"
                onClick={() => setHistoryTab("cpu")}
              />
              {showPowerChart ? (
                <HardwareHistoryTabButton
                  active={historyTab === "power"}
                  label="Power"
                  onClick={() => setHistoryTab("power")}
                />
              ) : null}
              <HardwareHistoryTabButton
                active={historyTab === "gpu"}
                label="GPU"
                onClick={() => setHistoryTab("gpu")}
              />
              {hasDieTemp ? (
                <HardwareHistoryTabButton
                  active={historyTab === "temp"}
                  label="Temp"
                  onClick={() => setHistoryTab("temp")}
                />
              ) : null}
              <HardwareHistoryTabButton
                active={historyTab === "memory"}
                label="Memory"
                onClick={() => setHistoryTab("memory")}
              />
              <HardwareHistoryTabButton
                active={historyTab === "network"}
                label="Network"
                onClick={() => setHistoryTab("network")}
              />
              <HardwareHistoryTabButton
                active={historyTab === "disk"}
                label="Disk"
                onClick={() => setHistoryTab("disk")}
              />
            </div>
          </div>
          {historyTab === "cpu" && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>CPU load</h3>
                <PanelHelp content={help.hardwareCpu} label="About CPU chart" />
              </div>
              <span className="chart-kicker">% · total + clusters</span>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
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
                    domain={cpuYDomain}
                    tickFormatter={(v) => `${Math.round(v)}`}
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
                    connectNulls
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
          )}

          {historyTab === "power" && showPowerChart && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>Power</h3>
                <PanelHelp
                  content={help.hardwarePower}
                  label="About power metrics"
                />
              </div>
              <span className="chart-kicker">
                W (left) · platform / CPU / GPU
                {hasBattFlow ? " · battery in∕out (ioreg)" : ""}
                {hasFanRpm ? " · SMC fan max RPM (right, iSMC or powermetrics)" : ""}
              </span>
              <ResponsiveContainer width="100%" height={280}>
                <ComposedChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 52, left: 0, bottom: 0 }}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    interval="preserveStartEnd"
                    minTickGap={28}
                  />
                  <YAxis
                    yAxisId="w"
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    width={48}
                    domain={powerYDomain}
                    tickFormatter={(v) => {
                      const span = powerYDomain[1] - powerYDomain[0];
                      if (span < 2) return v.toFixed(2);
                      if (span < 25) return v.toFixed(1);
                      return `${Math.round(v)}`;
                    }}
                  />
                  <YAxis
                    yAxisId="rpm"
                    orientation="right"
                    tick={{ fill: "var(--chart-axis)", fontSize: 11 }}
                    width={44}
                    domain={fanRpmYDomain}
                    tickFormatter={(v) =>
                      v >= 1000
                        ? `${(v / 1000).toFixed(1)}k`
                        : `${Math.round(v)}`
                    }
                  />
                  <Tooltip content={<SampleTooltip />} />
                  <Legend />
                  <Line
                    yAxisId="w"
                    type="monotone"
                    dataKey="pPlatform"
                    name="Platform W (IOReport)"
                    stroke="#f472b6"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    yAxisId="w"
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
                    yAxisId="w"
                    type="monotone"
                    dataKey="pGpu"
                    name="GPU W"
                    stroke="#60a5fa"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  {hasBattFlow && (
                    <>
                      <Line
                        yAxisId="w"
                        type="monotone"
                        dataKey="battIn"
                        name="Pack charge W"
                        stroke="#fbbf24"
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                        isAnimationActive={false}
                      />
                      <Line
                        yAxisId="w"
                        type="monotone"
                        dataKey="battOut"
                        name="Pack discharge W"
                        stroke="#fb923c"
                        strokeWidth={2}
                        dot={false}
                        connectNulls
                        isAnimationActive={false}
                      />
                    </>
                  )}
                  <Line
                    yAxisId="rpm"
                    type="monotone"
                    dataKey="gpuFan"
                    name="Fan max RPM (SMC)"
                    stroke="#a78bfa"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}

          {historyTab === "gpu" && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>GPU utilization</h3>
                <PanelHelp content={help.hardwareGpu} label="About GPU chart" />
              </div>
              <span className="chart-kicker">
                % · macmon gpu_usage (freq load vs max), not driver %
              </span>
              {!hasGpuUtil && rows.length > 0 && (
                <p
                  className="muted"
                  style={{ marginTop: "0.35rem", fontSize: "0.82rem" }}
                >
                  No GPU util in this window yet. Install <code>macmon</code> (
                  <code>brew install macmon</code>) or set{" "}
                  <code>LM_DASH_MACMON_URL</code> to a <code>macmon serve</code>{" "}
                  JSON endpoint. On Apple Silicon, driver{" "}
                  <code>utilizationGpu</code> is ignored so the chart stays
                  aligned with IOReport.
                </p>
              )}
              <ResponsiveContainer width="100%" height={260}>
                <LineChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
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
                    domain={gpuUtilYDomain}
                    tickFormatter={(v) => `${Math.round(v)}`}
                  />
                  <Tooltip content={<SampleTooltip />} />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="gpuUtil"
                    name="GPU util %"
                    stroke="var(--accent)"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {historyTab === "temp" && hasDieTemp && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>CPU / GPU temperature</h3>
                <PanelHelp
                  content={help.hardwareDieTemp}
                  label="About CPU and GPU temperature"
                />
              </div>
              <span className="chart-kicker">
                °C · Apple Silicon (macmon SMC / HID averages)
              </span>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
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
                    domain={dieTempYDomain}
                    tickFormatter={(v) => `${v.toFixed(0)}°`}
                  />
                  <Tooltip content={<SampleTooltip />} />
                  <Legend />
                  <Line
                    type="monotone"
                    dataKey="hwCpuTemp"
                    name="CPU °C"
                    stroke="#f97316"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="hwGpuTemp"
                    name="GPU °C"
                    stroke="#22d3ee"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {historyTab === "memory" && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>Host RAM &amp; VRAM</h3>
                <PanelHelp
                  content={help.hardwareMem}
                  label="About memory chart"
                />
              </div>
              <span className="chart-kicker">
                GiB · axis spans the larger of ~{memCapGiB.toFixed(1)} GiB RAM
                {vramCapGiB > 0 ? ` and ~${vramCapGiB.toFixed(1)} GiB VRAM` : ""}{" "}
                (from samples)
              </span>
              <ResponsiveContainer width="100%" height={260}>
                <AreaChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="memFillHw" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="var(--ok)"
                        stopOpacity={0.35}
                      />
                      <stop
                        offset="100%"
                        stopColor="var(--ok)"
                        stopOpacity={0}
                      />
                    </linearGradient>
                    <linearGradient id="vramFillHw" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="#c084fc"
                        stopOpacity={0.38}
                      />
                      <stop
                        offset="100%"
                        stopColor="#7c3aed"
                        stopOpacity={0}
                      />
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
                    domain={memoryChartYDomain}
                    tickFormatter={(v) => {
                      const span = memoryChartYDomain[1] - memoryChartYDomain[0];
                      if (span < 2) return v.toFixed(2);
                      if (span < 20) return v.toFixed(1);
                      return `${Math.round(v)}`;
                    }}
                  />
                  <Tooltip content={<SampleTooltip />} />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="memGiB"
                    name="RAM GiB"
                    stroke="var(--ok)"
                    fill="url(#memFillHw)"
                    strokeWidth={2}
                    dot={false}
                    isAnimationActive={false}
                  />
                  {hasVramSeries ? (
                    <Area
                      type="monotone"
                      dataKey="vramGiB"
                      name="VRAM GiB"
                      stroke="#a855f7"
                      fill="url(#vramFillHw)"
                      strokeWidth={2}
                      dot={false}
                      connectNulls
                      isAnimationActive={false}
                    />
                  ) : null}
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}

          {historyTab === "network" && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>Network throughput</h3>
                <PanelHelp
                  content={help.hardwareNet}
                  label="About network chart"
                />
              </div>
              <span className="chart-kicker">KiB/s</span>
              <ResponsiveContainer width="100%" height={280}>
                <LineChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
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
                    domain={netYDomain}
                    tickFormatter={(v) => {
                      const span = netYDomain[1] - netYDomain[0];
                      return span < 8 ? v.toFixed(1) : `${Math.round(v)}`;
                    }}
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
                    connectNulls
                    isAnimationActive={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="netUp"
                    name="↑ KiB/s"
                    stroke="var(--warn)"
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                    isAnimationActive={false}
                  />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}

          {historyTab === "disk" && (
            <div className="chart-surface chart-card">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>Disk free</h3>
                <PanelHelp
                  content={help.hardwareDisk}
                  label="About disk chart"
                />
              </div>
              <span className="chart-kicker">
                GiB · Y-axis 0–~{diskCapGiB.toFixed(1)} GiB volume (from
                samples)
              </span>
              <ResponsiveContainer width="100%" height={240}>
                <AreaChart
                  data={hardwareSeries}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="diskFillHw" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="0%"
                        stopColor="var(--warn)"
                        stopOpacity={0.35}
                      />
                      <stop
                        offset="100%"
                        stopColor="var(--warn)"
                        stopOpacity={0}
                      />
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
                    domain={diskYDomain}
                    tickFormatter={(v) => {
                      const span = diskYDomain[1] - diskYDomain[0];
                      if (span < 1) return v.toFixed(3);
                      if (span < 5) return v.toFixed(2);
                      if (span < 40) return v.toFixed(1);
                      return `${Math.round(v)}`;
                    }}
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
          )}
        </section>
      </div>
    </div>
  );
}
