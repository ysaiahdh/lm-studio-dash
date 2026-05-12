import { useCallback, useEffect, useMemo, useState } from "react";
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
import { isAbortError } from "../lib/errors";
import { coerceNumber, formatBytesGiB, formatBps } from "../lib/format";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";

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

export default function Overview() {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [live, setLive] = useState<LiveActivity | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showPs, setShowPs] = useState(false);

  const tick = useCallback(async (signal: AbortSignal) => {
    try {
      const [d, l] = await Promise.all([
        apiFetch<Dashboard>("/api/overview/dashboard", { signal }),
        apiFetch<LiveActivity>("/api/live/activity", { signal }),
      ]);
      setDash(d);
      setLive(l);
      setErr(null);
    } catch (e) {
      if (isAbortError(e)) return;
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void tick(ac.signal);
    const id = setInterval(() => void tick(ac.signal), 5000);
    return () => {
      clearInterval(id);
      ac.abort();
    };
  }, [tick]);

  const latest = dash?.latest;
  const sparkData = useMemo(
    () =>
      (dash?.spark24h ?? []).map((r) => ({
        t: r.bucket_ts,
        ct: r.completion_tokens,
        label: new Date(r.bucket_ts).toLocaleDateString(undefined, { month: "short", day: "numeric" }),
      })),
    [dash?.spark24h]
  );

  const lmOk = latest ? Boolean(coerceNumber(latest.lm_api_ok)) : null;

  return (
    <div className="overview-bento">
      {err && <p className="error">{err}</p>}

      <div className="bento-row">
        <div className="card bento-tile">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Fleet</h3>
            <PanelHelp content={help.overviewFleet} label="About fleet status" />
          </div>
          <p className="muted" style={{ margin: "0.35rem 0 0" }}>
            LM REST:{" "}
            <strong className={lmOk ? "ok" : lmOk === false ? "error" : ""}>
              {lmOk == null ? "—" : lmOk ? "reachable" : "unreachable"}
            </strong>
          </p>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.82rem" }}>
            Base <code>{dash?.lmBaseUrl ?? "—"}</code>
          </p>
          <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.82rem" }}>
            Bind <code>{dash?.listenHost ?? "—"}</code> · proxy{" "}
            {dash?.proxyEnabled ? `on :${dash?.proxyPort ?? "—"}` : "off"}
          </p>
        </div>

        <div className="card bento-tile">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Throughput</h3>
            <PanelHelp content={help.overviewThroughput} label="About throughput" />
          </div>
          <div className="summary-strip" style={{ marginTop: "0.5rem", flexWrap: "wrap" }}>
            <div>
              <span className="muted">1h runs </span>
              <strong>{dash?.completions1h?.n?.toLocaleString() ?? "—"}</strong>
            </div>
            <div>
              <span className="muted">1h out tok </span>
              <strong>{dash?.completions1h?.ct?.toLocaleString() ?? "—"}</strong>
            </div>
            <div>
              <span className="muted">24h runs </span>
              <strong>{dash?.completions24h?.n?.toLocaleString() ?? "—"}</strong>
            </div>
            <div>
              <span className="muted">24h out tok </span>
              <strong>{dash?.completions24h?.ct?.toLocaleString() ?? "—"}</strong>
            </div>
          </div>
          {sparkData.length > 1 && (
            <div style={{ marginTop: "0.65rem", height: 120 }}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={sparkData} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                  <defs>
                    <linearGradient id="sparkCt" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--accent)" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="var(--accent)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 9 }} interval="preserveStartEnd" minTickGap={28} />
                  <YAxis hide domain={[0, "auto"]} />
                  <Tooltip />
                  <Area
                    type="monotone"
                    dataKey="ct"
                    name="Completion tok / h"
                    stroke="var(--accent)"
                    fill="url(#sparkCt)"
                    strokeWidth={1.5}
                    isAnimationActive={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className="card bento-tile">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Power</h3>
            <PanelHelp content={help.overviewPower} label="About power" />
          </div>
          {latest ? (
            <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem", fontSize: "0.9rem" }}>
              <li>System: {coerceNumber(latest.power_system_watts)?.toFixed(1) ?? "—"} W</li>
              <li>CPU: {coerceNumber(latest.power_cpu_watts)?.toFixed(1) ?? "—"} W</li>
              <li>GPU: {coerceNumber(latest.power_gpu_watts)?.toFixed(1) ?? "—"} W</li>
            </ul>
          ) : (
            <p className="muted">No samples yet.</p>
          )}
        </div>
      </div>

      {latest && (
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Latest host sample</h3>
            <PanelHelp content={help.hardwareCharts} label="About hardware tiles" />
          </div>
          <div className="stat-grid" style={{ marginTop: "0.75rem" }}>
            <div className="stat">
              <div className="stat-label">CPU</div>
              <div className="stat-value">{coerceNumber(latest.cpu_percent)?.toFixed(1) ?? "—"}%</div>
            </div>
            <div className="stat">
              <div className="stat-label">Memory</div>
              <div className="stat-value" style={{ fontSize: "0.95rem" }}>
                {formatBytesGiB(coerceNumber(latest.mem_used_bytes) ?? undefined)}
                <span className="muted" style={{ fontSize: "0.72rem", fontWeight: 500 }}>
                  {" "}
                  / {formatBytesGiB(coerceNumber(latest.mem_total_bytes) ?? undefined)}
                </span>
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">GPU</div>
              <div className="stat-value" style={{ fontSize: "0.95rem" }}>
                {coerceNumber(latest.gpu_util)?.toFixed(1) ?? "—"}%
              </div>
            </div>
            <div className="stat">
              <div className="stat-label">Network</div>
              <div className="stat-value" style={{ fontSize: "0.85rem" }}>
                ↓ {formatBps(coerceNumber(latest.net_rx_bps) ?? undefined)}
                <br />↑ {formatBps(coerceNumber(latest.net_tx_bps) ?? undefined)}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="card">
        <div className="chart-title-row">
          <h3 style={{ margin: 0 }}>Live activity</h3>
          <PanelHelp content={help.overviewLive} label="About live activity" />
        </div>
        <p className="muted" style={{ margin: "0.25rem 0 0", fontSize: "0.78rem" }}>
          Mode: <code>{live?.mode ?? dash?.livePreviewMode ?? "—"}</code> · from proxy stream buffer
        </p>
        {!live?.entries.length && <p className="muted empty-hint">No recent streaming completions observed.</p>}
        {!!live?.entries.length && (
          <ul style={{ margin: "0.65rem 0 0", paddingLeft: "1.1rem" }}>
            {live.entries.slice(0, 12).map((e, i) => (
              <li key={`${e.model}:${e.lastTs}:${i}`}>
                <code>{e.model}</code> · {e.chunks} chunks
                {e.snippet ? (
                  <>
                    {" "}
                    — <span className="muted">{e.snippet}</span>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="grid cols-2">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Top models (24h)</h3>
          {!dash?.topModels24h.length && <p className="muted">No completions yet.</p>}
          <ol style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem" }}>
            {(dash?.topModels24h ?? []).map((m) => (
              <li key={m.model}>
                <code>{m.model}</code> — {m.ct.toLocaleString()} tok · {m.n} runs
              </li>
            ))}
          </ol>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Recent errors</h3>
          {!dash?.recentErrors.length && <p className="muted">None in the last 24h.</p>}
          <ul style={{ margin: "0.5rem 0 0", paddingLeft: "1.1rem", fontSize: "0.88rem" }}>
            {(dash?.recentErrors ?? []).map((e) => (
              <li key={e.id}>
                <span className="muted">{new Date(e.ts).toLocaleString()}</span> {e.type}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>LM server status</h3>
        <pre className="log">{dash?.serverStatusText || "—"}</pre>
        <button type="button" className="row" style={{ marginTop: "0.75rem" }} onClick={() => setShowPs((v) => !v)}>
          {showPs ? "Hide" : "Show"} raw loaded models (advanced)
        </button>
        {showPs && (
          <>
            <div className="chart-title-row" style={{ marginTop: "0.75rem" }}>
              <span className="muted">Raw loaded models JSON</span>
              <PanelHelp content={help.overviewPsRaw} label="About ps JSON" />
            </div>
            <pre className="log">{JSON.stringify(dash?.psSummary, null, 2)}</pre>
          </>
        )}
      </div>
    </div>
  );
}
