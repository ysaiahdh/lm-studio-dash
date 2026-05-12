import { useEffect, useState } from "react";
import { apiFetch, getApiKey, setApiKey } from "../lib/api";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { applyUiDensityToDocument, readUiPrefs, writeUiPrefs, type UiDensity } from "../lib/uiPrefs";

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
  resolvedLmsBinary: string;
  livePreviewMode: "metadata" | "redacted" | "full";
};

export default function Settings() {
  const [keyInput, setKeyInput] = useState(getApiKey());
  const [cfg, setCfg] = useState<Config | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [chatModel, setChatModel] = useState("");
  const [chatOut, setChatOut] = useState<string | null>(null);
  const [liveMode, setLiveMode] = useState<Config["livePreviewMode"]>("metadata");
  const prefsInit = readUiPrefs();
  const [uiDensity, setUiDensity] = useState<UiDensity>(prefsInit.density);
  const [activityDefHours, setActivityDefHours] = useState(prefsInit.activityDefaultHours);

  useEffect(() => {
    setKeyInput(getApiKey());
  }, []);

  const loadCfg = async () => {
    setErr(null);
    try {
      const c = await apiFetch<Config>("/api/config");
      setCfg(c);
      setLiveMode(c.livePreviewMode ?? "metadata");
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

  const saveLivePreview = async () => {
    setErr(null);
    setNote(null);
    try {
      await apiFetch("/api/settings/live-preview", {
        method: "POST",
        json: { livePreviewMode: liveMode },
      });
      setNote("Saved live preview mode.");
      await loadCfg();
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
    <div className="grid page-narrow">
      <section className="card">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>Browser API key</h2>
          <PanelHelp content={help.settingsApiKey} label="About API access" />
        </div>
        <p className="muted">
          Mutations require server <code>API_KEY</code> and matching <code>X-API-Key</code> here.
          Reads can be locked with <code>REQUIRE_API_KEY_FOR_READS</code>.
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
      </section>

      <section className="card" id="settings-interface">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>Interface</h2>
          <PanelHelp content={help.settingsInterface} label="About interface preferences" />
        </div>
        <p className="muted">
          Density and Activity defaults are stored in this browser (<code>localStorage</code> key{" "}
          <code>lm-dash-ui-v1</code>). Activity filter presets live in the same blob.
        </p>
        <label>
          UI density
          <select
            value={uiDensity}
            onChange={(e) => {
              const d = e.target.value as UiDensity;
              setUiDensity(d);
              writeUiPrefs({ density: d });
              applyUiDensityToDocument(d);
            }}
          >
            <option value="cozy">Cozy</option>
            <option value="compact">Compact</option>
          </select>
        </label>
        <label style={{ marginTop: "0.75rem" }}>
          Default Activity window (hours)
          <select
            value={activityDefHours}
            onChange={(e) => {
              const h = Number(e.target.value);
              if (![1, 6, 12, 24, 72, 168].includes(h)) return;
              setActivityDefHours(h);
              writeUiPrefs({ activityDefaultHours: h });
            }}
          >
            {[1, 6, 12, 24, 72, 168].map((h) => (
              <option key={h} value={h}>
                Last {h}h
              </option>
            ))}
          </select>
        </label>
        <p className="muted" style={{ marginTop: "0.65rem", fontSize: "0.82rem" }}>
          Reload the Activity page to pick up a new default window after changing it here.
        </p>
      </section>

      <section className="card">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>Network bind (LAN)</h2>
          <PanelHelp content={help.settingsNetwork} label="About LAN bind" />
        </div>
        {cfg && (
          <>
            <label className="row" style={{ gap: "0.6rem", alignItems: "center", marginTop: "0.5rem" }}>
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
                Restart the dashboard server so the new bind address takes effect.
              </p>
            )}
          </>
        )}
      </section>

      <section className="card">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>Live preview privacy</h2>
          <PanelHelp content={help.settingsLivePreview} label="About live preview" />
        </div>
        <p className="muted">
          Controls how much streamed completion text is retained for the Overview live strip when
          traffic flows through the dashboard proxy.
        </p>
        <label>
          Mode
          <select
            value={liveMode}
            onChange={(e) => setLiveMode(e.target.value as Config["livePreviewMode"])}
          >
            <option value="metadata">Metadata only (default)</option>
            <option value="redacted">Redacted snippets</option>
            <option value="full">Full stream (retained briefly)</option>
          </select>
        </label>
        <div className="row" style={{ marginTop: "0.65rem" }}>
          <button type="button" className="primary" onClick={() => void saveLivePreview()}>
            Save live preview mode
          </button>
        </div>
      </section>

      <section className="card">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>LM URL, proxy, and models root</h2>
          <PanelHelp content={help.settingsProxyDoc} label="LAN vs LM URL vs proxy" />
        </div>
        <ul className="muted" style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem" }}>
          <li>
            <strong>LM base URL</strong> (<code>LM_BASE_URL</code>) is where this server calls LM
            Studio REST (health checks, sampler, chat test).
          </li>
          <li>
            <strong>Dashboard bind</strong> is where the UI/API listen — separate from LM Studio’s
            own port.
          </li>
          <li>
            <strong>Optional proxy</strong> (<code>PROXY_ENABLED</code>) is an additional HTTP port
            that forwards to LM Studio and records completions for analytics.
          </li>
        </ul>
        {cfg && (
          <ul style={{ marginTop: "0.75rem" }}>
            <li>
              LM base URL: <code>{cfg.lmBaseUrl}</code>
            </li>
            <li>
              Resolved <code>lms</code> path: <code>{cfg.resolvedLmsBinary}</code>
            </li>
            <li>LM API token configured: {cfg.hasLmToken ? "yes" : "no"}</li>
            <li>Sample interval: {cfg.sampleIntervalMs} ms</li>
            <li>Retention: {cfg.retentionDays} days</li>
            <li>Mutations require API key: {cfg.mutationsRequireApiKey ? "yes" : "no"}</li>
            <li>Reads require API key: {cfg.requireApiKeyForReads ? "yes" : "no"}</li>
            <li>
              Server theme default: <code>{cfg.themeMode}</code> (top bar also stores browser theme)
            </li>
            <li>
              Proxy enabled: {cfg.proxyEnabled ? "yes" : "no"}
              {cfg.proxyPort != null ? ` (port ${cfg.proxyPort})` : ""}
            </li>
          </ul>
        )}
        <pre className="log" style={{ marginTop: "0.75rem" }}>
          http://{hostHint}:{cfg?.proxyPort ?? "<PROXY_PORT>"}
        </pre>
      </section>

      <section className="card">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>Model defaults</h2>
          <PanelHelp content={help.settingsModelDefaults} label="About model defaults" />
        </div>
        <p className="muted">
          Defaults are edited from the Models page (load form) and stored in <code>server-prefs.json</code>{" "}
          via <code>POST /api/settings/model-defaults</code>.
        </p>
      </section>

      <section className="card" id="settings-diagnostics">
        <div className="chart-title-row">
          <h2 style={{ margin: 0 }}>Diagnostics</h2>
          <PanelHelp content={help.modelsLoad} label="About chat test" />
        </div>
        <p className="muted">Calls LM Studio chat completions and records usage in SQLite.</p>
        <label>
          Model id
          <input
            value={chatModel}
            onChange={(e) => setChatModel(e.target.value)}
            placeholder="e.g. llama-3.1-8b-instruct"
          />
        </label>
        <div className="row" style={{ marginTop: "0.75rem", flexWrap: "wrap", gap: "0.5rem" }}>
          <button type="button" className="primary" onClick={() => void runChatTest()}>
            Send test chat
          </button>
          <button type="button" onClick={() => void serverAction("/api/lms/server/start")}>
            lms server start
          </button>
          <button type="button" className="danger" onClick={() => void serverAction("/api/lms/server/stop")}>
            lms server stop
          </button>
        </div>
        {chatOut && <pre className="log" style={{ marginTop: "0.75rem" }}>{chatOut}</pre>}
      </section>
    </div>
  );
}
