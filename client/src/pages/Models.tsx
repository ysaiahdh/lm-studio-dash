import { useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../lib/api";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";

const invHelp = help.modelsInventory;

type LoadForm = {
  modelKey: string;
  gpu: string;
  contextLength: string;
  parallel: string;
  ttl: string;
  identifier: string;
  estimateOnly: boolean;
};

type ServerConfig = {
  defaultLoadOptions: {
    gpu?: string;
    contextLength?: number;
    parallel?: number;
    ttl?: number;
    identifier?: string;
  } | null;
  recentModelKeys: string[];
  modelsRoot: string;
};

function collectPaths(v: unknown, out: Set<string>, depth = 0): void {
  if (depth > 12) return;
  if (typeof v === "string") {
    if (v.includes("/") || v.endsWith(".gguf") || v.includes("\\")) out.add(v);
    return;
  }
  if (Array.isArray(v)) {
    for (const x of v) collectPaths(x, out, depth + 1);
    return;
  }
  if (v && typeof v === "object") {
    for (const x of Object.values(v as Record<string, unknown>)) collectPaths(x, out, depth + 1);
  }
}

export default function Models() {
  const [ls, setLs] = useState<unknown>(null);
  const [ps, setPs] = useState<unknown>(null);
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [removePath, setRemovePath] = useState("");
  const [loadForm, setLoadForm] = useState<LoadForm>({
    modelKey: "",
    gpu: "",
    contextLength: "",
    parallel: "",
    ttl: "",
    identifier: "",
    estimateOnly: false,
  });
  const [unloadKey, setUnloadKey] = useState("");

  const refresh = useCallback(async () => {
    setErr(null);
    try {
      const [a, b, c] = await Promise.all([
        apiFetch<{ data: unknown }>("/api/lms/ls"),
        apiFetch<{ data: unknown }>("/api/lms/ps"),
        apiFetch<ServerConfig>("/api/config"),
      ]);
      setLs(a.data);
      setPs(b.data);
      setCfg(c);
      setLoadForm((f) => {
        const d = c.defaultLoadOptions;
        if (!d) return f;
        return {
          ...f,
          gpu: d.gpu ?? f.gpu,
          contextLength: d.contextLength != null ? String(d.contextLength) : f.contextLength,
          parallel: d.parallel != null ? String(d.parallel) : f.parallel,
          ttl: d.ttl != null ? String(d.ttl) : f.ttl,
          identifier: d.identifier ?? f.identifier,
        };
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const diskPaths = useMemo(() => {
    const s = new Set<string>();
    collectPaths(ls, s);
    return [...s].sort().slice(0, 48);
  }, [ls]);

  const pretty = useMemo(() => JSON.stringify({ ls, ps }, null, 2), [ls, ps]);

  const pushRecent = async (modelKey: string) => {
    const cur = cfg?.recentModelKeys ?? [];
    const next = [modelKey, ...cur.filter((k) => k !== modelKey)].slice(0, 32);
    await apiFetch("/api/settings/model-defaults", {
      method: "POST",
      json: { recentModelKeys: next },
    });
  };

  const saveLoadDefaults = async () => {
    setMsg(null);
    setErr(null);
    try {
      await apiFetch("/api/settings/model-defaults", {
        method: "POST",
        json: {
          defaultLoadOptions: {
            gpu: loadForm.gpu.trim() || undefined,
            contextLength: loadForm.contextLength.trim()
              ? Number(loadForm.contextLength)
              : undefined,
            parallel: loadForm.parallel.trim() ? Number(loadForm.parallel) : undefined,
            ttl: loadForm.ttl.trim() ? Number(loadForm.ttl) : undefined,
            identifier: loadForm.identifier.trim() || undefined,
          },
        },
      });
      setMsg("Saved default load options to server.");
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doLoad = async () => {
    setMsg(null);
    setErr(null);
    try {
      const mk = loadForm.modelKey.trim();
      const body: Record<string, unknown> = {
        modelKey: mk,
        estimateOnly: loadForm.estimateOnly,
      };
      if (loadForm.gpu.trim()) body.gpu = loadForm.gpu.trim();
      if (loadForm.contextLength.trim())
        body.contextLength = Number(loadForm.contextLength);
      if (loadForm.parallel.trim()) body.parallel = Number(loadForm.parallel);
      if (loadForm.ttl.trim()) body.ttl = Number(loadForm.ttl);
      if (loadForm.identifier.trim()) body.identifier = loadForm.identifier.trim();
      const res = await apiFetch<{ code: number | null; stderr?: string }>(
        "/api/lms/load",
        { method: "POST", json: body }
      );
      setMsg(`load exit code: ${res.code}`);
      if (mk && !loadForm.estimateOnly) await pushRecent(mk);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doUnload = async (all?: boolean) => {
    setMsg(null);
    setErr(null);
    try {
      const res = await apiFetch<{ code: number | null }>("/api/lms/unload", {
        method: "POST",
        json: all ? { all: true } : { modelKey: unloadKey.trim() },
      });
      setMsg(`unload exit code: ${res.code}`);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const estimate = async () => {
    setMsg(null);
    setErr(null);
    try {
      const q = new URLSearchParams({
        modelKey: loadForm.modelKey.trim(),
      });
      const res = await apiFetch<{ stdout?: string; stderr?: string }>(
        `/api/lms/load-estimate?${q.toString()}`
      );
      setMsg((res.stdout || "") + (res.stderr || ""));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doRemove = async () => {
    setMsg(null);
    setErr(null);
    try {
      await apiFetch("/api/models/remove-download", {
        method: "POST",
        json: { absolutePath: removePath.trim() },
      });
      setMsg("Removed path (if it existed).");
      setRemovePath("");
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="grid">
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
        <button type="button" className="primary" onClick={() => void refresh()}>
          Refresh
        </button>
        {err && <span className="error">{err}</span>}
        {msg && <span className="muted">{msg}</span>}
      </div>

      {!!cfg?.recentModelKeys?.length && (
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Recent model keys</h3>
            <PanelHelp content={invHelp} label="About inventory" />
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: "0.35rem", marginTop: "0.65rem" }}>
            {cfg.recentModelKeys.map((k) => (
              <button
                key={k}
                type="button"
                className="segment"
                onClick={() => setLoadForm((f) => ({ ...f, modelKey: k }))}
              >
                {k.length > 42 ? `${k.slice(0, 20)}…${k.slice(-14)}` : k}
              </button>
            ))}
          </div>
        </div>
      )}

      {diskPaths.length > 0 && (
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Detected paths (from ls JSON)</h3>
            <PanelHelp content={invHelp} label="About paths" />
          </div>
          <div
            className="model-card-grid"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
              gap: "0.5rem",
              marginTop: "0.65rem",
            }}
          >
            {diskPaths.map((p) => (
              <button
                key={p}
                type="button"
                className="card"
                style={{
                  textAlign: "left",
                  padding: "0.55rem 0.65rem",
                  cursor: "pointer",
                  borderRadius: "10px",
                }}
                onClick={() => setLoadForm((f) => ({ ...f, modelKey: p }))}
              >
                <div style={{ fontSize: "0.72rem", fontWeight: 650, color: "var(--muted)" }}>Use as key</div>
                <div style={{ fontSize: "0.8rem", wordBreak: "break-all" }} title={p}>
                  {p.length > 80 ? `${p.slice(0, 38)}…` : p}
                </div>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid cols-2">
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ marginTop: 0 }}>Load model</h3>
            <PanelHelp content={help.modelsLoad} label="About load" />
          </div>
          <div className="grid" style={{ gap: "0.5rem" }}>
            <label>
              Model key
              <input
                value={loadForm.modelKey}
                onChange={(e) =>
                  setLoadForm((f) => ({ ...f, modelKey: e.target.value }))
                }
                placeholder="publisher/model-id or absolute path"
              />
            </label>
            <label>
              GPU offload (off | max | 0–1)
              <input
                value={loadForm.gpu}
                onChange={(e) => setLoadForm((f) => ({ ...f, gpu: e.target.value }))}
                placeholder="max"
              />
            </label>
            <label>
              Context length
              <input
                value={loadForm.contextLength}
                onChange={(e) =>
                  setLoadForm((f) => ({ ...f, contextLength: e.target.value }))
                }
                placeholder="4096"
              />
            </label>
            <label>
              Parallel predictions
              <input
                value={loadForm.parallel}
                onChange={(e) =>
                  setLoadForm((f) => ({ ...f, parallel: e.target.value }))
                }
                placeholder="4"
              />
            </label>
            <label>
              TTL seconds
              <input
                value={loadForm.ttl}
                onChange={(e) => setLoadForm((f) => ({ ...f, ttl: e.target.value }))}
              />
            </label>
            <label>
              API identifier
              <input
                value={loadForm.identifier}
                onChange={(e) =>
                  setLoadForm((f) => ({ ...f, identifier: e.target.value }))
                }
              />
            </label>
            <label className="row" style={{ gap: "0.5rem" }}>
              <input
                type="checkbox"
                checked={loadForm.estimateOnly}
                onChange={(e) =>
                  setLoadForm((f) => ({ ...f, estimateOnly: e.target.checked }))
                }
                style={{ width: "auto" }}
              />
              Estimate only
            </label>
            <div className="row" style={{ flexWrap: "wrap", gap: "0.5rem" }}>
              <button type="button" className="primary" onClick={() => void doLoad()}>
                Load
              </button>
              <button type="button" onClick={() => void estimate()}>
                Estimate
              </button>
              <button type="button" onClick={() => void saveLoadDefaults()}>
                Save as defaults
              </button>
            </div>
          </div>
        </div>
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ marginTop: 0 }}>Unload</h3>
            <PanelHelp content={help.modelsLoad} label="About unload" />
          </div>
          <label>
            Model key (optional if unloading all)
            <input
              value={unloadKey}
              onChange={(e) => setUnloadKey(e.target.value)}
              placeholder="model key from ps"
            />
          </label>
          <div className="row" style={{ marginTop: "0.75rem", flexWrap: "wrap", gap: "0.5rem" }}>
            <button type="button" className="danger" onClick={() => void doUnload()}>
              Unload
            </button>
            <button type="button" className="danger" onClick={() => void doUnload(true)}>
              Unload all
            </button>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="chart-title-row">
          <h3 style={{ marginTop: 0 }}>Remove download (disk)</h3>
          <PanelHelp content={help.modelsRemove} label="About delete" />
        </div>
        <p className="muted" style={{ marginTop: 0, fontSize: "0.82rem" }}>
          Resolved models root: <code>{cfg?.modelsRoot ?? "…"}</code>
        </p>
        <label>
          Absolute path (must resolve under models root)
          <input
            value={removePath}
            onChange={(e) => setRemovePath(e.target.value)}
            placeholder="/Users/…/.lmstudio/models/…"
          />
        </label>
        <div className="row" style={{ marginTop: "0.65rem" }}>
          <button type="button" className="danger" onClick={() => void doRemove()} disabled={!removePath.trim()}>
            Delete path
          </button>
        </div>
      </div>

      <div className="card">
        <div className="chart-title-row">
          <h3 style={{ marginTop: 0 }}>Raw inventory</h3>
          <PanelHelp content={invHelp} label="About raw JSON" />
        </div>
        <button type="button" style={{ marginTop: "0.35rem" }} onClick={() => setShowRaw((v) => !v)}>
          {showRaw ? "Hide" : "Show"} JSON
        </button>
        {showRaw && <pre className="log" style={{ marginTop: "0.75rem" }}>{pretty}</pre>}
      </div>
    </div>
  );
}
