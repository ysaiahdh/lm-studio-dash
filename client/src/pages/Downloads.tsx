import { useState } from "react";
import { apiFetch } from "../lib/api";
import { streamDownloadSse } from "../lib/sse";

export default function Downloads() {
  const [name, setName] = useState("");
  const [mlx, setMlx] = useState(false);
  const [gguf, setGguf] = useState(false);
  const [minFreeGb, setMinFreeGb] = useState("8");
  const [log, setLog] = useState("");
  const [busy, setBusy] = useState(false);
  const [hfMeta, setHfMeta] = useState<string>("");
  const [err, setErr] = useState<string | null>(null);

  const lookupHf = async () => {
    setErr(null);
    setHfMeta("");
    try {
      const id = name.trim();
      if (!id) throw new Error("Enter a model id");
      const q = new URLSearchParams({ id });
      const data = await apiFetch<Record<string, unknown>>(`/api/hf/model?${q}`);
      const size =
        typeof data.safetensors === "object" && data.safetensors
          ? (data.safetensors as { total?: number }).total
          : undefined;
      setHfMeta(
        JSON.stringify(
          {
            id: data.id,
            pipeline_tag: data.pipeline_tag,
            safetensors_total: size,
            downloads: data.downloads,
          },
          null,
          2
        )
      );
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  const startDownload = async () => {
    setErr(null);
    setLog("");
    setBusy(true);
    try {
      const params = new URLSearchParams({ name: name.trim() });
      if (mlx) params.set("mlx", "true");
      if (gguf) params.set("gguf", "true");
      if (minFreeGb.trim()) params.set("minFreeGb", minFreeGb.trim());
      await streamDownloadSse(params.toString(), (ev, data) => {
        setLog((l) => `${l}[${ev}] ${JSON.stringify(data)}\n`);
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid">
      <div>
        <h1 className="page-title">Downloads</h1>
        <p className="page-sub">
          Uses <code>lms get --yes</code> with optional <code>--mlx</code> / <code>--gguf</code>.
          Set your dashboard <strong>API key</strong> under Settings so writes are allowed.
        </p>
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Download</h3>
        <div className="grid" style={{ gap: "0.5rem", maxWidth: 560 }}>
          <label>
            Model name or HF id
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. llama-3.1-8b or org/repo"
            />
          </label>
          <label className="row" style={{ gap: "0.5rem" }}>
            <input
              type="checkbox"
              checked={mlx}
              onChange={(e) => setMlx(e.target.checked)}
              style={{ width: "auto" }}
            />
            MLX only
          </label>
          <label className="row" style={{ gap: "0.5rem" }}>
            <input
              type="checkbox"
              checked={gguf}
              onChange={(e) => setGguf(e.target.checked)}
              style={{ width: "auto" }}
            />
            GGUF only
          </label>
          <label>
            Minimum free disk (GiB) pre-check
            <input value={minFreeGb} onChange={(e) => setMinFreeGb(e.target.value)} />
          </label>
          <div className="row">
            <button type="button" disabled={busy} onClick={() => void lookupHf()}>
              HF metadata
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || !name.trim()}
              onClick={() => void startDownload()}
            >
              {busy ? "Downloading…" : "Start download"}
            </button>
          </div>
        </div>
        {err && <p className="error">{err}</p>}
        {hfMeta && (
          <div style={{ marginTop: "1rem" }}>
            <div className="muted">Hugging Face API (best-effort size)</div>
            <pre className="log">{hfMeta}</pre>
          </div>
        )}
      </div>
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Output</h3>
        <pre className="log">{log || "—"}</pre>
      </div>
    </div>
  );
}
