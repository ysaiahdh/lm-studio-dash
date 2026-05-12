import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { streamAuthSse } from "../lib/sse";
import { isAbortError } from "../lib/errors";

export default function Logs() {
  const [source, setSource] = useState("");
  const [filter, setFilter] = useState("");
  const [jsonLines, setJsonLines] = useState(false);
  const [running, setRunning] = useState(false);
  const [lines, setLines] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const acRef = useRef<AbortController | null>(null);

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
    setErr(null);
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
        setErr(e instanceof Error ? e.message : String(e));
      } finally {
        setRunning(false);
        acRef.current = null;
      }
    })();
  }, [query, stop]);

  useEffect(() => {
    return () => stop();
  }, [stop]);

  useEffect(() => {
    if (!preRef.current) return;
    preRef.current.scrollTop = preRef.current.scrollHeight;
  }, [lines.length]);

  return (
    <div className="grid">
      <div className="card">
        <div className="chart-title-row">
          <h3 style={{ margin: 0 }}>LM Studio log stream</h3>
          <PanelHelp content={help.logsStream} label="About log streaming" />
        </div>
        <p className="muted" style={{ marginTop: "0.35rem" }}>
          Runs <code>lms log stream</code> on the server. Uses SSE with auth headers (not
          EventSource).
        </p>
        <div className="grid" style={{ gap: "0.5rem", maxWidth: 640, marginTop: "0.75rem" }}>
          <div className="row log-source-chips" style={{ flexWrap: "wrap", alignItems: "center" }}>
            <span className="muted" style={{ fontSize: "0.78rem" }}>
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
          <label>
            Source (optional)
            <input value={source} onChange={(e) => setSource(e.target.value)} placeholder="e.g. engine" />
          </label>
          <label>
            Filter (optional)
            <input value={filter} onChange={(e) => setFilter(e.target.value)} />
          </label>
          <label className="row" style={{ gap: "0.5rem" }}>
            <input
              type="checkbox"
              checked={jsonLines}
              onChange={(e) => setJsonLines(e.target.checked)}
              style={{ width: "auto" }}
            />
            <span>JSON lines (--json)</span>
          </label>
          <div className="row" style={{ gap: "0.5rem" }}>
            <button type="button" className="primary" disabled={running} onClick={() => void start()}>
              {running ? "Streaming…" : "Start"}
            </button>
            <button type="button" disabled={!running} onClick={stop}>
              Stop
            </button>
          </div>
        </div>
        {err && <p className="error">{err}</p>}
      </div>
      <div className="card">
        <h4 className="chart-subhead" style={{ marginTop: 0 }}>
          Output
        </h4>
        <pre ref={preRef} className="log" style={{ maxHeight: "min(70vh, 720px)", overflow: "auto" }}>
          {lines.length ? lines.join("\n") : running ? "…" : "—"}
        </pre>
      </div>
    </div>
  );
}
