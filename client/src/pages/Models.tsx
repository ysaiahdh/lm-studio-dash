import { useEffect, useMemo, useState } from "react";
import { apiFetch } from "../lib/api";

type LoadForm = {
  modelKey: string;
  gpu: string;
  contextLength: string;
  parallel: string;
  ttl: string;
  identifier: string;
  estimateOnly: boolean;
};

export default function Models() {
  const [ls, setLs] = useState<unknown>(null);
  const [ps, setPs] = useState<unknown>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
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

  const refresh = async () => {
    setErr(null);
    try {
      const a = await apiFetch<{ data: unknown }>("/api/lms/ls");
      const b = await apiFetch<{ data: unknown }>("/api/lms/ps");
      setLs(a.data);
      setPs(b.data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    void refresh();
  }, []);

  const pretty = useMemo(() => JSON.stringify({ ls, ps }, null, 2), [ls, ps]);

  const doLoad = async () => {
    setMsg(null);
    setErr(null);
    try {
      const body: Record<string, unknown> = {
        modelKey: loadForm.modelKey.trim(),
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

  return (
    <div className="grid">
      <div>
        <h1 className="page-title">Models</h1>
        <p className="page-sub">
          Inventory, load, and unload via <code>lms</code>. Mutations require your dashboard API
          key under Settings.
        </p>
      </div>
      <div className="row">
        <button type="button" className="primary" onClick={() => void refresh()}>
          Refresh
        </button>
        {err && <span className="error">{err}</span>}
        {msg && <span className="muted">{msg}</span>}
      </div>
      <div className="grid cols-2">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Load model</h3>
          <div className="grid" style={{ gap: "0.5rem" }}>
            <label>
              Model key
              <input
                value={loadForm.modelKey}
                onChange={(e) =>
                  setLoadForm((f) => ({ ...f, modelKey: e.target.value }))
                }
                placeholder="publisher/model-id"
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
            <div className="row">
              <button type="button" className="primary" onClick={() => void doLoad()}>
                Load
              </button>
              <button type="button" onClick={() => void estimate()}>
                Estimate
              </button>
            </div>
          </div>
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Unload</h3>
          <label>
            Model key (optional if unloading all)
            <input
              value={unloadKey}
              onChange={(e) => setUnloadKey(e.target.value)}
              placeholder="model key from ps"
            />
          </label>
          <div className="row" style={{ marginTop: "0.75rem" }}>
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
        <h3 style={{ marginTop: 0 }}>Inventory snapshot</h3>
        <pre className="log">{pretty}</pre>
      </div>
    </div>
  );
}
