import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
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
import { SectionHeader } from "../components/dash-ui/SectionHeader";
import { LmsStatusPanel } from "../components/LmsStatusPanel";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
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
  entries: { model: string; lastTs: number; chunks: number; snippet?: string }[];
  mode: string;
};

const hostSampleTileClass =
  "stat relative w-[min(100%,10.25rem)] shrink-0 overflow-hidden rounded-xl border border-border bg-gradient-to-br from-card to-muted/20 p-4 shadow-sm before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-gradient-to-b before:from-primary before:to-primary/60 before:content-['']";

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
    <div className="group relative overflow-hidden rounded-xl border border-border/80 bg-muted/25 px-3 py-2.5 shadow-sm transition-colors duration-200 hover:border-primary/25 hover:bg-muted/40">
      <div className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-[radial-gradient(circle,hsl(var(--primary)/0.14),transparent_68%)] opacity-0 transition-opacity duration-300 group-hover:opacity-100" />
      <div className="relative text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="relative mt-0.5 font-[family-name:var(--font-display)] text-lg font-semibold tabular-nums tracking-tight text-foreground">
        {value}
      </div>
      {sub ? <div className="relative mt-0.5 text-[0.65rem] text-muted-foreground">{sub}</div> : null}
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

  const tick = useCallback(async (signal: AbortSignal) => {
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
  }, [reportError]);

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
      const r = await apiFetch<{ data?: unknown; error?: string }>("/api/lms/ps");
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
        label: new Date(r.bucket_ts).toLocaleDateString(undefined, { month: "short", day: "numeric", hour: "2-digit" }),
      })),
    [dash?.spark24h],
  );

  const models = dash?.topModels24h ?? [];
  const totalCompletion24h = dash?.completions24h?.ct ?? 0;
  const activeModelsList = useMemo(() => parseActiveModelsJson(latest?.active_models_json), [latest?.active_models_json]);
  const lmOk = latest?.lm_api_ok;
  const primaryModel =
    typeof latest?.primary_loaded_model === "string" && latest.primary_loaded_model.trim()
      ? latest.primary_loaded_model.trim()
      : null;

  const formatTps = (v: number | undefined) =>
    v != null && Number.isFinite(v) && v > 0 ? v.toFixed(1) : v === 0 ? "0" : "—";

  return (
    <div className="overview-bento flex flex-col gap-4">
      <Card className="relative overflow-hidden border-border/80 shadow-md transition-shadow duration-300 hover:shadow-lg">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_100%_70%_at_50%_-40%,hsl(var(--primary)/0.11),transparent_50%)]" />
        <CardHeader className="relative pb-2">
          <SectionHeader
            title="Activity pulse"
            helpContent={help.overviewPulse}
            helpLabel="About activity pulse"
            className="mb-0 w-full"
          />
        </CardHeader>
        <CardContent className="relative grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <PulseMetric label="1h runs" value={dash?.completions1h?.n?.toLocaleString() ?? "—"} />
          <PulseMetric label="24h runs" value={dash?.completions24h?.n?.toLocaleString() ?? "—"} />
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
          <PulseMetric label="24h prompt tok" value={dash?.completions24h?.pt?.toLocaleString() ?? "—"} />
          <PulseMetric label="24h output tok" value={dash?.completions24h?.ct?.toLocaleString() ?? "—"} />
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
        </CardContent>
      </Card>

      <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
        <CardHeader className="pb-2">
          <SectionHeader
            title="Throughput"
            helpContent={help.overviewThroughput}
            helpLabel="About throughput"
            actions={<ConnectionDetailsDialog />}
            className="mb-0 w-full"
          />
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-x-6 gap-y-2 border-t border-border/60 pt-3 text-sm tabular-nums">
            <div>
              <span className="text-muted-foreground">1h runs </span>
              <strong className="text-foreground">{dash?.completions1h?.n?.toLocaleString() ?? "—"}</strong>
            </div>
            <div>
              <span className="text-muted-foreground">1h out tok </span>
              <strong className="text-foreground">{dash?.completions1h?.ct?.toLocaleString() ?? "—"}</strong>
            </div>
            <div>
              <span className="text-muted-foreground">24h runs </span>
              <strong className="text-foreground">{dash?.completions24h?.n?.toLocaleString() ?? "—"}</strong>
            </div>
            <div>
              <span className="text-muted-foreground">24h out tok </span>
              <strong className="text-foreground">{dash?.completions24h?.ct?.toLocaleString() ?? "—"}</strong>
            </div>
          </div>
          {sparkData.length > 1 && (
            <div className="h-[120px] w-full pt-1">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={sparkData} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="sparkCt" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border" />
                  <XAxis dataKey="label" tick={{ fontSize: 9 }} interval="preserveStartEnd" minTickGap={28} />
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
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 min-[720px]:grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
        <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
          <CardHeader className="pb-2">
            <SectionHeader title="Power" helpContent={help.overviewPower} helpLabel="About power" className="mb-0 w-full" />
          </CardHeader>
          <CardContent>
            {latest ? (
              <MetricGrid>
                <MetricTile
                  label="System (est.)"
                  value={<>{coerceNumber(latest.power_system_watts)?.toFixed(1) ?? "—"} W</>}
                />
                <MetricTile label="CPU" value={<>{coerceNumber(latest.power_cpu_watts)?.toFixed(1) ?? "—"} W</>} />
                <MetricTile label="GPU" value={<>{coerceNumber(latest.power_gpu_watts)?.toFixed(1) ?? "—"} W</>} />
              </MetricGrid>
            ) : (
              <p className="text-sm text-muted-foreground">No samples yet.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
        <CardHeader className="pb-2">
          <SectionHeader
            title="Latest host sample"
            helpContent={help.hardwareCharts}
            helpLabel="About hardware tiles"
            className="mb-0 w-full"
          />
        </CardHeader>
        <CardContent>
          {!latest ? (
            <p className="text-center text-sm text-muted-foreground">No host samples yet — start the sampler.</p>
          ) : (
            <>
              <div className="mb-6 flex flex-col items-center gap-3 border-b border-border/60 pb-6 text-center">
                <div className="text-[0.62rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Sampler — LM Studio loadout
                </div>
                <p className="max-w-xl font-[family-name:var(--font-display)] text-[clamp(1.15rem,2.5vw,1.45rem)] font-semibold leading-snug tracking-tight text-foreground">
                  {primaryModel ?? "No primary model in last tick"}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <span className="rounded-full border border-border/70 bg-muted/25 px-2.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                    {coerceNumber(latest.loaded_model_count) != null
                      ? `${coerceNumber(latest.loaded_model_count)} loaded (ps)`
                      : "Loaded count —"}
                  </span>
                  {typeof lmOk === "number" ? (
                    <span className={cn("status-pill text-xs", lmOk ? "status-pill-ok" : "status-pill-bad")}>
                      LM API {lmOk ? "reachable" : "unreachable"}
                    </span>
                  ) : null}
                </div>
                {activeModelsList.length > 0 ? (
                  <div className="flex max-w-2xl flex-wrap justify-center gap-1.5">
                    {activeModelsList.map((id) => (
                      <span
                        key={id}
                        className="max-w-[min(100%,18rem)] truncate rounded-md border border-primary/15 bg-primary/5 px-2 py-0.5 font-mono text-[0.68rem] text-foreground/90"
                        title={id}
                      >
                        {id}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">No active model IDs in last sample JSON.</p>
                )}
              </div>
              <div className="flex w-full justify-center px-1">
                <div className="flex max-w-full flex-wrap justify-center gap-3">
                  <div className={hostSampleTileClass}>
                    <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">CPU</div>
                    <div className="mt-1 text-lg font-bold tabular-nums tracking-tight">
                      {coerceNumber(latest.cpu_percent)?.toFixed(1) ?? "—"}%
                    </div>
                  </div>
                  <div className={hostSampleTileClass}>
                    <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">Memory</div>
                    <div className="mt-1 text-base font-bold tabular-nums">
                      {formatBytesGiB(coerceNumber(latest.mem_used_bytes) ?? undefined)}
                      <span className="text-xs font-medium text-muted-foreground">
                        {" "}
                        / {formatBytesGiB(coerceNumber(latest.mem_total_bytes) ?? undefined)}
                      </span>
                    </div>
                  </div>
                  <div className={hostSampleTileClass}>
                    <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">GPU</div>
                    <div className="mt-1 text-base font-bold tabular-nums">{coerceNumber(latest.gpu_util)?.toFixed(1) ?? "—"}%</div>
                  </div>
                  <div className={hostSampleTileClass}>
                    <div className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">Network</div>
                    <div className="text-sm font-semibold tabular-nums leading-snug">
                      ↓ {formatBps(coerceNumber(latest.net_rx_bps) ?? undefined)}
                      <br />↑ {formatBps(coerceNumber(latest.net_tx_bps) ?? undefined)}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
        <CardHeader className="pb-2">
          <SectionHeader title="Live activity" helpContent={help.overviewLive} helpLabel="About live activity" className="mb-0 w-full" />
        </CardHeader>
        <CardContent>
          <p className="text-xs text-muted-foreground">
            Mode: <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.72rem]">{live?.mode ?? dash?.livePreviewMode ?? "—"}</code>{" "}
            · from proxy stream buffer
          </p>
          <ActivityFeed entries={live?.entries.slice(0, 12) ?? []} />
          <LmsStatusPanel
            summaryLabel="LMS process status (on demand)"
            className="mt-4 rounded-lg border border-border bg-muted/30 px-3 py-2"
            panelClassName="mt-2"
          />
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
          <CardHeader className="pb-2">
            <SectionHeader
              title="Top models (24h)"
              helpContent={help.overviewTopModels}
              helpLabel="About top models"
              className="mb-0 w-full"
            />
          </CardHeader>
          <CardContent>
            {!models.length ? (
              <p className="text-sm text-muted-foreground">No completions yet.</p>
            ) : (
              <div className="rounded-md border">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">#</TableHead>
                      <TableHead>Model</TableHead>
                      <TableHead className="text-right">Out tok</TableHead>
                      <TableHead className="text-right">Runs</TableHead>
                      <TableHead className="text-right">Avg out / run</TableHead>
                      <TableHead className="text-right">Share</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {models.map((m, i) => {
                      const avgOut = m.n > 0 ? Math.round(m.ct / m.n) : null;
                      const sharePct =
                        totalCompletion24h > 0 ? (100 * m.ct) / totalCompletion24h : null;
                      return (
                      <TableRow key={m.model}>
                        <TableCell className="font-medium tabular-nums">{i + 1}</TableCell>
                        <TableCell className="max-w-[10rem] truncate font-mono text-xs" title={m.model}>
                          {m.model}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{m.ct.toLocaleString()}</TableCell>
                        <TableCell className="text-right tabular-nums">{m.n.toLocaleString()}</TableCell>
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
          </CardContent>
        </Card>
        <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
          <CardHeader className="pb-2">
            <SectionHeader title="Recent errors" className="mb-0 w-full" />
          </CardHeader>
          <CardContent>
            <ErrorDigest items={dash?.recentErrors ?? []} />
          </CardContent>
        </Card>
      </div>

      <Card className="shadow-sm transition-shadow duration-200 hover:shadow-md">
        <CardContent className="pt-6">
          <Button type="button" variant="outline" size="sm" className="w-full sm:w-auto" onClick={() => setShowPs((v) => !v)}>
            {showPs ? "Hide" : "Show"} raw loaded models (advanced)
          </Button>
          {showPs && (
            <div className="mt-4 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <span className="text-sm text-muted-foreground">Raw loaded models JSON</span>
                <PanelHelp content={help.overviewPsRaw} label="About ps JSON" />
              </div>
              {psLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
              {!psLoading && psErr && (
                <p className="text-sm text-muted-foreground">Could not load JSON (details in corner alert).</p>
              )}
              {!psLoading && !psErr && (
                <pre className="max-h-[min(50vh,28rem)] overflow-auto rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed">
                  {JSON.stringify(psData, null, 2)}
                </pre>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
