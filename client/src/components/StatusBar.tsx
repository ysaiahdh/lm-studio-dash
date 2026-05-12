import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../lib/api";
import { formatSampleAgeMs } from "../lib/format";
import { truncateMiddle } from "../lib/truncateMiddle";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";

type Health = {
  ok: boolean;
  time: number;
  lmBaseUrl: string;
  listenHost?: string;
  lastSampleTs?: number | null;
  lmApiOk?: boolean | null;
};
type Config = {
  proxyEnabled: boolean;
  proxyPort: number | null;
  sampleIntervalMs: number;
  mutationsRequireApiKey: boolean;
  requireApiKeyForReads: boolean;
};

export default function StatusBar() {
  const [health, setHealth] = useState<Health | null>(null);
  const [cfg, setCfg] = useState<Config | null>(null);
  const [lmsText, setLmsText] = useState<string | null>(null);
  const [lmsErr, setLmsErr] = useState<string | null>(null);
  const [lmsLoading, setLmsLoading] = useState(false);

  const tick = useCallback(async (signal: AbortSignal) => {
    try {
      const [h, c] = await Promise.all([
        apiFetch<Health>("/api/health", { signal }),
        apiFetch<Config>("/api/config", { signal }),
      ]);
      setHealth(h);
      setCfg(c);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const ac = new AbortController();
    void tick(ac.signal);
    const id = setInterval(() => void tick(ac.signal), 8000);
    return () => {
      clearInterval(id);
      ac.abort();
    };
  }, [tick]);

  const loadLms = useCallback(async () => {
    setLmsLoading(true);
    setLmsErr(null);
    try {
      const r = await apiFetch<{ text?: string; error?: string }>("/api/lms/server/status");
      if (r.error) setLmsErr(r.error);
      else setLmsText(r.text ?? "");
    } catch (e) {
      setLmsErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLmsLoading(false);
    }
  }, []);

  const sampleAge = formatSampleAgeMs(health?.lastSampleTs);
  const host = health?.listenHost ?? "—";
  const port = typeof window !== "undefined" ? window.location.port || "8787" : "";
  const apiLock = cfg?.mutationsRequireApiKey || cfg?.requireApiKeyForReads;
  const lmUrl = health?.lmBaseUrl ?? "—";
  const lmPill =
    health?.lmApiOk === true ? (
      <span className="bottombar-pill bottombar-pill-ok" title="LM REST reachable at last sample">
        LM OK
      </span>
    ) : health?.lmApiOk === false ? (
      <span className="bottombar-pill bottombar-pill-bad" title="LM REST unreachable at last sample">
        LM fail
      </span>
    ) : (
      <span className="bottombar-pill" title="No LM reachability sample yet">
        LM —
      </span>
    );

  return (
    <footer className="app-bottombar" aria-label="Runtime status">
      <div className="bottombar-inner">
        <span className="bottombar-item">
          <strong>Sample</strong> {sampleAge}
        </span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <span className="bottombar-item" title="Dashboard listen address">
          <strong>Bind</strong> {host}:{port || "—"}
        </span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        {lmPill}
        <span className="bottombar-item bottombar-item-lm" title={lmUrl}>
          <strong>LM</strong>{" "}
          <span className="bottombar-truncate mono">{truncateMiddle(lmUrl, 44)}</span>
        </span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <span className="bottombar-item">
          <strong>Proxy</strong> {cfg?.proxyEnabled ? `on :${cfg.proxyPort ?? "—"}` : "off"}
        </span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <span className="bottombar-item">
          <strong>Sampler</strong> {cfg ? `${cfg.sampleIntervalMs / 1000}s` : "—"}
        </span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <span className="bottombar-item">{apiLock ? "API key enforced" : "Open reads"}</span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <details
          className="bottombar-lms bottombar-item"
          onToggle={(e) => {
            const el = e.currentTarget;
            if (!el.open || lmsText != null || lmsErr) return;
            void loadLms();
          }}
        >
          <summary>LMS</summary>
          <div className="bottombar-lms-panel">
            {lmsLoading && <span className="muted">Loading…</span>}
            {lmsErr && <span className="error">{lmsErr}</span>}
            {!lmsLoading && !lmsErr && lmsText != null && <pre>{lmsText}</pre>}
          </div>
        </details>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <Link to="/logs" className="bottombar-link">
          Logs
        </Link>
        <PanelHelp content={help.bottomBar} label="About the status bar" />
      </div>
    </footer>
  );
}
