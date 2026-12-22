import {
  type CSSProperties,
  useCallback,
  useEffect,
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
import { Link } from "react-router-dom";
import { SampleTooltip } from "../components/charts/SampleTooltip";
import { apiFetch } from "../lib/api";
import { isAbortError, toErrMessage } from "../lib/errors";
import { formatBps, formatChartAxisTime, coerceNumber } from "../lib/format";
import { dataExtent } from "../lib/chartDomain";
import { computeGpuTotals, formatGiB, parseGpusFromLatest } from "../lib/gpu";
import { GpuCards } from "../components/GpuCards";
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
  gpus?: unknown;
  total_gpu_vram_used_bytes?: number | null;
  total_gpu_vram_total_bytes?: number | null;
  total_gpu_power_watts?: number | null;
  avg_gpu_temp_c?: number | null;
  gpu_count?: number | null;
};

type DashboardHealth = {
  lastSampleTs: number | null;
  lmApiOk: boolean | null;
  lastLmPollTs: number | null;
  lmPollIntervalMs: number | null;
};

const ACTIVITY_WINDOW_HOURS = [1, 6, 12, 24, 72, 168] as const;

function hardwareHoursForActivityLink(
  h: number,
): (typeof ACTIVITY_WINDOW_HOURS)[number] {
  if ((ACTIVITY_WINDOW_HOURS as readonly number[]).includes(h)) {
    return h as (typeof ACTIVITY_WINDOW_HOURS)[number];
  }
  return ACTIVITY_WINDOW_HOURS.reduce((best, cur) =>
    Math.abs(cur - h) < Math.abs(best - h) ? cur : best,
  );
}

function HwMetricBar(props: {
  label: string;
  value: string;
  caption?: string;
  fraction: number;
  accent: string;
}) {
  const { label, value, caption, fraction, accent } = props;
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  return (
    <div className="hw-metric">
      <div className="hw-metric-head">
        <span className="hw-metric-label">{label}</span>
        <span className="hw-metric-value">{value}</span>
      </div>
      {caption ? <p className="hw-metric-cap">{caption}</p> : null}
      <div className="hw-metric-track" aria-hidden>
        <div
          className="hw-metric-fill"
          style={
            {
              width: `${100 * f}%`,
              background: accent,
            } as CSSProperties
          }
        />
      </div>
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

export default function Hardware() {
  const reportError = useReportError();
  const [hours, setHours] = useState(6);
  const [modelKey, setModelKey] = useState("");
  const [modelChoices, setModelChoices] = useState<string[]>([]);
  const [wideCatalog, setWideCatalog] = useState<string[]>([]);
  const [rows, setRows] = useState<ChartRow[]>([]);
  const [bucketMs, setBucketMs] = useState(60_000);
  const [latest, setLatest] = useState<LatestRow | null>(null);
  const [health, setHealth] = useState<DashboardHealth | null>(null);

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
        const [chart, names, live, liveHealth] = await Promise.all([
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
          apiFetch<{
            lastSampleTs: number | null;
            lmApiOk: boolean | null;
            lastLmPollTs: number | null;
            lmPollIntervalMs: number | null;
          }>(`/api/health`, { signal }).catch(() => null),
        ]);
        setRows(chart.rows);
        setBucketMs(chart.bucketMs);
        setModelChoices(names.rows.map((r) => r.model).filter(Boolean));
        setLatest(live.row ?? null);
        if (liveHealth) {
          setHealth({
            lastSampleTs: liveHealth.lastSampleTs,
            lmApiOk: liveHealth.lmApiOk,
            lastLmPollTs: liveHealth.lastLmPollTs,
            lmPollIntervalMs: liveHealth.lmPollIntervalMs,
          });
        }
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
      const [live, liveHealth] = await Promise.all([
        apiFetch<{ row: LatestRow | null }>(`/api/metrics/latest`, {
          signal,
        }),
        apiFetch<{
          lastSampleTs: number | null;
          lmApiOk: boolean | null;
          lastLmPollTs: number | null;
          lmPollIntervalMs: number | null;
        }>(`/api/health`, { signal }).catch(() => null),
      ]);
      setLatest(live.row ?? null);
      if (liveHealth) {
        setHealth({
          lastSampleTs: liveHealth.lastSampleTs,
          lmApiOk: liveHealth.lmApiOk,
          lastLmPollTs: liveHealth.lastLmPollTs,
          lmPollIntervalMs: liveHealth.lmPollIntervalMs,
        });
      }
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

  const latestGpus = useMemo(
    () => parseGpusFromLatest(latest as Record<string, unknown> | null),
    [latest],
  );
  const latestGpuTotals = useMemo(
    () => computeGpuTotals(latestGpus, latest as Record<string, unknown> | null),
    [latestGpus, latest],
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

  const activityHref = useMemo(() => {
    const ah = hardwareHoursForActivityLink(hours);
    const q = new URLSearchParams({ hours: String(ah) });
    const m = modelKey.trim();
    if (m) q.set("models", m);
    return `/activity?${q}`;
  }, [hours, modelKey]);

  const activeWindowStats = useMemo(() => {
    if (hardwareSeries.length === 0) return null;
    type Row = (typeof hardwareSeries)[number];
    const collect = (fn: (r: Row) => number | null) =>
      hardwareSeries
        .map(fn)
        .filter((x): x is number => x != null && Number.isFinite(x));
    const span = (xs: number[], fmt: (lo: number, hi: number) => string) => {
      if (!xs.length) return null;
      const lo = Math.min(...xs);
      const hi = Math.max(...xs);
      return fmt(lo, hi);
    };
    switch (historyTab) {
      case "cpu":
        return span(collect((d) => d.cpu), (lo, hi) =>
          lo === hi
            ? `Flat at ${lo.toFixed(0)}% · ${bucketLabel}`
            : `Range ${lo.toFixed(0)}–${hi.toFixed(0)}% · ${bucketLabel}`,
        );
      case "gpu":
        return span(collect((d) => d.gpuUtil), (lo, hi) =>
          lo === hi
            ? `Flat at ${lo.toFixed(0)}% · ${bucketLabel}`
            : `Range ${lo.toFixed(0)}–${hi.toFixed(0)}% · ${bucketLabel}`,
        );
      case "temp":
        return span(
          [...collect((d) => d.hwCpuTemp), ...collect((d) => d.hwGpuTemp)],
          (lo, hi) =>
            lo === hi
              ? `Flat at ${lo.toFixed(0)}°C · ${bucketLabel}`
              : `Range ${lo.toFixed(0)}–${hi.toFixed(0)}°C · ${bucketLabel}`,
        );
      case "memory": {
        const ram = collect((d) => d.memGiB);
        if (!ram.length) return bucketLabel;
        const rLo = Math.min(...ram);
        const rHi = Math.max(...ram);
        const vr = collect((d) => d.vramGiB);
        if (vr.length) {
          const vLo = Math.min(...vr);
          const vHi = Math.max(...vr);
          return `RAM ${rLo.toFixed(2)}–${rHi.toFixed(2)} GiB · VRAM ${vLo.toFixed(2)}–${vHi.toFixed(2)} GiB · ${bucketLabel}`;
        }
        return rLo === rHi
          ? `RAM flat ${rLo.toFixed(2)} GiB · ${bucketLabel}`
          : `RAM ${rLo.toFixed(2)}–${rHi.toFixed(2)} GiB · ${bucketLabel}`;
      }
      case "network": {
        const comb = hardwareSeries.flatMap((d) => {
          const a = d.netDown;
          const b = d.netUp;
          const out: number[] = [];
          if (a != null && Number.isFinite(a)) out.push(a);
          if (b != null && Number.isFinite(b)) out.push(b);
          return out;
        });
        if (!comb.length) return bucketLabel;
        const lo = Math.min(...comb);
        const hi = Math.max(...comb);
        return lo === hi
          ? `Throughput flat ${lo.toFixed(1)} KiB/s · ${bucketLabel}`
          : `Throughput ${lo.toFixed(1)}–${hi.toFixed(1)} KiB/s · ${bucketLabel}`;
      }
      case "disk":
        return span(collect((d) => d.diskGiB), (lo, hi) =>
          lo === hi
            ? `Free flat ${lo.toFixed(2)} GiB · ${bucketLabel}`
            : `Free ${lo.toFixed(2)}–${hi.toFixed(2)} GiB · ${bucketLabel}`,
        );
      case "power": {
        const parts: string[] = [];
        const plat = collect((d) => d.pPlatform);
        if (plat.length) {
          const lo = Math.min(...plat);
          const hi = Math.max(...plat);
          parts.push(
            lo === hi
              ? `Platform ${lo.toFixed(1)} W`
              : `Platform ${lo.toFixed(1)}–${hi.toFixed(1)} W`,
          );
        }
        const fan = collect((d) => d.gpuFan);
        if (fan.length) {
          const lo = Math.min(...fan);
          const hi = Math.max(...fan);
          parts.push(
            lo === hi ? `Fan ${lo.toFixed(0)} RPM` : `Fan ${lo.toFixed(0)}–${hi.toFixed(0)} RPM`,
          );
        }
        if (!parts.length) return bucketLabel;
        return `${parts.join(" · ")} · ${bucketLabel}`;
      }
      default:
        return bucketLabel;
    }
  }, [hardwareSeries, historyTab, bucketLabel]);

  const platformCaption =
    coerceNumber(latest?.power_cpu_watts) != null ||
    coerceNumber(latest?.power_gpu_watts) != null
      ? `Package CPU ${(coerceNumber(latest?.power_cpu_watts) ?? 0).toFixed(1)} W + GPU ${(coerceNumber(latest?.power_gpu_watts) ?? 0).toFixed(1)} W`
      : latestPlatformW != null && latestPlatformW > 0
        ? "IOReport — not the same as battery drain"
        : undefined;

  return (
    <div className="hw-console-page">
      <header className="hw-console-hero">
        <div className="hw-console-hero-inner">
          <p className="hw-console-kicker">Live host telemetry</p>
          <h1 className="hw-console-title">Hardware</h1>
          <p className="hw-console-lede">
            Latest sample below; <strong>History</strong> buckets the same signals.{" "}
            <Link className="hw-inline-link" to={activityHref}>
              Open Activity
            </Link>{" "}
            with this window
            {modelKey.trim() ? " and model filter" : ""}, or{" "}
            <Link className="hw-inline-link" to="/logs">
              Logs
            </Link>{" "}
            for stream diagnostics.
          </p>

          {health ? (
            <div className="hw-health-bar" role="status" aria-live="polite">
              <span>
                Last metric write:{" "}
                {health.lastSampleTs != null
                  ? `${Math.max(0, Math.round((Date.now() - health.lastSampleTs) / 1000))}s ago`
                  : "—"}
              </span>
              <span className="hw-health-dot" aria-hidden>
                ·
              </span>
              <span>
                LM API:{" "}
                {health.lmApiOk == null
                  ? "—"
                  : health.lmApiOk
                    ? "reachable"
                    : "down"}
              </span>
              {health.lmPollIntervalMs != null ? (
                <>
                  <span className="hw-health-dot" aria-hidden>
                    ·
                  </span>
                  <span>LM poll ~{Math.round(health.lmPollIntervalMs / 1000)}s</span>
                </>
              ) : null}
            </div>
          ) : null}

          <section className="hw-live" aria-label="Latest hardware sample">
            <div className="hw-live-grid">
              <HwMetricBar
                label="CPU"
                value={latestCpu != null ? `${latestCpu.toFixed(1)}%` : "—"}
                caption="vs 100% system"
                fraction={(latestCpu ?? 0) / 100}
                accent="var(--accent)"
              />
              <HwMetricBar
                label={latestGpus.length > 1 ? "GPU load (avg)" : "GPU load"}
                value={latestGpu != null ? `${latestGpu.toFixed(1)}%` : "—"}
                caption={
                  latestGpus.length > 1
                    ? `${latestGpus.length} GPUs · ${latestGpus.map((g) => `G${g.index} ${(g.utilizationGpu ?? 0).toFixed(0)}%`).join(" · ")}`
                    : latestGpus.length === 1
                      ? "nvidia-smi utilization"
                      : "systeminformation graphics probe"
                }
                fraction={(latestGpu ?? 0) / 100}
                accent="#38bdf8"
              />
              <HwMetricBar
                label="RAM"
                value={
                  latestMemUsed != null && latestMemTotal != null
                    ? `${(latestMemUsed / 1024 ** 3).toFixed(2)} / ${(latestMemTotal / 1024 ** 3).toFixed(1)} GiB`
                    : "—"
                }
                caption={
                  latestMemTotal != null
                    ? `${(100 * memFrac).toFixed(0)}% of ${(latestMemTotal / 1024 ** 3).toFixed(1)} GiB cap`
                    : undefined
                }
                fraction={memFrac}
                accent="var(--ok)"
              />
              <HwMetricBar
                label="VRAM"
                value={
                  latestVramUsed != null && latestVramTotal != null
                    ? `${(latestVramUsed / 1024 ** 3).toFixed(2)} / ${(latestVramTotal / 1024 ** 3).toFixed(1)} GiB`
                    : latestVramTotal != null
                      ? `— / ${(latestVramTotal / 1024 ** 3).toFixed(1)} GiB`
                      : "—"
                }
                caption={
                  latestGpus.length > 1
                    ? `${latestGpus.length} GPUs combined · ${formatGiB(latestGpuTotals.totalVramUsedBytes, 1)} / ${formatGiB(latestGpuTotals.totalVramTotalBytes, 1)}`
                    : latestVramTotal != null
                      ? "VRAM probe (nvidia-smi / graphics)"
                      : "often unavailable on integrated GPU"
                }
                fraction={vramFrac}
                accent="#c084fc"
              />
              <HwMetricBar
                label={latestFanUnit === "%" ? "GPU fan" : "Fan"}
                value={
                  latestFan != null
                    ? `${Math.round(latestFan)}${latestFanUnit ? ` ${latestFanUnit}` : ""}`
                    : "—"
                }
                caption={
                  latestFan != null
                    ? latestFanUnit === "%"
                      ? "percent of max fan speed"
                      : `≤ ${Math.round(fanGaugeCapRpm)}`
                    : undefined
                }
                fraction={
                  latestFan != null
                    ? latestFanUnit === "%"
                      ? latestFan / 100
                      : latestFan / fanGaugeCapRpm
                    : 0
                }
                accent="#a78bfa"
              />
              <HwMetricBar
                label="Battery pack"
                value={battDisplay}
                caption={battCap}
                fraction={battFrac}
                accent="#fbbf24"
              />
            </div>
            {latestGpus.length > 0 ? (
              <GpuCards
                gpus={latestGpus}
                totals={latestGpuTotals}
                className="hw-gpu-fleet"
              />
            ) : null}
            <div className="hw-live-platform">
              <HwMetricBar
                label="Platform power"
                value={displayPlatformW}
                caption={platformCaption}
                fraction={platformGaugeFrac}
                accent="#f472b6"
              />
            </div>
          </section>

          <details className="hw-sources">
            <summary className="hw-sources-summary">Data sources &amp; sampling</summary>
            <div className="hw-sources-body">
              <p>
                <strong>History</strong> charts bucket the same metrics as this live strip.
                Use the time window and model controls under <strong>History</strong> for span and optional model filter.{" "}
                <strong>Windows / Linux</strong>: each NVIDIA GPU is sampled with{" "}
                <code>nvidia-smi --query-gpu=... --format=csv,noheader,nounits</code>{" "}
                (VRAM, utilization, temperature, power draw/limit, SM/memory clocks, fan %). Set{" "}
                <code>LM_DASH_NVIDIA_SMI_PATH</code> if <code>nvidia-smi</code> is not on PATH. Multi-GPU
                hosts show one card per GPU plus a combined Dual-GPU view. When <code>nvidia-smi</code> is
                unavailable, the sampler falls back to <code>systeminformation</code> graphics fields.{" "}
                <strong>Apple Silicon</strong>: GPU load/platform power use <code>macmon</code> (IOReport),
                VRAM uses IORegistry, battery flow uses <code>ioreg</code>, and fan RPM uses <code>ismc</code>{" "}
                or root <code>powermetrics</code>. The memory chart shares one GiB axis for RAM and VRAM when both appear.
              </p>
            </div>
          </details>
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
              No platform / CPU / GPU power or GPU fan samples in this window. On
              Windows/Linux, verify <code>nvidia-smi</code> is installed and on{" "}
              <code>PATH</code> (or set <code>LM_DASH_NVIDIA_SMI_PATH</code>); it
              reports per-GPU power draw and fan percent. On Apple Silicon install{" "}
              <a href="https://github.com/vladkens/macmon">macmon</a> (
              <code>brew install macmon</code>) for watts without sudo; for fan RPM
              install{" "}
              <a href="https://github.com/dkorunic/iSMC">iSMC</a> (
              <code>brew install ismc</code>) and set <code>LM_DASH_ISMC_PATH</code>{" "}
              if needed.
            </p>
          </div>
        )}

        <section className="hw-history-section" aria-label="History charts">
          <div
            className="hw-history-filters"
            aria-label="Window and attribution"
          >
            <div className="hw-history-filters-head">
              <h2 className="hw-section-label hw-section-label--merged">History</h2>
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
            <div className="chart-surface hw-chart-panel">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>CPU load</h3>
                <PanelHelp content={help.hardwareCpu} label="About CPU chart" />
              </div>
              <span className="chart-kicker">% · total + clusters</span>
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
            <div className="chart-surface hw-chart-panel">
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
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
            <div className="chart-surface hw-chart-panel">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>GPU utilization</h3>
                <PanelHelp content={help.hardwareGpu} label="About GPU chart" />
              </div>
              <span className="chart-kicker">
                % · macmon gpu_usage (freq load vs max), not driver %
              </span>
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
            <div className="chart-surface hw-chart-panel">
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
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
            <div className="chart-surface hw-chart-panel">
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
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
            <div className="chart-surface hw-chart-panel">
              <div className="chart-head">
                <h3 style={{ margin: 0 }}>Network throughput</h3>
                <PanelHelp
                  content={help.hardwareNet}
                  label="About network chart"
                />
              </div>
              <span className="chart-kicker">KiB/s</span>
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
            <div className="chart-surface hw-chart-panel">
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
              {activeWindowStats ? (
                <p className="hw-chart-range">{activeWindowStats}</p>
              ) : null}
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
