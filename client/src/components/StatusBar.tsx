import { NavLink } from "react-router-dom";
import { Cpu, Gauge, Layers } from "lucide-react";
import { useRuntimeStatus } from "../context/RuntimeContext";
import { useShellMetricSnapshot } from "../context/DashboardStripContext";
import { useUiPrefsOptional } from "../context/UiPrefsContext";
import { truncateMiddle } from "../lib/truncateMiddle";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";
import { LmsStatusPanel } from "./LmsStatusPanel";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

function fmtTps(v: number | null): string {
  if (v == null || !Number.isFinite(v)) return "—";
  if (v === 0) return "0";
  return v.toFixed(1);
}

function fmtPct(v: number | null, digits = 0): string {
  if (v == null || !Number.isFinite(v)) return "—";
  return v.toFixed(digits);
}

export default function StatusBar() {
  const rt = useRuntimeStatus();
  const m = useShellMetricSnapshot();
  const ui = useUiPrefsOptional();
  const stripMode = ui?.prefs.shellStripMode ?? "full";
  const stripHidden = stripMode === "hidden";
  const stripCompact = stripMode === "compact";

  const lmOk = m?.lmApiOk ?? rt.lmApiOk;
  const loadsShort =
    m?.loadedCount != null
      ? stripCompact
        ? `${m.loadedCount} loaded`
        : m.loadedCount === 1
          ? m.primaryModel
            ? truncateMiddle(m.primaryModel, 28)
            : "1 model"
          : `${m.loadedCount} models${m.primaryModel ? ` · ${truncateMiddle(m.primaryModel, 20)}` : ""}`
      : null;
  const hwShort =
    m != null && !stripHidden
      ? `CPU ${fmtPct(m.cpuPct, 0)}% · GPU ${fmtPct(m.gpuPct, 0)}% · RAM ${m.memUsedGiB ?? "—"}/${m.memTotalGiB ?? "—"}G`
      : null;

  return (
    <footer
      className="fixed bottom-[52px] left-0 right-0 z-[60] border-t bg-background/90 pb-[env(safe-area-inset-bottom)] text-xs text-muted-foreground backdrop-blur-md lg:bottom-0"
      aria-label="Runtime telemetry"
    >
      <div className="mx-auto flex min-h-[2.375rem] max-w-[1400px] flex-nowrap items-center gap-x-1.5 gap-y-1 px-3 py-0.5 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-x-1.5 overflow-x-auto">
          <div className="flex shrink-0 items-center gap-x-1.5 lg:hidden">
            <span className="shrink-0 whitespace-nowrap">
              <span className="font-semibold text-muted-foreground/90">Sample</span> {rt.sampleAgeLabel}
            </span>
            <Separator orientation="vertical" className="h-3" />
            <span className="shrink-0 whitespace-nowrap" title="Dashboard listen address">
              <span className="font-semibold text-muted-foreground/90">Bind</span> {rt.bindLabel}
            </span>
            <Separator orientation="vertical" className="h-3" />
            <Badge
              variant="outline"
              className={cn(
                "h-5 shrink-0 px-1.5 text-[0.62rem] font-bold",
                lmOk === true && "border-emerald-500/50 text-emerald-600 dark:text-emerald-400",
                lmOk === false && "border-destructive/50 text-destructive",
              )}
            >
              {lmOk === true ? "LM OK" : lmOk === false ? "LM fail" : "LM —"}
            </Badge>
            <span
              className="min-w-0 max-w-[min(28vw,220px)] shrink truncate whitespace-nowrap font-mono text-[0.65rem]"
              title={rt.lmUrl}
            >
              <span className="font-semibold text-muted-foreground/90">LM</span> {truncateMiddle(rt.lmUrl, 44)}
            </span>
          </div>
          <Separator orientation="vertical" className="h-3 lg:hidden" />
          {hwShort ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <NavLink
                    to="/hardware"
                    className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded px-1 py-0.5 font-mono text-[0.62rem] text-foreground/85 hover:bg-muted"
                  >
                    <Cpu className="h-3 w-3 text-primary" aria-hidden />
                    {hwShort}
                  </NavLink>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-xs">
                  Latest sampler row — open Hardware for history and gauges.
                </TooltipContent>
              </Tooltip>
              <Separator orientation="vertical" className="h-3" />
            </>
          ) : null}
          {!stripHidden ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <div
                className="flex shrink-0 cursor-default items-center gap-1 whitespace-nowrap font-mono text-[0.62rem]"
                title="Mean completion throughput from proxy traffic: last 1 hour vs last 24 hours (tokens per second)."
              >
                <Gauge className="h-3 w-3 text-primary" aria-hidden />
                <span className="font-semibold text-muted-foreground/90">Avg tok/s</span>{" "}
                <span className="tabular-nums text-foreground/90">
                  1h {fmtTps(m?.avgTps1h ?? null)}
                </span>
                {!stripCompact ? (
                  <>
                    <span className="text-border">·</span>
                    <span className="tabular-nums text-foreground/90">
                      24h {fmtTps(m?.avgTps24h ?? null)}
                    </span>
                  </>
                ) : null}
              </div>
            </TooltipTrigger>
            <TooltipContent side="top" className="max-w-xs text-xs">
              {stripCompact ? (
                <>
                  Mean tokens per second over completion traffic in the <strong>last hour</strong> only. Switch status
                  bar to <strong>Full</strong> in Look &amp; feel settings to also show the 24-hour average.
                </>
              ) : (
                <>
                  Mean tokens per second over completion observations recorded by the dashboard proxy:{" "}
                  <strong>1h</strong> = rolling last hour, <strong>24h</strong> = rolling last day. Identical values mean
                  similar average load in both windows.
                </>
              )}
            </TooltipContent>
          </Tooltip>
          ) : null}
          {!stripHidden && loadsShort ? (
            <>
              <Separator orientation="vertical" className="h-3" />
              <Tooltip>
                <TooltipTrigger asChild>
                  <NavLink
                    to="/models"
                    className="flex max-w-[min(200px,40vw)] shrink-0 items-center gap-1 truncate rounded px-1 py-0.5 font-mono text-[0.62rem] text-foreground/85 hover:bg-muted"
                  >
                    <Layers className="h-3 w-3 shrink-0 text-primary" aria-hidden />
                    {loadsShort}
                  </NavLink>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-sm text-xs">
                  {m?.loadedCount === 1
                    ? "One model reported loaded in the latest sampler snapshot. Open Models for the full inventory."
                    : `${m?.loadedCount ?? 0} models reported loaded; the name after the dot is the primary / first in the snapshot. Open Models for details.`}
                </TooltipContent>
              </Tooltip>
            </>
          ) : null}
          <Separator orientation="vertical" className="h-3" />
          <span className="shrink-0 whitespace-nowrap">
            <span className="font-semibold text-muted-foreground/90">Proxy</span> {rt.proxySummary}
          </span>
          <Separator orientation="vertical" className="h-3" />
          <span className="shrink-0 whitespace-nowrap">
            <span className="font-semibold text-muted-foreground/90">Sampler</span> {rt.samplerLabel}
          </span>
          <Separator orientation="vertical" className="h-3" />
          <span className="shrink-0 whitespace-nowrap">{rt.apiLockLabel}</span>
        </div>
        <div className="flex shrink-0 items-center gap-x-1.5">
          <Separator orientation="vertical" className="h-3" />
          <LmsStatusPanel
            summaryLabel="LMS"
            className="group relative shrink-0"
            panelClassName="absolute bottom-full right-0 z-[90] mb-1.5 max-h-[min(40vh,280px)] w-[min(420px,92vw)] overflow-auto rounded-lg border border-border bg-popover p-2 text-[0.72rem] text-popover-foreground shadow-lg"
          />
          <PanelHelp content={help.bottomBar} label="About the status bar" />
        </div>
      </div>
    </footer>
  );
}
