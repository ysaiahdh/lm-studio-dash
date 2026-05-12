import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";

type Meta = { serverVersion: string; node: string; platform: string };

export default function Info() {
  const [meta, setMeta] = useState<Meta | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const m = await apiFetch<Meta>("/api/meta");
        if (!cancelled) setMeta(m);
      } catch (e) {
        if (!cancelled) setErr(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="grid page-narrow">
      <section className="card">
        <div className="chart-title-row" style={{ marginBottom: "0.75rem" }}>
          <h2 style={{ margin: 0 }}>About this dashboard</h2>
          <PanelHelp content={help.infoAbout} label="About this page" />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          A local control surface for LM Studio: inventory, load/unload, metrics, optional HTTP
          proxy for token accounting, and operational logs. It is not affiliated with LM Studio;
          it shells out to the official <code>lms</code> CLI where possible.
        </p>
      </section>

      <section className="card">
        <div className="chart-title-row" style={{ marginBottom: "0.75rem" }}>
          <h3 style={{ margin: 0 }}>Security &amp; scope</h3>
          <PanelHelp content={help.infoSecurity} label="Security notes" />
        </div>
        <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
          <li>
            Treat the dashboard like any admin UI: bind to <code>127.0.0.1</code> unless you
            intentionally expose it on your LAN.
          </li>
          <li>
            When <code>API_KEY</code> is set, mutating routes require <code>X-API-Key</code>; reads
            can be locked with <code>REQUIRE_API_KEY_FOR_READS</code>.
          </li>
          <li>
            Live log streams and proxy “full” preview modes may capture model output; keep keys
            and network posture aligned with your threat model.
          </li>
        </ul>
      </section>

      <section className="card">
        <div className="chart-title-row" style={{ marginBottom: "0.75rem" }}>
          <h3 style={{ margin: 0 }}>Data retention</h3>
          <PanelHelp content={help.infoRetention} label="Retention" />
        </div>
        <p className="muted" style={{ marginTop: 0 }}>
          Metrics and completion observations live in a local SQLite database next to the server,
          pruned on a rolling window (see <code>METRICS_RETENTION_DAYS</code> in server config).
          Live activity buffers are in-memory only.
        </p>
      </section>

      <section className="card">
        <div className="chart-title-row" style={{ marginBottom: "0.75rem" }}>
          <h3 style={{ margin: 0 }}>Build metadata</h3>
          <PanelHelp content={help.infoMeta} label="Version metadata" />
        </div>
        {err && <p className="error">{err}</p>}
        {meta && (
          <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
            <li>
              Server package: <code>{meta.serverVersion}</code>
            </li>
            <li>
              Node: <code>{meta.node}</code>
            </li>
            <li>
              Platform: <code>{meta.platform}</code>
            </li>
            <li>
              UI served from the same process; see <code>GET /api/meta</code> for this payload.
            </li>
          </ul>
        )}
        {!meta && !err && <p className="muted">Loading…</p>}
      </section>
    </div>
  );
}
