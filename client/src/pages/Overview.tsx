import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ArrowDownLeft, ArrowUpRight, Cpu, Gauge, MemoryStick } from "lucide-react";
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
import { isAbortError, toErrMessage } from "../lib/errors";
import { parseActiveModelsJson } from "../lib/activeModels";
import { coerceNumber, formatBytesGiB, formatBps } from "../lib/format";
import { ConnectionDetailsDialog } from "../components/ConnectionDetailsDialog";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { ActivityFeed } from "../components/dash-ui/ActivityFeed";
import { ErrorDigest } from "../components/dash-ui/ErrorDigest";
import { MetricGrid, MetricTile } from "../components/dash-ui/MetricGrid";
import { PageSection, TonedPanel } from "../components/page-layout";
import { LmsStatusPanel } from "../components/LmsStatusPanel";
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

type Latest = Record<string, unknown> | null;

type Dashboard = {
  latest: Latest;
  completions1h: { n: number; pt: number; ct: number; avg_tps: number };
  completions24h: { n: number; pt: number; ct: number; avg_tps: number };
  topModels24h: { model: string; ct: number; n: number }[];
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

type LiveActivity = {
  entries: {
    model: string;
    lastTs: number;
    chunks: number;
    snippet?: string;
  }[];
  mode: string;
};

function PulseMetric({
  label,
  value,
  sub,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
}) {
  return (
    <div className="group relative overflow-hidden rounded-xl border border-border/55 bg-muted/15 px-3 py-2.5 transition-colors duration-200 hover:border-primary/20 hover:bg-muted/25">
      <div className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.1),transparent_68%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="relative text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="relative mt-0.5 font-[family-name:var(--font-display)] text-lg font-semibold tabular-nums tracking-tight text-foreground">
        {value}
      </div>
      {sub ? (
        <div className="relative mt-0.5 text-[0.65rem] text-muted-foreground">
          {sub}
        </div>
      ) : null}
    </div>
  );
}

export default function Overview() {
  const reportError = useReportError();
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [live, setLive] = useState<LiveActivity | null>(null);
  const [showPs, setShowPs] = useState(false);
  const [psData, setPsData] = useState<unknown>(null);
  const [psErr, setPsErr] = useState<string | null>(null);
  const [psLoading, setPsLoading] = useState(false);

  const tick = useCallback(
    async (signal: AbortSignal) => {
      try {
        const [d, l] = await Promise.all([
          apiFetch<Dashboard>("/api/overview/dashboard", { signal }),
          apiFetch<LiveActivity>("/api/live/activity", { signal }),
        ]);
        setDash(d);
        setLive(l);
      } catch (e) {
        if (isAbortError(e)) return;
        reportError(toErrMessage(e), { title: "Overview" });
      }
    },
    [reportError],
  );

  useEffect(() => {
    const ac = new AbortController();
    const poll = () => {
      if (document.hidden) return;
      void tick(ac.signal);
    };
    void poll();
    const id = setInterval(poll, 10_000);
    const onVis = () => {
      if (!document.hidden) void tick(ac.signal);
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      ac.abort();
    };
  }, [tick]);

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
  const activeModelsList = useMemo(
    () => parseActiveModelsJson(latest?.active_models_json),
    [latest?.active_models_json],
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

  return (
    <div className="overview-bento flex flex-col gap-10 md:gap-11">
      <p className="w-full text-pretty text-sm leading-relaxed text-muted-foreground md:text-[0.95rem]">
        Completions, throughput, LM health, and latest host sample — short poll.
        Use <strong>Hardware</strong> or <strong>Activity</strong> for history;{" "}
        <strong>Models</strong> for disk and load.
      </p>
      <PageSection
        title="Activity pulse"
        kicker="Live"
        helpContent={help.overviewPulse}
        helpLabel="About activity pulse"
        emphasis
      >
        <div className="relative overflow-hidden rounded-2xl border border-border/45 bg-muted/[0.05] p-4 sm:p-5">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_100%_70%_at_50%_-40%,hsl(var(--primary)/0.08),transparent_50%)]" />
          <div className="relative grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            <PulseMetric
              label="1h runs"
              value={dash?.completions1h?.n?.toLocaleString() ?? "—"}
            />
            <PulseMetric
              label="24h runs"
              value={dash?.completions24h?.n?.toLocaleString() ?? "—"}
            />
            <PulseMetric
              label="Avg tok/s (1h)"
              value={`${formatTps(dash?.completions1h?.avg_tps)}`}
              sub="Mean over observations"
            />
            <PulseMetric
              label="Avg tok/s (24h)"
              value={`${formatTps(dash?.completions24h?.avg_tps)}`}
              sub="Mean over observations"
            />
            <PulseMetric
              label="24h prompt tok"
              value={dash?.completions24h?.pt?.toLocaleString() ?? "—"}
            />
            <PulseMetric
              label="24h output tok"
              value={dash?.completions24h?.ct?.toLocaleString() ?? "—"}
            />
            <PulseMetric
              label="Live buffer rows"
              value={(live?.entries?.length ?? 0).toLocaleString()}
              sub="Proxy SSE snapshot"
            />
            <PulseMetric
              label="Errors (recent)"
              value={(dash?.recentErrors?.length ?? 0).toLocaleString()}
              sub="Latest batch from 24h window"
            />
          </div>
        </div>
      </PageSection>

      <PageSection
        title="Throughput"
        helpContent={help.overviewThroughput}
        helpLabel="About throughput"
        actions={<ConnectionDetailsDialog />}
        emphasis
      >
        <TonedPanel className="space-y-3">
          <div className="flex flex-wrap gap-x-6 gap-y-2 border-b border-border/35 pb-3 text-sm tabular-nums">
            <div>
              <span className="text-muted-foreground">1h runs </span>
              <strong className="text-foreground">
                {dash?.completions1h?.n?.toLocaleString() ?? "—"}
              </strong>
            </div>
            <div>
              <span className="text-muted-foreground">1h out tok </span>
              <strong className="text-foreground">
                {dash?.completions1h?.ct?.toLocaleString() ?? "—"}
              </strong>
            </div>
            <div>
              <span className="text-muted-foreground">24h runs </span>
              <strong className="text-foreground">
                {dash?.completions24h?.n?.toLocaleString() ?? "—"}
              </strong>
            </div>
            <div>
              <span className="text-muted-foreground">24h out tok </span>
              <strong className="text-foreground">
                {dash?.completions24h?.ct?.toLocaleString() ?? "—"}
              </strong>
            </div>
          </div>
          {sparkData.length > 1 && (
            <div className="h-[120px] w-full pt-1">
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
                    name="Completion tok / h"
                    stroke="hsl(var(--primary))"
                    fill="url(#sparkCt)"
                    strokeWidth={1.5}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </TonedPanel>
      </PageSection>

      <PageSection
        title="Power"
        helpContent={help.overviewPower}
        helpLabel="About power"
      >
        {latest ? (
          <div className="rounded-2xl border border-border/40 bg-muted/[0.04] p-4 sm:p-5">
            <MetricGrid className="mt-0">
              <MetricTile
                label="Platform (IOReport)"
                value={
                  <>
                    {coerceNumber(latest.power_platform_watts)?.toFixed(1) ?? "—"}{" "}
                    W
                  </>
                }
              />
              <MetricTile
                label="CPU package"
                value={
                  <>
                    {coerceNumber(latest.power_cpu_watts)?.toFixed(1) ?? "—"}{" "}
                    W
                  </>
                }
              />
              <MetricTile
                label="GPU"
                value={
                  <>
                    {coerceNumber(latest.power_gpu_watts)?.toFixed(1) ?? "—"}{" "}
                    W
                  </>
                }
              />
              <MetricTile
                label="Pack discharge"
                value={
                  <>
                    {coerceNumber(latest.batt_power_out_w)?.toFixed(2) ?? "—"}{" "}
                    W
                  </>
                }
              />
              <MetricTile
                label="Pack charge"
                value={
                  <>
                    {coerceNumber(latest.batt_power_in_w)?.toFixed(2) ?? "—"}{" "}
                    W
                  </>
                }
              />
            </MetricGrid>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No samples yet.</p>
        )}
      </PageSection>

      <PageSection
        title="Latest host sample"
        kicker="Sampler"
        helpContent={help.hardwareCharts}
        helpLabel="About hardware tiles"
        emphasis
      >
        {!latest ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No host samples yet — start the sampler.
          </p>
        ) : (
          <div className="relative overflow-hidden rounded-2xl border border-border/45 bg-muted/[0.02]">
            <>
              <div className="border-b border-border/50 bg-gradient-to-b from-muted/[0.07] to-transparent px-5 py-6 sm:px-7">
                <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between lg:gap-10">
                  <div className="min-w-0 flex-1 space-y-4">
                    <p className="font-[family-name:var(--font-display)] text-pretty text-[clamp(1.2rem,3vw,1.7rem)] font-semibold leading-[1.15] tracking-tight text-foreground">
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
                      <div className="shrink-0 rounded-xl border border-border/50 bg-background/40 px-4 py-3 backdrop-blur-sm lg:text-right">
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

              <div className="grid grid-cols-2 border-t border-border/40 lg:grid-cols-4">
                <div className="flex flex-col gap-2 border-b border-r border-border/40 p-4 transition-colors hover:bg-muted/[0.12] sm:p-5 lg:border-b-0">
                  <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                    <Cpu className="size-3.5 shrink-0 opacity-70" aria-hidden />
                    CPU
                  </div>
                  <p className="font-[family-name:var(--font-display)] text-xl font-semibold tabular-nums tracking-tight text-foreground sm:text-2xl">
                    {coerceNumber(latest.cpu_percent)?.toFixed(1) ?? "—"}
                    <span className="text-base font-semibold text-muted-foreground sm:text-lg">%</span>
                  </p>
                </div>
                <div className="flex flex-col gap-2 border-b border-border/40 p-4 transition-colors hover:bg-muted/[0.12] sm:p-5 lg:border-b-0 lg:border-r">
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
                <div className="flex flex-col gap-2 border-r border-border/40 p-4 transition-colors hover:bg-muted/[0.12] sm:p-5 lg:border-r">
                  <div className="flex items-center gap-1.5 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                    <Gauge className="size-3.5 shrink-0 opacity-70" aria-hidden />
                    GPU
                  </div>
                  <p className="font-[family-name:var(--font-display)] text-xl font-semibold tabular-nums tracking-tight text-foreground sm:text-2xl">
                    {coerceNumber(latest.gpu_util)?.toFixed(1) ?? "—"}
                    <span className="text-base font-semibold text-muted-foreground sm:text-lg">%</span>
                  </p>
                </div>
                <div className="flex flex-col gap-2 p-4 transition-colors hover:bg-muted/[0.12] sm:p-5">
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
            </>
          </div>
        )}
      </PageSection>

      <PageSection
        title="Live activity"
        helpContent={help.overviewLive}
        helpLabel="About live activity"
      >
        <p className="text-xs text-muted-foreground">
          Mode:{" "}
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.72rem]">
            {live?.mode ?? dash?.livePreviewMode ?? "—"}
          </code>{" "}
          · from proxy stream buffer
        </p>
        <div className="mt-3">
          <ActivityFeed entries={live?.entries.slice(0, 12) ?? []} />
        </div>
        <LmsStatusPanel
          summaryLabel="LMS process status (on demand)"
          className="mt-4 rounded-lg border border-border/40 bg-muted/15 px-3 py-2"
          panelClassName="mt-2"
        />
      </PageSection>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2 lg:gap-10">
        <PageSection
          title="Top models (24h)"
          helpContent={help.overviewTopModels}
          helpLabel="About top models"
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
                      <TableHead className="w-10">#</TableHead>
                      <TableHead>Model</TableHead>
                      <TableHead className="text-right">Out tok</TableHead>
                      <TableHead className="text-right">Runs</TableHead>
                      <TableHead className="text-right">
                        Avg out / run
                      </TableHead>
                      <TableHead className="text-right">Share</TableHead>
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
          {showPs ? "Hide" : "Show"} raw loaded models (advanced)
        </Button>
        {showPs && (
          <div className="mt-4 space-y-2">
            <div className="flex items-start justify-between gap-2">
              <span className="text-sm text-muted-foreground">
                Raw loaded models JSON
              </span>
              <PanelHelp content={help.overviewPsRaw} label="About ps JSON" />
            </div>
            {psLoading && (
              <p className="text-sm text-muted-foreground">Loading…</p>
            )}
            {!psLoading && psErr && (
              <p className="text-sm text-muted-foreground">
                Could not load JSON (details in corner alert).
              </p>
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
