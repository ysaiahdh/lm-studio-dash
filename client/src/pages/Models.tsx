import { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { apiFetch } from "../lib/api";
import { guessHfRepoIdFromPath } from "../lib/guessHfRepoId";
import { extractLoadedModelKeys } from "../lib/psKeys";
import { DownloadModelsPanel } from "../components/DownloadModelsPanel";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";

const invHelp = help.modelsInventory;

type Tab = "loaded" | "library" | "download" | "advanced";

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

function pathLooksLoaded(path: string, loadedKeys: string[]): boolean {
  const p = path.toLowerCase();
  return loadedKeys.some((k) => {
    const kk = k.toLowerCase();
    return kk === p || p.includes(kk) || kk.includes(p);
  });
}

function hfCardSummary(meta: unknown): {
  title: string;
  pipeline?: string;
  likes?: number;
  downloads?: string;
} | null {
  if (!meta || typeof meta !== "object") return null;
  const o = meta as Record<string, unknown>;
  if ("error" in o) return null;
  const id = typeof o.id === "string" ? o.id : "";
  if (!id) return null;
  const pipeline = typeof o.pipeline_tag === "string" ? o.pipeline_tag : undefined;
  const likes = typeof o.likes === "number" ? o.likes : undefined;
  const downloads =
    typeof o.downloads === "number" ? o.downloads.toLocaleString() : undefined;
  return { title: id, pipeline, likes, downloads };
}

export default function Models() {
  const [search, setSearch] = useSearchParams();
  const tabRaw = (search.get("tab") ?? "loaded").toLowerCase();
  const tab: Tab =
    tabRaw === "library" || tabRaw === "download" || tabRaw === "advanced" ? (tabRaw as Tab) : "loaded";

  const setTab = (t: Tab) => {
    setSearch((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", t);
      return next;
    });
  };

  const [ls, setLs] = useState<unknown>(null);
  const [ps, setPs] = useState<unknown>(null);
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [removePath, setRemovePath] = useState("");
  const [libQuery, setLibQuery] = useState("");
  const [hfById, setHfById] = useState<Record<string, unknown>>({});
  const [hfErr, setHfErr] = useState<string | null>(null);
  const [loadForm, setLoadForm] = useState<LoadForm>({
    modelKey: "",
    gpu: "",
    contextLength: "",
    parallel: "",
    ttl: "",
    identifier: "",
    estimateOnly: false,
  });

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

  const loadedKeys = useMemo(() => extractLoadedModelKeys(ps), [ps]);

  const diskPaths = useMemo(() => {
    const s = new Set<string>();
    collectPaths(ls, s);
    return [...s].sort().slice(0, 128);
  }, [ls]);

  const filteredLibrary = useMemo(() => {
    const q = libQuery.trim().toLowerCase();
    if (!q) return diskPaths;
    return diskPaths.filter((p) => p.toLowerCase().includes(q));
  }, [diskPaths, libQuery]);

  useEffect(() => {
    if (tab !== "library") return;
    const ac = new AbortController();
    const ids = [
      ...new Set(
        filteredLibrary
          .map((p) => guessHfRepoIdFromPath(p))
          .filter((x): x is string => Boolean(x))
      ),
    ].slice(0, 24);
    if (ids.length === 0) {
      setHfById({});
      setHfErr(null);
    } else {
      setHfErr(null);
      void (async () => {
        try {
          const res = await apiFetch<{ results: Record<string, unknown> }>("/api/hf/models/resolve", {
            method: "POST",
            json: { ids },
            signal: ac.signal,
          });
          if (!ac.signal.aborted) setHfById(res.results);
        } catch (e) {
          if (ac.signal.aborted) return;
          setHfById({});
          setHfErr(e instanceof Error ? e.message : String(e));
        }
      })();
    }
    return () => ac.abort();
  }, [tab, filteredLibrary]);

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

  const doLoad = async (modelKey?: string) => {
    setMsg(null);
    setErr(null);
    const mk = (modelKey ?? loadForm.modelKey).trim();
    try {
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

  const doUnloadOne = async (modelKey: string) => {
    setMsg(null);
    setErr(null);
    try {
      const res = await apiFetch<{ code: number | null }>("/api/lms/unload", {
        method: "POST",
        json: { modelKey },
      });
      setMsg(`unload exit code: ${res.code}`);
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const doUnloadAll = async () => {
    if (!window.confirm("Unload all models from LM Studio?")) return;
    setMsg(null);
    setErr(null);
    try {
      const res = await apiFetch<{ code: number | null }>("/api/lms/unload", {
        method: "POST",
        json: { all: true },
      });
      setMsg(`unload all exit code: ${res.code}`);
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

  const doRemove = async (absolutePath?: string) => {
    const target = (absolutePath ?? removePath).trim();
    if (!target) return;
    if (!window.confirm(`Permanently delete from disk?\n${target}`)) return;
    setMsg(null);
    setErr(null);
    try {
      await apiFetch("/api/models/remove-download", {
        method: "POST",
        json: { absolutePath: target },
      });
      setMsg("Removed path (if it existed).");
      setRemovePath("");
      await refresh();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="grid models-hub">
      <div className="models-hub-toolbar row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: "0.5rem" }}>
        <div className="models-hub-tabs segmented" role="tablist" aria-label="Models sections">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "loaded"}
            className={"segment" + (tab === "loaded" ? " segment-active" : "")}
            onClick={() => setTab("loaded")}
          >
            Loaded ({loadedKeys.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "library"}
            className={"segment" + (tab === "library" ? " segment-active" : "")}
            onClick={() => setTab("library")}
          >
            Library ({diskPaths.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "download"}
            className={"segment" + (tab === "download" ? " segment-active" : "")}
            onClick={() => setTab("download")}
          >
            Download
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "advanced"}
            className={"segment" + (tab === "advanced" ? " segment-active" : "")}
            onClick={() => setTab("advanced")}
          >
            Advanced
          </button>
        </div>
        <button type="button" className="primary" onClick={() => void refresh()}>
          Refresh
        </button>
      </div>
      {err && <p className="error">{err}</p>}
      {msg && <p className="muted">{msg}</p>}

      {tab === "loaded" && (
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>Loaded in LM Studio</h3>
            <PanelHelp content={invHelp} label="About loaded models" />
          </div>
          {loadedKeys.length === 0 ? (
            <p className="muted" style={{ marginTop: "0.65rem" }}>
              Nothing reported from <code>lms ps</code>. Load a model from the Library or Advanced tab.
            </p>
          ) : (
            <>
              <div className="row" style={{ marginTop: "0.5rem", justifyContent: "flex-end" }}>
                <button type="button" className="danger" onClick={() => void doUnloadAll()}>
                  Unload all
                </button>
              </div>
              <ul className="models-hub-list">
                {loadedKeys.map((k) => (
                  <li key={k} className="models-hub-row">
                    <code className="models-hub-key" title={k}>
                      {k}
                    </code>
                    <button type="button" className="danger" onClick={() => void doUnloadOne(k)}>
                      Unload
                    </button>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}

      {tab === "library" && (
        <div className="card">
          <div className="chart-title-row">
            <h3 style={{ margin: 0 }}>On disk (from ls JSON)</h3>
            <PanelHelp content={invHelp} label="About library" />
          </div>
          <label style={{ marginTop: "0.5rem", display: "block" }}>
            Filter paths
            <input value={libQuery} onChange={(e) => setLibQuery(e.target.value)} placeholder="Substring match" />
          </label>
          {hfErr && (
            <p className="muted" style={{ marginTop: "0.5rem", fontSize: "0.82rem" }}>
              Hugging Face metadata: {hfErr}
            </p>
          )}
          {filteredLibrary.length === 0 ? (
            <p className="muted" style={{ marginTop: "0.65rem" }}>
              No paths match.
            </p>
          ) : (
            <ul className="models-hub-list" style={{ marginTop: "0.65rem" }}>
              {filteredLibrary.map((p) => {
                const loaded = pathLooksLoaded(p, loadedKeys);
                const repo = guessHfRepoIdFromPath(p);
                const hf = repo ? hfById[repo] : undefined;
                const hfSum = hfCardSummary(hf);
                return (
                  <li key={p} className="models-hub-row">
                    <div className="models-hub-row-stack">
                      <div>
                        {loaded && <span className="models-hub-badge">Loaded</span>}
                        <code className="models-hub-key" title={p}>
                          {p.length > 96 ? `${p.slice(0, 46)}…${p.slice(-36)}` : p}
                        </code>
                      </div>
                      {repo && (
                        <div className="muted" style={{ fontSize: "0.72rem" }}>
                          HF guess: <code>{repo}</code>
                        </div>
                      )}
                      {hfSum && (
                        <div className="models-hf-card">
                          <div className="models-hf-card-title">{hfSum.title}</div>
                          <div className="models-hf-card-meta">
                            {hfSum.pipeline && <span>{hfSum.pipeline}</span>}
                            {hfSum.likes != null && <span>{hfSum.likes.toLocaleString()} likes</span>}
                            {hfSum.downloads && <span>{hfSum.downloads} dl</span>}
                          </div>
          <a
                            className="models-hf-card-link"
                            href={`https://huggingface.co/${hfSum.title}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            Open on Hugging Face
                          </a>
                        </div>
                      )}
                    </div>
                    <div className="row" style={{ gap: "0.35rem", flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          setLoadForm((f) => ({ ...f, modelKey: p }));
                          setTab("advanced");
                        }}
                      >
                        Use in load form
                      </button>
                      <button
                        type="button"
                        className="danger"
                        disabled={loaded}
                        title={loaded ? "Unload before deleting from disk" : undefined}
                        onClick={() => void doRemove(p)}
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {tab === "download" && <DownloadModelsPanel />}

      {tab === "advanced" && (
        <>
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
        </>
      )}
    </div>
  );
}
