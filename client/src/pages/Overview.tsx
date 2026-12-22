import type { ReactNode } from "react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { ArrowDownLeft, ArrowUpRight, Cpu, Gauge, MemoryStick, Zap } from "lucide-react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { apiFetch } from "../lib/api";
import { toErrMessage } from "../lib/errors";
import { parseActiveModelsJson } from "../lib/activeModels";
import { coerceNumber, formatBytesGiB, formatBps } from "../lib/format";
import { computeGpuTotals, parseGpusFromLatest } from "../lib/gpu";
import { GpuCards } from "../components/GpuCards";
import { ActiveModelCards } from "../components/ActiveModelCards";
import { ConnectionDetailsDialog } from "../components/ConnectionDetailsDialog";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import {
  useDashboardOverview,
} from "../context/DashboardOverviewContext";
import { ActivityFeed } from "../components/dash-ui/ActivityFeed";
import { ErrorDigest } from "../components/dash-ui/ErrorDigest";
import { PageSection } from "../components/page-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { TableColumnHint } from "@/components/TableColumnHint";
import * as tcol from "../lib/tableColumnHints";

function RollupStat({
  label,
  value,
  sub,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
}) {
  return (
    <div className="overview-pulse-strip min-w-[5.5rem] flex-1 basis-[6.5rem] py-1.5 sm:py-2">
      <div className="text-[0.62rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
        {label}
      </div>
      <div className="mt-0.5 font-[family-name:var(--font-display)] text-lg font-semibold tabular-nums tracking-tight text-foreground sm:text-xl">
        {value}
      </div>
      {sub ? (
        <div className="mt-0.5 text-[0.68rem] leading-snug text-foreground/60">
          {sub}
        </div>
      ) : null}
    </div>
  );
}

export default function Overview() {
  const reportError = useReportError();
  const { dashboard: dash, liveActivity: live } = useDashboardOverview();
  const [showPs, setShowPs] = useState(false);
  const [psData, setPsData] = useState<unknown>(null);
  const [psErr, setPsErr] = useState<string | null>(null);
  const [psLoading, setPsLoading] = useState(false);

  const loadPs = useCallback(async () => {
    setPsLoading(true);
    setPsErr(null);
    try {
      const r = await apiFetch<{ data?: unknown; error?: string }>(
        "/api/lms/ps",
      );
      if (r.error) {
        setPsErr(r.error);
        reportError(r.error, { title: "Raw loaded models" });
      } else setPsData(r.data ?? null);
    } catch (e) {
      const msg = toErrMessage(e);
      setPsErr(msg);
      reportError(msg, { title: "Raw loaded models" });
    } finally {
      setPsLoading(false);
    }
  }, [reportError]);

  useEffect(() => {
    if (!showPs) return;
    if (psData != null || psErr) return;
    void loadPs();
  }, [showPs, psData, psErr, loadPs]);

  const latest = dash?.latest;
  const sparkData = useMemo(
    () =>
      (dash?.spark24h ?? []).map((r) => ({
        t: r.bucket_ts,
        ct: r.completion_tokens,
        label: new Date(r.bucket_ts).toLocaleDateString(undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
        }),
      })),
    [dash?.spark24h],
  );

  const models = dash?.topModels24h ?? [];
  const totalCompletion24h = dash?.completions24h?.ct ?? 0;
  const c24 = dash?.completions24h;
  const err24 = dash?.errorEvents24h ?? 0;
  const activeModelsList = useMemo(
    () => parseActiveModelsJson(latest?.active_models_json),
    [latest?.active_models_json],
  );
  const activeModelInfos = dash?.activeModels ?? [];
  const latestGpus = useMemo(
    () => parseGpusFromLatest(latest),
    [latest],
  );
  const latestGpuTotals = useMemo(
    () => computeGpuTotals(latestGpus, latest),
    [latestGpus, latest],
  );
  const lmOk = latest?.lm_api_ok;
  const primaryModel =
    typeof latest?.primary_loaded_model === "string" &&
    latest.primary_loaded_model.trim()
      ? latest.primary_loaded_model.trim()
      : null;

  const activeModelChips = useMemo(() => {
    if (!primaryModel) return activeModelsList;
    return activeModelsList.filter((id) => id !== primaryModel);
  }, [activeModelsList, primaryModel]);

  const activeChipLabel = primaryModel ? "Also loaded" : "Active models";

  const formatTps = (v: number | undefined) =>
    v != null && Number.isFinite(v) && v > 0
      ? v.toFixed(1)
      : v === 0
        ? "0"
        : "—";

  const pw = latest
    ? {
        platform: coerceNumber(latest.power_platform_watts),
        cpu: coerceNumber(latest.power_cpu_watts),
        gpu: coerceNumber(latest.power_gpu_watts),
        out: coerceNumber(latest.batt_power_out_w),
        inn: coerceNumber(latest.batt_power_in_w),
      }
    : null;

  return (
    <div className="overview-bento flex flex-col gap-10 md:gap-12">
      <header className="overview-hero">
        <div className="overview-hero-glow" aria-hidden />
        <p className="overview-hero-kicker">Overview · Windows multi-GPU observability</p>
        <h1 className="overview-hero-title">Live stack, dual-GPU and multi-model telemetry</h1>
        <p className="overview-hero-lede">
          Host, per-GPU and loaded-model telemetry refresh with the sampler (~10s).
          Rollups and charts persist in SQLite; LMS quick status stays in the header.
        </p>
      </header>

      <PageSection
        title="Host"
        kicker="Latest sample"
        helpContent={help.hardwareCharts}
        helpLabel="Hardware snapshot"
        emphasis
      >
        {!latest ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No host samples yet — start the sampler.
          </p>
        ) : (
          <div className="overview-host-card relative overflow-hidden rounded-2xl border border-border/45 bg-muted/[0.02] shadow-[var(--shadow-sm)]">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-[hsl(var(--primary)/0.25)] to-transparent" aria-hidden />
            <div className="border-b border-border/50 bg-gradient-to-b from-muted/[0.06] to-transparent px-5 py-6 sm:px-7">
              <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between lg:gap-10">
                <div className="min-w-0 flex-1 space-y-4">
                  <p className="font-[family-name:var(--font-display)] text-pretty text-[clamp(1.15rem,2.8vw,1.65rem)] font-semibold leading-[1.15] tracking-tight text-foreground">
                    {primaryModel ?? "No primary model in last tick"}
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-border/60 bg-background/60 px-2.5 py-0.5 text-xs tabular-nums text-muted-foreground backdrop-blur-sm">
                      {coerceNumber(latest.loaded_model_count) != null
                        ? `${coerceNumber(latest.loaded_model_count)} loaded (ps)`
                        : "Loaded count —"}
                    </span>
                    {typeof lmOk === "number" ? (
                      <span
                        className={cn(
                          "status-pill text-xs",
                          lmOk ? "status-pill-ok" : "status-pill-bad",
                        )}
                      >
                        LM API {lmOk ? "reachable" : "unreachable"}
                      </span>
                    ) : null}
                  </div>
                  {activeModelChips.length > 0 ? (
                    <div className="space-y-2 border-t border-border/40 pt-4">
                      <p className="text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
                        {activeChipLabel}
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {activeModelChips.map((id) => (
                          <span
                            key={id}
                            className="max-w-full truncate rounded-md border border-border/50 bg-muted/20 px-2 py-0.5 font-mono text-[0.68rem] text-foreground/90 sm:max-w-[min(100%,22rem)]"
                            title={id}
                          >
                            {id}
                          </span>
                        ))}
                      </div>
                    </div>
                  ) : activeModelsList.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No active model IDs in last sample JSON.
                    </p>
                  ) : null}
                </div>
                {(() => {
                  const at = coerceNumber(latest.ts);
                  if (at == null) return null;
                  return (
                    <div className="shrink-0 rounded-xl border border-border/50 bg-background/50 px-4 py-3 backdrop-blur-sm lg:text-right">
                      <p className="text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
                        Sample time
                      </p>
                      <p className="mt-1 font-mono text-xs tabular-nums leading-snug text-foreground/90">
                        {new Date(at).toLocaleString(undefined, {
                          dateStyle: "short",
                          timeStyle: "medium",
                        })}
                      </p>
                    </div>
                  );
                })()}
              </div>
            </div>

            {activeModelInfos.length > 0 ? (
              <div className="border-t border-border/40 px-5 py-5 sm:px-7">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    Loaded models · running in parallel ({activeModelInfos.length})
                  </p>
                  <span className="font-mono text-[0.64rem] text-muted-foreground">
                    {activeModelInfos.filter((m) => m.active).length} active · {activeModelInfos.filter((m) => !m.active).length} idle
                  </span>
                </div>
                <ActiveModelCards models={activeModelInfos} compact />
              </div>
            ) : null}

            <div className="grid grid-cols-2 border-t border-border/40 lg:grid-cols-4">
              <div className="flex flex-col gap-2 border-b border-r border-border/40 p-4 transition-colors hover:bg-muted/[0.08] sm:p-5 lg:border-b-0">
                <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Cpu className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  CPU
                </div>
                <p className="font-[family-name:var(--font-display)] text-xl font-semibold tabular-nums tracking-tight text-foreground sm:text-2xl">
                  {coerceNumber(latest.cpu_percent)?.toFixed(1) ?? "—"}
                  <span className="text-base font-semibold text-muted-foreground sm:text-lg">%</span>
                </p>
              </div>
              <div className="flex flex-col gap-2 border-b border-border/40 p-4 transition-colors hover:bg-muted/[0.08] sm:p-5 lg:border-b-0 lg:border-r">
                <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  <MemoryStick className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  Memory
                </div>
                <p className="font-[family-name:var(--font-display)] text-lg font-semibold tabular-nums leading-tight tracking-tight text-foreground sm:text-xl">
                  {formatBytesGiB(coerceNumber(latest.mem_used_bytes) ?? undefined)}
                  <span className="mt-0.5 block text-xs font-medium tabular-nums text-muted-foreground sm:text-sm">
                    of {formatBytesGiB(coerceNumber(latest.mem_total_bytes) ?? undefined)}
                  </span>
                </p>
              </div>
              <div className="flex flex-col gap-2 border-r border-border/40 p-4 transition-colors hover:bg-muted/[0.08] sm:p-5 lg:border-r">
                <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  <Gauge className="size-3.5 shrink-0 opacity-70" aria-hidden />
                  GPU
                </div>
                <p className="font-[family-name:var(--font-display)] text-xl font-semibold tabular-nums tracking-tight text-foreground sm:text-2xl">
                  {coerceNumber(latest.gpu_util)?.toFixed(1) ?? "—"}
                  <span className="text-base font-semibold text-muted-foreground sm:text-lg">%</span>
                </p>
              </div>
              <div className="flex flex-col gap-2 p-4 transition-colors hover:bg-muted/[0.08] sm:p-5">
                <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Network
                </div>
                <div className="space-y-2 font-[family-name:var(--font-display)] text-sm font-semibold tabular-nums leading-snug text-foreground sm:text-base">
                  <div className="flex items-center gap-2">
                    <ArrowDownLeft className="size-3.5 shrink-0 text-emerald-500/90" aria-hidden />
                    <span>{formatBps(coerceNumber(latest.net_rx_bps) ?? undefined)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <ArrowUpRight className="size-3.5 shrink-0 text-sky-500/90" aria-hidden />
                    <span>{formatBps(coerceNumber(latest.net_tx_bps) ?? undefined)}</span>
                  </div>
                </div>
              </div>
            </div>

            {latestGpus.length > 0 ? (
              <div className="border-t border-border/45 bg-muted/[0.03] px-5 py-5 sm:px-7">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <p className="text-[0.62rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                    {latestGpus.length > 1
                      ? `Dual-GPU / ${latestGpus.length}-GPU telemetry`
                      : "GPU telemetry"}
                  </p>
                  <span className="font-mono text-[0.64rem] text-muted-foreground">
                    {latestGpus.some((g) => g.source === "nvidia-smi") ? "nvidia-smi" : "systeminformation"}
                  </span>
                </div>
                <GpuCards gpus={latestGpus} totals={latestGpuTotals} />
              </div>
            ) : null}

            {pw ? (
              <div className="flex flex-col gap-2 border-t border-border/45 bg-muted/[0.04] px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-7">
                <div className="flex flex-wrap items-center gap-2 text-[0.62rem] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                  <Zap className="size-3.5 shrink-0 text-primary/80" aria-hidden />
                  Power
                  <PanelHelp content={help.overviewPower} label="Power meters" />
                </div>
                <div className="flex flex-wrap gap-x-6 gap-y-1.5 font-mono text-[0.72rem] tabular-nums leading-snug text-foreground/88 sm:justify-end sm:text-xs">
                  <span>
                    Platform{" "}
                    <span className="font-[family-name:var(--font-display)] text-[0.85rem] font-semibold text-foreground sm:text-sm">
                      {pw.platform != null ? `${pw.platform.toFixed(1)} W` : "—"}
                    </span>
                  </span>
                  <span>
                    CPU pkg{" "}
                    <span className="font-[family-name:var(--font-display)] text-[0.85rem] font-semibold text-foreground sm:text-sm">
                      {pw.cpu != null ? `${pw.cpu.toFixed(1)} W` : "—"}
                    </span>
                  </span>
                  <span>
                    GPU{" "}
                    <span className="font-[family-name:var(--font-display)] text-[0.85rem] font-semibold text-foreground sm:text-sm">
                      {pw.gpu != null ? `${pw.gpu.toFixed(1)} W` : "—"}
                    </span>
                  </span>
                  <span className="text-muted-foreground">
                    Δ batt{" "}
                    <span className="font-[family-name:var(--font-display)] font-semibold text-foreground/90">
                      {pw.out != null ? `${pw.out.toFixed(2)} W out` : "—"}
                    </span>
                    {" · "}
                    <span className="font-[family-name:var(--font-display)] font-semibold text-foreground/90">
                      {pw.inn != null ? `${pw.inn.toFixed(2)} W in` : "—"}
                    </span>
                  </span>
                </div>
              </div>
            ) : null}
          </div>
        )}
      </PageSection>

      <PageSection
        title="24h rollups"
        kicker="Telemetry"
        helpContent={help.overviewPulse}
        helpLabel="Activity pulse"
        emphasis
      >
        <div className="relative border-y border-border/40 bg-muted/[0.02] py-1 sm:py-2">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-border/60 to-transparent" aria-hidden />
          <div className="flex flex-wrap divide-y divide-border/35 sm:divide-x sm:divide-y-0 [&>div]:w-full [&>div]:px-3 [&>div]:sm:w-auto [&>div]:sm:flex-1 [&>div]:sm:basis-0 [&>div]:sm:px-4">
            <RollupStat
              label="1h runs"
              value={dash?.completions1h?.n?.toLocaleString() ?? "—"}
            />
            <RollupStat
              label="24h runs"
              value={dash?.completions24h?.n?.toLocaleString() ?? "—"}
            />
            <RollupStat
              label="24h output tokens"
              value={dash?.completions24h?.ct?.toLocaleString() ?? "—"}
            />
            <RollupStat
              label="Avg TPS (24h)"
              value={`${formatTps(dash?.completions24h?.avg_tps)}`}
              sub="Mean over runs"
            />
            <RollupStat
              label="Models (24h)"
              value={(c24?.uniq_models ?? 0).toLocaleString()}
              sub="Distinct ids"
            />
            <RollupStat
              label="LM sessions (24h)"
              value={(c24?.uniq_lm_sessions ?? 0).toLocaleString()}
              sub="Completion / chat ids"
            />
          </div>
        </div>
        {dash ? (
          <p className="mt-3 text-pretty text-[0.72rem] leading-relaxed text-foreground/65">
            <span className="tabular-nums">
              {(c24?.uniq_conversations ?? 0).toLocaleString()}
            </span>{" "}
            threads ·{" "}
            <span className="tabular-nums">{err24.toLocaleString()}</span> telemetry errors (24h) · live buffer{" "}
            <span className="tabular-nums">{(live?.entries?.length ?? 0).toLocaleString()}</span> rows
          </p>
        ) : null}
      </PageSection>

      <PageSection
        title="Throughput"
        helpContent={help.overviewThroughput}
        helpLabel="Throughput chart"
        actions={<ConnectionDetailsDialog />}
        emphasis
      >
        {sparkData.length > 1 ? (
          <div className="h-[132px] w-full pt-1">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart
                data={sparkData}
                margin={{ top: 4, right: 4, left: -18, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="sparkCt" x1="0" y1="0" x2="0" y2="1">
                    <stop
                      offset="0%"
                      stopColor="hsl(var(--primary))"
                      stopOpacity={0.35}
                    />
                    <stop
                      offset="100%"
                      stopColor="hsl(var(--primary))"
                      stopOpacity={0}
                    />
                  </linearGradient>
                </defs>
                <CartesianGrid
                  strokeDasharray="3 3"
                  vertical={false}
                  className="stroke-border"
                />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 9 }}
                  interval="preserveStartEnd"
                  minTickGap={28}
                />
                <YAxis hide domain={[0, "auto"]} />
                <Tooltip contentStyle={{ borderRadius: 8 }} />
                <Area
                  type="monotone"
                  dataKey="ct"
                  name="Completion tokens / h"
                  stroke="hsl(var(--primary))"
                  fill="url(#sparkCt)"
                  strokeWidth={1.5}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Not enough hourly buckets yet — chart appears after more telemetry.
          </p>
        )}
      </PageSection>

      <PageSection
        title="Live activity"
        helpContent={help.overviewLive}
        helpLabel="Live strip"
      >
        <p className="text-xs text-foreground/65">
          Preview mode{" "}
          <code className="rounded-md border border-border/50 bg-muted/30 px-1.5 py-0.5 font-mono text-[0.7rem] text-foreground/90">
            {live?.mode ?? dash?.livePreviewMode ?? "—"}
          </code>
        </p>
        <div className="mt-3 rounded-xl border border-border/40 bg-muted/[0.03] p-3 sm:p-4">
          <ActivityFeed entries={live?.entries.slice(0, 12) ?? []} />
        </div>
      </PageSection>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-10">
        <PageSection
          title="Top models (24h)"
          helpContent={help.overviewTopModels}
          helpLabel="Top models"
        >
            {!models.length ? (
              <p className="text-sm text-muted-foreground">
                No completions yet.
              </p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border/45">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">
                        <TableColumnHint hint={tcol.overviewRankHint} align="center">
                          #
                        </TableColumnHint>
                      </TableHead>
                      <TableHead>
                        <TableColumnHint hint={tcol.overviewModelHint}>
                          Model
                        </TableColumnHint>
                      </TableHead>
                      <TableHead className="text-right">
                        <TableColumnHint hint={tcol.overviewOutTokHint} align="right">
                          Out tok
                        </TableColumnHint>
                      </TableHead>
                      <TableHead className="text-right">
                        <TableColumnHint hint={tcol.overviewRunsHint} align="right">
                          Runs
                        </TableColumnHint>
                      </TableHead>
                      <TableHead className="text-right">
                        <TableColumnHint
                          hint={tcol.overviewAvgOutPerRunHint}
                          align="right"
                        >
                          Avg out / run
                        </TableColumnHint>
                      </TableHead>
                      <TableHead className="text-right">
                        <TableColumnHint hint={tcol.overviewShareHint} align="right">
                          Share
                        </TableColumnHint>
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {models.map((m, i) => {
                      const avgOut = m.n > 0 ? Math.round(m.ct / m.n) : null;
                      const sharePct =
                        totalCompletion24h > 0
                          ? (100 * m.ct) / totalCompletion24h
                          : null;
                      return (
                        <TableRow key={m.model}>
                          <TableCell className="font-medium tabular-nums">
                            {i + 1}
                          </TableCell>
                          <TableCell
                            className="max-w-[10rem] truncate font-mono text-xs"
                            title={m.model}
                          >
                            {m.model}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {m.ct.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">
                            {m.n.toLocaleString()}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {avgOut != null ? avgOut.toLocaleString() : "—"}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {sharePct != null ? `${sharePct.toFixed(1)}%` : "—"}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
        </PageSection>
        <PageSection title="Recent errors">
          <ErrorDigest items={dash?.recentErrors ?? []} />
        </PageSection>
      </div>

      <div className="mt-8 border-t border-border/40 pt-5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-auto px-2 py-1 text-xs font-normal text-muted-foreground hover:bg-transparent hover:text-foreground"
          onClick={() => setShowPs((v) => !v)}
        >
          {showPs ? "Hide" : "Show"} raw <code className="font-mono text-[0.7em]">lms ps</code> JSON
        </Button>
        {showPs && (
          <div className="mt-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <span className="text-sm text-foreground/70">Loaded models JSON</span>
              <PanelHelp content={help.overviewPsRaw} label="About ps JSON" />
            </div>
            {psLoading && (
              <p className="text-sm text-muted-foreground">Loading…</p>
            )}
            {!psLoading && psErr && (
              <p className="text-sm text-foreground/70">Could not load (see toast).</p>
            )}
            {!psLoading && !psErr && (
              <pre className="max-h-[min(50vh,28rem)] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
                {JSON.stringify(psData, null, 2)}
              </pre>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
