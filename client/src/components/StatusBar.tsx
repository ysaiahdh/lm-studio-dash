import { NavLink } from "react-router-dom";
import { Cpu, Gauge, Layers } from "lucide-react";
import { useRuntimeStatus } from "../context/RuntimeContext";
import { useShellMetricSnapshot } from "../context/DashboardStripContext";
import { useUiPrefsOptional } from "../context/UiPrefsContext";
import { truncateMiddle } from "../lib/truncateMiddle";
import { formatGiB, formatPct as fmtGpuPct, modelAccent } from "../lib/gpu";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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

function useMemoModelNames(m: ReturnType<typeof useShellMetricSnapshot>) {
  const info = m?.activeModelInfo ?? [];
  const names =
    info.length > 0
      ? info.map((x) => x.model)
      : (m?.activeModels ?? []).length > 0
        ? m!.activeModels
        : m?.primaryModel
          ? [m.primaryModel]
          : [];
  return [...new Set(names)];
}

export default function StatusBar() {
  const rt = useRuntimeStatus();
  const m = useShellMetricSnapshot();
  const ui = useUiPrefsOptional();
  const stripMode = ui?.prefs.shellStripMode ?? "full";
  const stripHidden = stripMode === "hidden";
  const stripCompact = stripMode === "compact";

  const lmOk = m?.lmApiOk ?? rt.lmApiOk;
  const modelNames = useMemoModelNames(m);
  const gpus = m?.gpus ?? [];
  const loadsShort =
    m?.loadedCount != null
      ? stripCompact
        ? `${m.loadedCount} loaded`
        : m.loadedCount === 1
          ? m.primaryModel
            ? truncateMiddle(m.primaryModel, 28)
            : "1 model"
          : `${m.loadedCount} models`
      : null;
  const hwShort =
    m != null && !stripHidden
      ? gpus.length > 1
        ? stripCompact
          ? `CPU ${fmtPct(m.cpuPct, 0)}% · ${gpus.length} GPUs · VRAM ${m.vramUsedGiB ?? "—"}/${m.vramTotalGiB ?? "—"}G`
          : `CPU ${fmtPct(m.cpuPct, 0)}% · ${gpus
              .map(
                (g) =>
                  `G${g.index} ${fmtGpuPct(g.utilizationGpu)} ${formatGiB(g.memoryUsedBytes, 0)}/${formatGiB(g.memoryTotalBytes, 0)}`,
              )
              .join(" · ")} · Σ ${m.vramUsedGiB ?? "—"}/${m.vramTotalGiB ?? "—"}G`
        : gpus.length === 1 && !stripCompact
          ? `CPU ${fmtPct(m.cpuPct, 0)}% · GPU ${fmtGpuPct(gpus[0]!.utilizationGpu)} · VRAM ${formatGiB(gpus[0]!.memoryUsedBytes, 1)}/${formatGiB(gpus[0]!.memoryTotalBytes, 1)}`
          : `CPU ${fmtPct(m.cpuPct, 0)}% · GPU ${fmtPct(m.gpuPct, 0)}% · VRAM ${m.vramUsedGiB ?? "—"}/${m.vramTotalGiB ?? "—"}G`
      : null;

  return (
    <footer
      className="fixed bottom-[52px] left-0 right-0 z-[60] border-t border-border/65 bg-background/85 pb-[env(safe-area-inset-bottom)] text-xs text-muted-foreground backdrop-blur-xl lg:bottom-0"
      aria-label="Runtime telemetry"
    >
      <div className="mx-auto flex min-h-[2.5rem] max-w-[1400px] flex-nowrap items-center gap-x-2.5 gap-y-1 px-3 py-1 sm:px-5">
        <div className="telemetry-strip flex min-w-0 flex-1 items-center gap-x-2 overflow-x-auto">
          <div className="flex shrink-0 items-center gap-x-1.5 lg:hidden">
            <span className="shrink-0 whitespace-nowrap">
              <span className="font-semibold text-muted-foreground/90">
                Sample
              </span>{" "}
              {rt.sampleAgeLabel}
            </span>
            <Separator orientation="vertical" className="h-3" />
            <span
              className="shrink-0 whitespace-nowrap"
              title="Listen address for this dashboard"
            >
              <span className="font-semibold text-muted-foreground/90">
                Bind
              </span>{" "}
              {rt.bindLabel}
            </span>
            <Separator orientation="vertical" className="h-3" />
            <Badge
              variant="outline"
              className={cn(
                "h-5 shrink-0 px-1.5 text-[0.62rem] font-bold",
                lmOk === true &&
                  "border-emerald-500/50 text-emerald-600 dark:text-emerald-400",
                lmOk === false && "border-destructive/50 text-destructive",
              )}
            >
              {lmOk === true ? "LM OK" : lmOk === false ? "LM down" : "LM —"}
            </Badge>
            <span
              className="min-w-0 max-w-[min(28vw,220px)] shrink truncate whitespace-nowrap font-mono text-[0.65rem]"
              title={rt.lmUrl}
            >
              <span className="font-semibold text-muted-foreground/90">LM</span>{" "}
              {truncateMiddle(rt.lmUrl, 44)}
            </span>
          </div>
          <Separator orientation="vertical" className="h-3 lg:hidden" />
          {hwShort ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <NavLink
                    to="/hardware"
                    className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border/50 bg-card/60 px-2 py-0.5 font-mono text-[11px] text-foreground/90 transition-colors hover:border-primary/40 hover:bg-muted/70"
                  >
                    <Cpu className="h-3.5 w-3.5 text-primary" aria-hidden />
                    {hwShort}
                  </NavLink>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-xs">
                  Latest host snapshot. Open Hardware for RAM, charts, and history.
                </TooltipContent>
              </Tooltip>
            </>
          ) : null}
          {!stripHidden ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <div className="flex shrink-0 cursor-default items-center gap-1.5 whitespace-nowrap rounded-md border border-border/40 bg-muted/30 px-2 py-0.5 font-mono text-[11px]">
                  <Gauge className="h-3.5 w-3.5 text-primary" aria-hidden />
                  <span className="font-semibold text-muted-foreground">
                    Avg tok/s
                  </span>{" "}
                  <span className="tabular-nums text-foreground/95">
                    1h {fmtTps(m?.avgTps1h ?? null)}
                  </span>
                  {!stripCompact ? (
                    <>
                      <span className="text-border">·</span>
                      <span className="tabular-nums text-foreground/95">
                        24h {fmtTps(m?.avgTps24h ?? null)}
                      </span>
                    </>
                  ) : null}
                </div>
              </TooltipTrigger>
                <TooltipContent side="top" className="max-w-xs text-xs">
                  {stripCompact ? (
                    <>
                      Mean completion <strong>tokens/s</strong> (1h). Set status bar to{" "}
                      <strong>Full</strong> in Look &amp; feel for 24h too.
                    </>
                  ) : (
                    <>
                      Mean tokens/s from SQLite completions over <strong>1h</strong> and{" "}
                      <strong>24h</strong>. Close values mean recent load matches the longer window.
                    </>
                  )}
                </TooltipContent>
            </Tooltip>
          ) : null}
          {!stripHidden && loadsShort ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <NavLink
                    to="/models"
                    className="flex max-w-[min(220px,40vw)] shrink-0 items-center gap-1.5 truncate rounded-md border border-border/50 bg-card/60 px-2 py-0.5 font-mono text-[11px] text-foreground/90 transition-colors hover:border-primary/40 hover:bg-muted/70"
                  >
                    <Layers
                      className="h-3.5 w-3.5 shrink-0 text-primary"
                      aria-hidden
                    />
                    <span className="truncate">{loadsShort}</span>
                    {modelNames.length > 0 && !stripCompact ? (
                      <span className="statusbar-models inline-flex shrink-0 items-center gap-1">
                        {modelNames.slice(0, 3).map((name) => (
                          <span
                            key={name}
                            className="statusbar-model-dot"
                            style={{ background: modelAccent(name) }}
                            title={name}
                            aria-hidden
                          />
                        ))}
                        {modelNames.length > 3 ? (
                          <span className="text-[0.58rem] text-muted-foreground">
                            +{modelNames.length - 3}
                          </span>
                        ) : null}
                      </span>
                    ) : null}
                  </NavLink>
                </TooltipTrigger>
                <TooltipContent side="top" className="max-w-sm text-xs">
                  {modelNames.length > 0 ? (
                    <ul className="space-y-1">
                      {modelNames.map((name) => (
                        <li key={name} className="flex items-center gap-1.5 font-mono text-[0.68rem]">
                          <span
                            className="inline-block size-1.5 shrink-0 rounded-full"
                            style={{ background: modelAccent(name) }}
                            aria-hidden
                          />
                          <span className="break-all">{name}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    "No loaded model in the latest snapshot. Open Models for the full list."
                  )}
                </TooltipContent>
              </Tooltip>
            </>
          ) : null}
        </div>
        <div
          className="runtime-strip flex shrink-0 items-center gap-x-1.5 border-l border-border/70 pl-2.5 text-muted-foreground sm:pl-3"
          aria-label="Dashboard runtime configuration"
        >
          <span className="shrink-0 whitespace-nowrap font-mono text-[0.62rem]">
            <span className="font-semibold text-muted-foreground/90">
              Proxy
            </span>{" "}
            {rt.proxySummary}
          </span>
          <Separator orientation="vertical" className="h-3" />
          <span className="shrink-0 whitespace-nowrap font-mono text-[0.62rem]">
            <span className="font-semibold text-muted-foreground/90">
              Sampler
            </span>{" "}
            {rt.samplerLabel}
          </span>
          <Separator orientation="vertical" className="h-3" />
          <span className="shrink-0 whitespace-nowrap font-mono text-[0.62rem]">
            {rt.apiLockLabel}
          </span>
          <Separator orientation="vertical" className="h-3" />
          <PanelHelp content={help.bottomBar} label="About the status bar" />
        </div>
      </div>
    </footer>
  );
}
