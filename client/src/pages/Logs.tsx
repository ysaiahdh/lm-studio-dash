import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelHelp } from "../components/PanelHelp";
import { LogLineBlock } from "../components/LogLineBlock";
import { help } from "../lib/helpCopy";
import { streamAuthSse } from "../lib/sse";
import { isAbortError, toErrMessage } from "../lib/errors";
import { apiFetch } from "../lib/api";
import { useReportError } from "../context/ErrorToastContext";
import { Button } from "@/components/ui/button";
import { PageSection, TonedPanel } from "../components/page-layout";
import { cn } from "@/lib/utils";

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
      const r = await apiFetch<{ lines: string[] }>("/api/dashboard/logs");
      setDashLines(r.lines ?? []);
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
          const r = await apiFetch<{ lines: string[] }>("/api/dashboard/logs", {
            signal: ac.signal,
          });
          setDashLines(r.lines ?? []);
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

      <div className="relative grid gap-8 lg:grid-cols-2 lg:items-start lg:gap-10">
        <PageSection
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
          <TonedPanel className="space-y-4">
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
          </TonedPanel>
        </PageSection>

        <PageSection
          title="LM Studio output"
          description="Output from the stream (controls left; newest at bottom)."
        >
          <div className="overflow-hidden rounded-xl border border-border/45">
            <div
              ref={preRef}
              className={cn(
                "m-0 max-h-[min(70vh,720px)] min-h-[200px] overflow-auto p-4 font-mono text-[0.78rem] leading-relaxed",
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
        description="Fastify / pino: stdout + in-memory tail here. Optional LOG_FILE env appends same NDJSON to disk. Paused until Resume; Refresh pulls once."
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
        <div className="overflow-hidden rounded-xl border border-border/45">
          <div
            ref={dashPreRef}
            className={cn(
              "m-0 max-h-[min(52vh,480px)] min-h-[12rem] overflow-auto p-4 font-mono text-[0.72rem] leading-relaxed",
              "space-y-1.5 bg-zinc-950 text-zinc-200 dark:text-emerald-100/90",
            )}
          >
            {dashLines.length ? (
              dashLines.map((ln, i) => (
                <LogLineBlock key={`d-${i}-${ln.slice(0, 24)}`} line={ln} />
              ))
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
