import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { streamAuthSse } from "../lib/sse";
import { isAbortError, toErrMessage } from "../lib/errors";
import { apiFetch } from "../lib/api";
import { useReportError } from "../context/ErrorToastContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export default function Logs() {
  const reportError = useReportError();
  const [source, setSource] = useState("");
  const [filter, setFilter] = useState("");
  const [jsonLines, setJsonLines] = useState(false);
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const preRef = useRef<HTMLPreElement>(null);
  const dashPreRef = useRef<HTMLPreElement>(null);
  const acRef = useRef<AbortController | null>(null);

  const [dashLines, setDashLines] = useState<string[]>([]);
  const [dashPaused, setDashPaused] = useState(false);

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
              data && typeof data === "object" && data !== null && "line" in data
                ? String((data as { line: unknown }).line)
                : String(data);
            setLines((prev) => {
              const next = [...prev, `[${ev}] ${line}`];
              return next.length > 1200 ? next.slice(-1200) : next;
            });
          },
          { signal: ac.signal }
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

  useEffect(() => {
    if (dashPaused) return;
    const ac = new AbortController();
    const pull = () => {
      if (document.hidden) return;
      void (async () => {
        try {
          const r = await apiFetch<{ lines: string[] }>("/api/dashboard/logs", { signal: ac.signal });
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
        <h1 className="mt-1 font-display text-2xl font-bold tracking-tight text-foreground md:text-3xl">Logs</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
          Dashboard server tail (this process) and live LM Studio CLI stream. Errors from either path surface as
          corner alerts app-wide.
        </p>
      </header>

      <div className="relative grid gap-6 lg:grid-cols-2 lg:gap-8">
        <Card className="overflow-hidden border-border/80 bg-card/80 shadow-md ring-1 ring-border/40">
          <CardHeader className="space-y-1 border-b border-border/50 bg-muted/20 pb-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle className="font-display text-lg">Dashboard server</CardTitle>
                <CardDescription className="mt-1 text-xs leading-relaxed">
                  Recent lines from the dashboard Node process (Fastify / pino). Ring buffer; not persisted.
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant={dashPaused ? "default" : "outline"}
                  onClick={() => setDashPaused((p) => !p)}
                >
                  {dashPaused ? "Resume" : "Pause"}
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => setDashLines([])}>
                  Clear view
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <pre
              ref={dashPreRef}
              className={cn(
                "m-0 max-h-[min(52vh,480px)] min-h-[12rem] overflow-auto border-t border-border/40 p-4 font-mono text-[0.72rem] leading-relaxed",
                "bg-zinc-950 text-zinc-200 dark:text-emerald-100/90"
              )}
            >
              {dashLines.length ? dashLines.join("\n") : dashPaused ? "— paused —" : "— waiting for lines —"}
            </pre>
          </CardContent>
        </Card>

        <Card className="overflow-hidden border-border/80 bg-card/80 shadow-md ring-1 ring-border/40">
          <CardHeader className="space-y-1 border-b border-border/50 bg-muted/20 pb-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <CardTitle className="font-display text-lg">LM Studio stream</CardTitle>
                <CardDescription className="mt-1 text-xs leading-relaxed">
                  Runs <code className="rounded bg-muted px-1 py-0.5">lms log stream</code> on the host. SSE with auth
                  headers.
                </CardDescription>
              </div>
              <PanelHelp content={help.logsStream} label="About log streaming" />
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <div className="flex flex-wrap gap-2">
              <span className="w-full text-[0.7rem] font-medium uppercase tracking-wider text-muted-foreground">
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
                  className={"segment" + (source === v ? " segment-active" : "")}
                  onClick={() => setSource(v)}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Source override (optional)</span>
              <input
                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="e.g. engine"
              />
            </label>
            <label className="grid gap-1 text-sm">
              <span className="text-muted-foreground">Filter (optional)</span>
              <input
                className="rounded-md border border-input bg-background px-3 py-2 text-sm"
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
              <Button type="button" disabled={running} onClick={() => void start()}>
                {running ? "Streaming…" : "Start stream"}
              </Button>
              <Button type="button" variant="outline" disabled={!running} onClick={stop}>
                Stop
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <Card className="relative mt-6 overflow-hidden border-border/80 bg-card/90 shadow-md ring-1 ring-border/40">
        <CardHeader className="border-b border-border/50 bg-muted/15 py-4">
          <CardTitle className="font-display text-base">LM Studio output</CardTitle>
          <CardDescription className="text-xs">Live tail from the stream above (latest lines at bottom).</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <pre
            ref={preRef}
            className={cn(
              "m-0 max-h-[min(70vh,720px)] min-h-[200px] overflow-auto border-t border-border/40 p-4 font-mono text-[0.78rem] leading-relaxed",
              "bg-muted/80 text-foreground dark:bg-zinc-950/90 dark:text-emerald-100/90"
            )}
          >
            {lines.length ? lines.join("\n") : running ? "…" : "— start stream to see output —"}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
