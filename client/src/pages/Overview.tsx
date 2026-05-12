import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "../lib/api";

type Health = {
  ok: boolean;
  time: number;
  lmBaseUrl: string;
  listenHost?: string;
};
type Latest = {
  row: {
    ts: number;
    cpu_percent: number | null;
    mem_used_bytes: number | null;
    mem_total_bytes: number | null;
    disk_free_bytes: number | null;
    disk_path: string | null;
    net_rx_bps: number | null;
    net_tx_bps: number | null;
    gpu_util: number | null;
    lm_api_ok: number;
  } | null;
};

function fmtBytes(n: number | null | undefined): string {
  if (n == null) return "—";
  const gb = n / 1024 ** 3;
  return `${gb.toFixed(2)} GiB`;
}

function fmtNet(bps: number | null | undefined): string {
  if (bps == null) return "—";
  if (bps >= 1e6) return `${(bps / 1e6).toFixed(2)} MB/s`;
  if (bps >= 1e3) return `${(bps / 1e3).toFixed(1)} KB/s`;
  return `${bps.toFixed(0)} B/s`;
}

export default function Overview() {
  const [health, setHealth] = useState<Health | null>(null);
  const [status, setStatus] = useState<string>("");
  const [ps, setPs] = useState<unknown>(null);
  const [latest, setLatest] = useState<Latest["row"]>(null);
  const [err, setErr] = useState<string | null>(null);

  const tick = useCallback(async (signal: AbortSignal) => {
    try {
      const [h, st, p, l] = await Promise.all([
        apiFetch<Health>("/api/health", { signal }),
        apiFetch<{ text: string }>("/api/lms/server/status", { signal }),
        apiFetch<{ data: unknown }>("/api/lms/ps", { signal }),
        apiFetch<Latest>("/api/metrics/latest", { signal }),
      ]);
      setHealth(h);
      setStatus(st.text);
      setPs(p.data);
      setLatest(l.row);
      setErr(null);
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    let intervalId: ReturnType<typeof setInterval> | undefined;
    let ac: AbortController | null = null;
    const run = () => {
      ac?.abort();
      ac = new AbortController();
      void tick(ac.signal);
    };
    run();
    intervalId = setInterval(run, 5000);
    return () => {
      if (intervalId) clearInterval(intervalId);
      ac?.abort();
    };
  }, [tick]);

  return (
    <div>
      <h1 className="page-title">Overview</h1>
      <p className="page-sub">
        Live health from the sampler and <code>lms</code>. Data refreshes every five seconds.
      </p>
      {latest && (
        <div className="stat-grid" style={{ marginBottom: "1rem" }}>
          <div className="stat">
            <div className="stat-label">CPU</div>
            <div className="stat-value">{latest.cpu_percent?.toFixed(1) ?? "—"}%</div>
          </div>
          <div className="stat">
            <div className="stat-label">Memory</div>
            <div className="stat-value">
              {fmtBytes(latest.mem_used_bytes)}
              <span className="muted" style={{ fontSize: "0.75rem", fontWeight: 500 }}>
                {" "}
                / {fmtBytes(latest.mem_total_bytes)}
              </span>
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">Disk free</div>
            <div className="stat-value">{fmtBytes(latest.disk_free_bytes)}</div>
          </div>
          <div className="stat">
            <div className="stat-label">Network</div>
            <div className="stat-value" style={{ fontSize: "0.95rem" }}>
              ↓ {fmtNet(latest.net_rx_bps)}
              <br />
              ↑ {fmtNet(latest.net_tx_bps)}
            </div>
          </div>
          <div className="stat">
            <div className="stat-label">LM REST</div>
            <div className={`stat-value ${latest.lm_api_ok ? "ok" : "error"}`}>
              {latest.lm_api_ok ? "Reachable" : "Unreachable"}
            </div>
          </div>
        </div>
      )}

      <div className="grid cols-2">
        <div className="card">
          <h2>Health</h2>
          {err && <div className="error">{err}</div>}
          <p className="muted">
            LM base URL: <strong>{health?.lmBaseUrl ?? "…"}</strong>
          </p>
          {health?.listenHost && (
            <p className="muted">
              Dashboard bind: <code>{health.listenHost}</code>
            </p>
          )}
          <p>
            Server time: {health ? new Date(health.time).toLocaleString() : "—"}
          </p>
          <p className="muted" style={{ marginBottom: "0.35rem" }}>
            <code>lms server status</code>
          </p>
          <pre className="log">{status || "—"}</pre>
        </div>
        <div className="card">
          <h2>Latest sample</h2>
          {!latest && <p className="muted">No samples yet (wait for sampler).</p>}
          {latest && (
            <ul style={{ margin: 0, paddingLeft: "1.1rem" }}>
              <li>CPU load: {latest.cpu_percent?.toFixed(1) ?? "—"}%</li>
              <li>
                Memory: {fmtBytes(latest.mem_used_bytes)} / {fmtBytes(latest.mem_total_bytes)}
              </li>
              <li>
                Disk free ({latest.disk_path ?? "/"}): {fmtBytes(latest.disk_free_bytes)}
              </li>
              <li>
                Network: ↓ {fmtNet(latest.net_rx_bps)} · ↑ {fmtNet(latest.net_tx_bps)}
              </li>
              <li>GPU util (best-effort): {latest.gpu_util?.toFixed(1) ?? "—"}%</li>
              <li className={latest.lm_api_ok ? "ok" : "error"}>
                LM REST reachable: {latest.lm_api_ok ? "yes" : "no"}
              </li>
            </ul>
          )}
        </div>
        <div className="card" style={{ gridColumn: "1 / -1" }}>
          <h2>Loaded models (`lms ps --json`)</h2>
          <pre className="log">{JSON.stringify(ps, null, 2)}</pre>
        </div>
      </div>
    </div>
  );
}
