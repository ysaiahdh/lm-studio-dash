import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch } from "../lib/api";
import { formatSampleAgeMs } from "../lib/format";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";

type Health = { ok: boolean; time: number; lmBaseUrl: string; listenHost?: string; lastSampleTs?: number | null };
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

  const sampleAge = formatSampleAgeMs(health?.lastSampleTs);
  const host = health?.listenHost ?? "—";
  const port = typeof window !== "undefined" ? window.location.port || "8787" : "";
  const apiLock = cfg?.mutationsRequireApiKey || cfg?.requireApiKeyForReads;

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
        <span className="bottombar-item" title="LM Studio REST base URL">
          <strong>LM</strong> {health?.lmBaseUrl ?? "—"}
        </span>
        <span className="bottombar-sep" aria-hidden>
          ·
        </span>
        <span className="bottombar-item">
          <strong>Proxy</strong>{" "}
          {cfg?.proxyEnabled ? `on :${cfg.proxyPort ?? "—"}` : "off"}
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
        <Link to="/logs" className="bottombar-link">
          Logs
        </Link>
        <PanelHelp content={help.bottomBar} label="About the status bar" />
      </div>
    </footer>
  );
}
