import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw } from "lucide-react";
import { apiFetch } from "../lib/api";
import { useReportError, useReportSuccess } from "../context/ErrorToastContext";
import { useRuntime } from "../context/RuntimeContext";
import { toErrMessage } from "../lib/errors";
import { help } from "../lib/helpCopy";
import { PanelHelp } from "./PanelHelp";
import { TonedPanel } from "./page-layout";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type Props = {
  /** After start/stop: parent refresh (e.g. Models catalog) + runtime health. */
  onLmsChanged?: () => void;
  /** Tighter layout for Connection details modal. */
  compact?: boolean;
  /**
   * When false, skip automatic `lms server status` fetch until user acts or panel activates.
   * Use with `active={dialogOpen}` so a closed dialog does not hit the API.
   */
  active?: boolean;
  /** Hide the LM HTTP sampler badge (e.g. when the parent already shows LM REST status). */
  hideHttpBadge?: boolean;
};

function lmHttpBadge(lmApiOk: boolean | null) {
  if (lmApiOk === true) {
    return (
      <Badge className="border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400">
        LM HTTP reachable
      </Badge>
    );
  }
  if (lmApiOk === false) {
    return <Badge variant="destructive">LM HTTP unreachable</Badge>;
  }
  return (
    <Badge variant="secondary" className="font-normal text-muted-foreground">
      LM HTTP unknown
    </Badge>
  );
}

export function LmsLocalServerControls({
  onLmsChanged,
  compact = false,
  active = true,
  hideHttpBadge = false,
}: Props) {
  const { health, refresh: refreshRuntime } = useRuntime();
  const reportError = useReportError();
  const reportSuccess = useReportSuccess();
  const [lmBaseUrl, setLmBaseUrl] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [actionBusy, setActionBusy] = useState<"start" | "stop" | null>(null);

  const lmApiOk =
    health?.lmApiOk === true ? true : health?.lmApiOk === false ? false : null;

  const loadConfig = useCallback(async () => {
    try {
      const c = await apiFetch<{ lmBaseUrl?: string }>("/api/config");
      setLmBaseUrl(typeof c.lmBaseUrl === "string" ? c.lmBaseUrl.trim() : null);
    } catch {
      setLmBaseUrl(null);
    }
  }, []);

  const loadStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      const r = await apiFetch<{ text?: string; error?: string }>(
        "/api/lms/server/status",
      );
      if (r.error) {
        reportError(r.error, { title: "LM local API" });
        setStatusText(null);
      } else {
        setStatusText((r.text ?? "").trim() || "(empty)");
      }
    } catch (e) {
      reportError(toErrMessage(e), { title: "LM local API" });
      setStatusText(null);
    } finally {
      setLoadingStatus(false);
    }
  }, [reportError]);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  useEffect(() => {
    if (!active) return;
    void loadStatus();
  }, [active, loadStatus]);

  const afterMutation = useCallback(async () => {
    await loadStatus();
    await refreshRuntime();
    onLmsChanged?.();
  }, [loadStatus, onLmsChanged, refreshRuntime]);

  const doStart = async () => {
    setActionBusy("start");
    try {
      await apiFetch("/api/lms/server/start", { method: "POST" });
      reportSuccess("Started LM Studio local API server (`lms server start`).", {
        title: "LM local API",
      });
      await afterMutation();
    } catch (e) {
      reportError(toErrMessage(e), { title: "LM local API" });
    } finally {
      setActionBusy(null);
    }
  };

  const doStop = async () => {
    setActionBusy("stop");
    try {
      await apiFetch("/api/lms/server/stop", { method: "POST" });
      reportSuccess("Stopped LM Studio local API server (`lms server stop`).", {
        title: "LM local API",
      });
      await afterMutation();
    } catch (e) {
      reportError(toErrMessage(e), { title: "LM local API" });
    } finally {
      setActionBusy(null);
    }
  };

  const busy = actionBusy != null;

  const actions = (
    <div
      className={cn(
        "flex flex-wrap items-center gap-2",
        compact ? "justify-start" : "gap-2",
      )}
    >
      <Button
        type="button"
        size="sm"
        variant="secondary"
        className="font-semibold"
        disabled={busy || loadingStatus}
        onClick={() => void doStart()}
      >
        {actionBusy === "start" ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
        ) : null}
        Start API server
      </Button>
      <Button
        type="button"
        size="sm"
        variant="destructive"
        className="font-semibold"
        disabled={busy || loadingStatus}
        onClick={() => void doStop()}
      >
        {actionBusy === "stop" ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
        ) : null}
        Stop API server
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="font-semibold"
        disabled={busy || loadingStatus}
        onClick={() => void loadStatus()}
      >
        {loadingStatus ? (
          <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" />
        ) : (
          <RefreshCw className="mr-1 h-3.5 w-3.5 opacity-80" />
        )}
        Refresh status
      </Button>
    </div>
  );

  const statusBlock =
    statusText != null ? (
      compact ? (
        <p
          className="mt-2 truncate font-mono text-[0.68rem] leading-snug text-muted-foreground"
          title={statusText}
        >
          <span className="text-foreground/80">lms server status: </span>
          {statusText}
        </p>
      ) : (
        <pre className="mt-3 max-h-32 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-border/40 bg-background/60 p-2.5 font-mono text-[0.7rem] leading-relaxed text-foreground/90">
          {statusText}
        </pre>
      )
    ) : loadingStatus && active ? (
      <p className="mt-2 text-xs text-muted-foreground">Loading status…</p>
    ) : null;

  if (compact) {
    return (
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {!hideHttpBadge ? lmHttpBadge(lmApiOk) : null}
          <PanelHelp content={help.lmsLocalApi} label="About LM local API controls" />
        </div>
        {lmBaseUrl ? (
          <p className="break-all font-mono text-[0.65rem] text-muted-foreground">
            Dashboard <code className="text-foreground/85">LM_BASE_URL</code>: {lmBaseUrl}
          </p>
        ) : null}
        {actions}
        {statusBlock}
        <p className="text-[0.65rem] leading-snug text-muted-foreground">
          Mutations require write access when the dashboard API key is configured.
        </p>
      </div>
    );
  }

  return (
    <TonedPanel className="mb-0 border-primary/15 bg-muted/[0.08]">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              LM Studio local API (headless)
            </h3>
            <PanelHelp content={help.lmsLocalApi} label="About LM local API controls" />
          </div>
          <p className="text-pretty text-[0.78rem] leading-relaxed text-foreground/75">
            A model can be loaded while the OpenAI-compatible HTTP server stays off. Start it here
            for Chat, tools, and <code className="rounded bg-muted/80 px-1 py-px text-[0.72rem]">LM_BASE_URL</code>{" "}
            checks—useful when you run <code className="rounded bg-muted/80 px-1 py-px text-[0.72rem]">lms</code>{" "}
            headless without the LM Studio GUI.
          </p>
        </div>
        <div className="shrink-0">{hideHttpBadge ? null : lmHttpBadge(lmApiOk)}</div>
      </div>
      {lmBaseUrl ? (
        <p className="mt-2 break-all font-mono text-[0.68rem] text-muted-foreground">
          <span className="text-foreground/75">Target: </span>
          {lmBaseUrl}
        </p>
      ) : null}
      <div className="mt-3">{actions}</div>
      <p className="mt-2 text-[0.7rem] text-muted-foreground">
        <code className="rounded bg-muted/70 px-1 py-px text-[0.68rem]">lms server status</code>{" "}
        output below. “LM HTTP” reflects the dashboard sampler reachability to that base URL.
      </p>
      {statusBlock}
    </TonedPanel>
  );
}
