import { useEffect, useState } from "react";
import { apiFetch, getApiKey, setApiKey } from "../lib/api";

type Config = {
  lmBaseUrl: string;
  hasLmToken: boolean;
  sampleIntervalMs: number;
  retentionDays: number;
  proxyEnabled: boolean;
  proxyPort: number | null;
  requireApiKeyForReads: boolean;
  mutationsRequireApiKey: boolean;
  serveOnLan: boolean;
  listenHost: string;
  envHost: string;
  networkRestartPending: boolean;
  themeMode: "system" | "light" | "dark";
};

export default function Settings() {
  const [keyInput, setKeyInput] = useState(getApiKey());
  const [cfg, setCfg] = useState<Config | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [chatModel, setChatModel] = useState("");
  const [chatOut, setChatOut] = useState<string | null>(null);

  useEffect(() => {
    setKeyInput(getApiKey());
  }, []);

  const loadCfg = async () => {
    setErr(null);
    try {
      const c = await apiFetch<Config>("/api/config");
      setCfg(c);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void loadCfg();
  }, []);

  const saveKey = () => {
    setApiKey(keyInput.trim());
    setNote("Saved API key in this browser.");
    void loadCfg();
  };

  const serverAction = async (path: string) => {
    setErr(null);
    setNote(null);
    try {
      await apiFetch(path, { method: "POST" });
      setNote(`OK: ${path}`);
      await loadCfg();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const saveNetwork = async (serveOnLan: boolean) => {
    setErr(null);
    setNote(null);
    try {
      const res = await apiFetch<{
        ok: boolean;
        restartRequired: boolean;
        message?: string;
      }>("/api/settings/network", {
        method: "POST",
        json: { serveOnLan },
      });
      await loadCfg();
      setNote(res.message ?? (res.restartRequired ? "Saved. Restart required." : "Saved."));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const runChatTest = async () => {
    setErr(null);
    setChatOut(null);
    try {
      const res = await apiFetch<{ status: number; body?: unknown }>(
        "/api/lm/chat-test",
        {
          method: "POST",
          json: { model: chatModel.trim(), message: "Say OK.", max_tokens: 8 },
        }
      );
      setChatOut(JSON.stringify(res, null, 2));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const hostHint =
    typeof window !== "undefined" ? window.location.hostname : "this-mac";

  return (
    <div className="grid" style={{ maxWidth: 720 }}>
      <div>
        <h1 className="page-title">Settings</h1>
        <p className="page-sub">
          API access, networking, and diagnostics. Theme (Auto / Light / Dark) lives in the
          sidebar; with an API key saved here it also syncs to <code>server-prefs.json</code>{" "}
          so other browsers pick up the same default when they have no local override.
        </p>
      </div>
      <div className="card">
        <h2 style={{ marginTop: 0 }}>Browser API key</h2>
        <p className="muted">
          Mutating routes require <code>API_KEY</code> on the server plus the same value
          here as <code>X-API-Key</code>. If <code>REQUIRE_API_KEY_FOR_READS=true</code>,
          reads also require the key.
        </p>
        <label>
          API key
          <input
            type="password"
            value={keyInput}
            onChange={(e) => setKeyInput(e.target.value)}
            autoComplete="off"
          />
        </label>
        <div className="row" style={{ marginTop: "0.75rem" }}>
          <button type="button" className="primary" onClick={saveKey}>
            Save
          </button>
        </div>
        {note && <p className="ok">{note}</p>}
        {err && <p className="error">{err}</p>}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Local network</h3>
        <p className="muted">
          When enabled, the dashboard binds to <code>HOST</code> from the environment
          (default <code>0.0.0.0</code>) so other devices on your LAN can open the UI and
          API. When disabled, it listens on <code>127.0.0.1</code> only. The choice is
          saved next to your database as <code>server-prefs.json</code>.
        </p>
        {cfg && (
          <>
            <label className="row" style={{ gap: "0.6rem", alignItems: "center" }}>
              <input
                type="checkbox"
                checked={cfg.serveOnLan ?? true}
                onChange={(e) => void saveNetwork(e.target.checked)}
                style={{ width: "auto" }}
              />
              <span>Allow LAN access (serve on network)</span>
            </label>
            <p className="muted" style={{ marginTop: "0.75rem" }}>
              Active bind: <code>{cfg.listenHost}</code> · env <code>HOST</code>:{" "}
              <code>{cfg.envHost}</code>
            </p>
            {cfg.networkRestartPending && (
              <p className="warn" style={{ marginTop: "0.5rem" }}>
                Restart the dashboard server (or <code>docker compose restart</code>) so the
                new bind address takes effect.
              </p>
            )}
          </>
        )}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Server config</h3>
        {cfg && (
          <ul>
            <li>
              LM base URL: <code>{cfg.lmBaseUrl}</code>
            </li>
            <li>LM API token configured: {cfg.hasLmToken ? "yes" : "no"}</li>
            <li>Sample interval: {cfg.sampleIntervalMs} ms</li>
            <li>Retention: {cfg.retentionDays} days</li>
            <li>Mutations require API key: {cfg.mutationsRequireApiKey ? "yes" : "no"}</li>
            <li>Reads require API key: {cfg.requireApiKeyForReads ? "yes" : "no"}</li>
            <li>
              Server theme default: <code>{cfg.themeMode}</code> (used when no browser
              preference is stored)
            </li>
            <li>
              Proxy enabled: {cfg.proxyEnabled ? "yes" : "no"}
              {cfg.proxyPort != null ? ` (port ${cfg.proxyPort})` : ""}
            </li>
          </ul>
        )}
        <div className="row" style={{ marginTop: "0.75rem" }}>
          <button type="button" onClick={() => void serverAction("/api/lms/server/start")}>
            lms server start
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => void serverAction("/api/lms/server/stop")}
          >
            lms server stop
          </button>
        </div>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Observed completion (token metrics)</h3>
        <p className="muted">
          Calls LM Studio <code>/api/v0/chat/completions</code> and records usage in SQLite.
          Requires a loaded model id matching the server.
        </p>
        <label>
          Model id
          <input
            value={chatModel}
            onChange={(e) => setChatModel(e.target.value)}
            placeholder="e.g. llama-3.1-8b-instruct"
          />
        </label>
        <div className="row" style={{ marginTop: "0.75rem" }}>
          <button type="button" className="primary" onClick={() => void runChatTest()}>
            Send test chat
          </button>
        </div>
        {chatOut && <pre className="log" style={{ marginTop: "0.75rem" }}>{chatOut}</pre>}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Optional proxy (LAN token accounting)</h3>
        <p className="muted">
          When <code>PROXY_ENABLED=true</code> and <code>PROXY_PORT</code> is set, the
          dashboard forwards HTTP to LM Studio and records completion usage. Point API
          clients at:
        </p>
        <pre className="log">
          http://{hostHint}:{cfg?.proxyPort ?? "<PROXY_PORT>"}
        </pre>
        <p className="muted">
          macOS may prompt to allow incoming connections for Node on first LAN access.
          System Settings → Network → Firewall → Options.
        </p>
      </div>
    </div>
  );
}
