import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelHelp } from "../components/PanelHelp";
import { LogLineBlock } from "../components/LogLineBlock";
import { help } from "../lib/helpCopy";
import { streamAuthSse } from "../lib/sse";
import { isAbortError, toErrMessage } from "../lib/errors";
import { apiFetch } from "../lib/api";
import { formatBytesShort } from "../lib/format";
import { parseLogLine, type LogLevelKey } from "@/lib/parseLogLine";
import { useReportError } from "../context/ErrorToastContext";
import { Button } from "@/components/ui/button";
import { PageSection, TonedPanel } from "../components/page-layout";
import { cn } from "@/lib/utils";

type DashboardLogStorageStats = {
  bufferBytes: number;
  fileBytes: number | null;
  totalBytes: number;
  logFileConfigured: boolean;
};

const DASH_LEVEL_FILTER: Array<"all" | LogLevelKey> = [
  "all",
  "trace",
  "debug",
  "info",
  "warn",
  "error",
  "fatal",
  "unknown",
];

export default function Logs() {
  const reportError = useReportError();
  const [source, setSource] = useState("");
  const [filter, setFilter] = useState("");
  const [jsonLines, setJsonLines] = useState(false);
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const preRef = useRef<HTMLDivElement>(null);
  const dashPreRef = useRef<HTMLDivElement>(null);
  const acRef = useRef<AbortController | null>(null);

  const [dashLines, setDashLines] = useState<string[]>([]);
  /** Polling off until user resumes — avoids constant network + noisy JSON tail by default */
  const [dashPaused, setDashPaused] = useState(true);
  const [logStorage, setLogStorage] = useState<DashboardLogStorageStats | null>(
    null,
  );
  const [dashLevel, setDashLevel] = useState<"all" | LogLevelKey>("all");
  const [dashSearch, setDashSearch] = useState("");

  const query = useMemo(() => {
    const q = new URLSearchParams();
    if (source.trim()) q.set("source", source.trim());
    if (filter.trim()) q.set("filter", filter.trim());
    if (jsonLines) q.set("json", "true");
    return q.toString();
  }, [source, filter, jsonLines]);

  const stop = useCallback(() => {
    acRef.current?.abort();
    acRef.current = null;
    setRunning(false);
  }, []);

  const start = useCallback(() => {
    stop();
    setLines([]);
    const ac = new AbortController();
    acRef.current = ac;
    setRunning(true);
    const url = `/api/lms/logs/stream${query ? `?${query}` : ""}`;
    void (async () => {
      try {
        await streamAuthSse(
          url,
          (ev, data) => {
            if (ev !== "stdout" && ev !== "stderr") return;
            const line =
              data &&
              typeof data === "object" &&
              data !== null &&
              "line" in data
                ? String((data as { line: unknown }).line)
                : String(data);
            setLines((prev) => {
              const next = [...prev, `[${ev}] ${line}`];
              return next.length > 1200 ? next.slice(-1200) : next;
            });
          },
          { signal: ac.signal },
        );
      } catch (e) {
        if (isAbortError(e)) return;
        reportError(toErrMessage(e), { title: "LM Studio log stream" });
      } finally {
        setRunning(false);
        acRef.current = null;
      }
    })();
  }, [query, stop, reportError]);

  useEffect(() => {
    return () => stop();
  }, [stop]);

  useEffect(() => {
    if (!preRef.current) return;
    preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [lines.length]);

  useEffect(() => {
    if (!dashPreRef.current) return;
    dashPreRef.current.scrollTop = dashPreRef.current.scrollHeight;
  }, [dashLines.length]);

  const refreshDashboardLogs = useCallback(async () => {
    try {
      const [r, s] = await Promise.all([
        apiFetch<{ lines: string[] }>("/api/dashboard/logs"),
        apiFetch<DashboardLogStorageStats>("/api/dashboard/log-storage"),
      ]);
      setDashLines(r.lines ?? []);
      setLogStorage(s);
    } catch (e) {
      reportError(toErrMessage(e), { title: "Dashboard server logs" });
    }
  }, [reportError]);

  useEffect(() => {
    if (dashPaused) return;
    const ac = new AbortController();
    const pull = () => {
      if (document.hidden) return;
      void (async () => {
        try {
          const [r, s] = await Promise.all([
            apiFetch<{ lines: string[] }>("/api/dashboard/logs", {
              signal: ac.signal,
            }),
            apiFetch<DashboardLogStorageStats>("/api/dashboard/log-storage", {
              signal: ac.signal,
            }),
          ]);
          setDashLines(r.lines ?? []);
          setLogStorage(s);
        } catch (e) {
          if (isAbortError(e)) return;
          reportError(toErrMessage(e), { title: "Dashboard server logs" });
        }
      })();
    };
    pull();
    const id = window.setInterval(pull, 5000);
    const onVis = () => {
      if (!document.hidden) pull();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVis);
      ac.abort();
    };
  }, [dashPaused, reportError]);

  useEffect(() => {
    void refreshDashboardLogs();
  }, [refreshDashboardLogs]);

  const filteredDashLines = useMemo(() => {
    let xs = dashLines;
    const q = dashSearch.trim().toLowerCase();
    if (q) xs = xs.filter((ln) => ln.toLowerCase().includes(q));
    if (dashLevel !== "all") {
      xs = xs.filter((ln) => {
        const p = parseLogLine(ln);
        return p.kind === "structured" && p.levelKey === dashLevel;
      });
    }
    return xs;
  }, [dashLines, dashSearch, dashLevel]);

  return (
    <div className="logs-observatory relative mx-auto min-h-0 w-full max-w-[1400px] px-4 py-6 md:px-6">
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(ellipse_90%_80%_at_50%_-20%,hsl(var(--primary)/0.12),transparent)]"
        aria-hidden
      />
      <header className="relative mb-6 border-b border-border/60 pb-5">
        <p className="font-mono text-[0.62rem] font-semibold uppercase tracking-[0.28em] text-muted-foreground">
          Observability
        </p>
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl">
          Logs
        </h1>
        <p className="mt-2 w-full text-pretty text-sm leading-relaxed text-muted-foreground">
          <strong>LM Studio:</strong> streamed <code className="rounded bg-muted px-1 py-0.5">lms log stream</code> output (authenticated SSE).{" "}
          <strong>This server:</strong> recent log lines from the dashboard process. Errors still appear as toasts.
        </p>
      </header>

      <div className="relative grid gap-8 lg:grid-cols-2 lg:items-stretch lg:gap-10">
        <PageSection
          className="lg:flex lg:h-full lg:min-h-0 lg:flex-col"
          title="LM Studio stream"
          description={
            <>
              Host <code className="rounded bg-muted px-1 py-0.5">lms log stream</code>
              , authenticated SSE.
            </>
          }
          helpContent={help.logsStream}
          helpLabel="About log streaming"
        >
          <TonedPanel className="space-y-4 lg:flex lg:min-h-0 lg:flex-1 lg:flex-col">
            <div className="flex flex-wrap gap-2">
              <span className="w-full text-[0.65rem] font-medium uppercase tracking-wider text-muted-foreground/90">
                Source
              </span>
              {(
                [
                  { label: "Any", v: "" },
                  { label: "engine", v: "engine" },
                  { label: "server", v: "server" },
                  { label: "http", v: "http" },
                ] as const
              ).map(({ label, v }) => (
                <button
                  key={v || "any"}
                  type="button"
                  className={
                    "segment" + (source === v ? " segment-active" : "")
                  }
                  onClick={() => setSource(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">
                Source override (optional)
              </span>
              <input
                className="rounded-md border border-input/80 bg-background px-3 py-2 text-sm"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="e.g. engine"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Filter (optional)</span>
              <input
                className="rounded-md border border-input/80 bg-background px-3 py-2 text-sm"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              />
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={jsonLines}
                onChange={(e) => setJsonLines(e.target.checked)}
                className="h-4 w-4 rounded border-input"
              />
              <span>JSON lines (--json)</span>
            </label>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                disabled={running}
                onClick={() => void start()}
              >
                {running ? "Streaming…" : "Start stream"}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={!running}
                onClick={stop}
              >
                Stop
              </Button>
            </div>
            <div className="hidden min-h-0 flex-1 lg:block" aria-hidden />
          </TonedPanel>
        </PageSection>

        <PageSection
          className="flex min-h-0 flex-col lg:h-full lg:min-h-0"
          title="LM Studio output"
          description="Output from the stream (controls left; newest at bottom)."
        >
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/45">
            <div
              ref={preRef}
              className={cn(
                "m-0 min-h-[12rem] flex-1 overflow-auto p-4 font-mono text-[0.78rem] leading-relaxed",
                "max-h-[min(70vh,720px)] lg:max-h-none",
                "space-y-1.5 bg-muted/80 text-foreground dark:bg-zinc-950/90 dark:text-emerald-100/90",
              )}
            >
              {lines.length ? (
                lines.map((ln, i) => (
                  <LogLineBlock
                    key={`l-${i}-${ln.slice(0, 32)}`}
                    line={ln}
                    showChannel
                  />
                ))
              ) : running ? (
                <span className="text-muted-foreground">…</span>
              ) : (
                <span className="text-muted-foreground">
                  — Start stream in the left column (off by default) —
                </span>
              )}
            </div>
          </div>
        </PageSection>
      </div>

      <PageSection
        className="mt-8"
        title="Dashboard server"
        emphasis
        description="Fastify / pino: stdout + in-memory tail here. Optional LOG_FILE env appends same NDJSON to disk. Paused until Resume; Refresh pulls buffer and storage stats."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => void refreshDashboardLogs()}
            >
              Refresh
            </Button>
            <Button
              type="button"
              size="sm"
              variant={dashPaused ? "default" : "outline"}
              onClick={() => setDashPaused((p) => !p)}
            >
              {dashPaused ? "Resume live" : "Pause"}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setDashLines([])}
            >
              Clear view
            </Button>
          </div>
        }
      >
        {logStorage ? (
          <p className="mb-2 font-mono text-[0.68rem] text-muted-foreground">
            Tail buffer {formatBytesShort(logStorage.bufferBytes)}
            {logStorage.logFileConfigured
              ? ` · on-disk ${logStorage.fileBytes != null ? formatBytesShort(logStorage.fileBytes) : "— (no file yet)"} · tracked ${formatBytesShort(logStorage.totalBytes)}`
              : null}
          </p>
        ) : null}
        <div className="mb-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-end">
          <label className="grid min-w-0 flex-1 gap-1 text-sm sm:min-w-[200px]">
            <span className="text-muted-foreground">Search lines</span>
            <input
              className="rounded-md border border-input/80 bg-background px-3 py-2 text-sm"
              value={dashSearch}
              onChange={(e) => setDashSearch(e.target.value)}
              placeholder="Substring match"
              autoComplete="off"
            />
          </label>
          <label className="grid w-full gap-1 text-sm sm:w-44">
            <span className="text-muted-foreground">Level (parsed JSON)</span>
            <select
              className="rounded-md border border-input/80 bg-background px-3 py-2 text-sm"
              value={dashLevel}
              onChange={(e) =>
                setDashLevel(e.target.value as "all" | LogLevelKey)
              }
            >
              {DASH_LEVEL_FILTER.map((lv) => (
                <option key={lv} value={lv}>
                  {lv === "all" ? "All levels" : lv}
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="overflow-hidden rounded-xl border border-border/45">
          <div
            ref={dashPreRef}
            className={cn(
              "m-0 max-h-[min(52vh,480px)] min-h-[12rem] overflow-auto p-4 font-mono text-[0.72rem] leading-relaxed",
              "space-y-1.5 bg-zinc-950 text-zinc-200 dark:text-emerald-100/90",
            )}
          >
            {filteredDashLines.length ? (
              filteredDashLines.map((ln, i) => (
                <LogLineBlock key={`d-${i}-${ln.slice(0, 24)}`} line={ln} />
              ))
            ) : dashLines.length ? (
              <span className="text-muted-foreground">
                No lines match search or level filter.
              </span>
            ) : dashPaused ? (
              <span className="text-muted-foreground">
                — paused — Refresh loads buffer; Resume enables 5s poll —
              </span>
            ) : (
              <span className="text-muted-foreground">— waiting for lines —</span>
            )}
          </div>
        </div>
      </PageSection>
    </div>
  );
}
