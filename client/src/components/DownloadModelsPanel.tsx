import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { streamDownloadSse } from "../lib/sse";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

type HfSearchRow = {
  id: string;
  pipeline_tag?: string;
  likes?: number;
  downloads?: number;
};

/** Hugging Face / `lms get` download UI. */
export function DownloadModelsPanel() {
  const reportError = useReportError();
  const rootRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [mlx, setMlx] = useState(false);
  const [gguf, setGguf] = useState(false);
  const [minFreeGb, setMinFreeGb] = useState("8");
  const [log, setLog] = useState("");
  const [busy, setBusy] = useState(false);
  const [hfMeta, setHfMeta] = useState<string>("");
  const [suggestions, setSuggestions] = useState<HfSearchRow[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);

  const lookupHf = async () => {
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
      reportError(e instanceof Error ? e.message : String(e), { title: "HF metadata" });
    }
  };

  const runSearch = useCallback(async (q: string) => {
    const t = q.trim();
    if (t.length < 2) {
      setSuggestions([]);
      return;
    }
    setSuggestLoading(true);
    try {
      const params = new URLSearchParams({ q: t, limit: "15" });
      const res = await apiFetch<{ models: HfSearchRow[] }>(`/api/hf/models/search?${params}`);
      setSuggestions(Array.isArray(res.models) ? res.models : []);
    } catch (e) {
      setSuggestions([]);
      reportError(e instanceof Error ? e.message : String(e), { title: "HF search" });
    } finally {
      setSuggestLoading(false);
    }
  }, [reportError]);

  useEffect(() => {
    const t = name.trim();
    if (t.length < 2) {
      setSuggestions([]);
      return;
    }
    const id = window.setTimeout(() => {
      void runSearch(t);
    }, 380);
    return () => window.clearTimeout(id);
  }, [name, runSearch]);

  useEffect(() => {
    const onDoc = (ev: MouseEvent) => {
      const el = rootRef.current;
      if (!el || !suggestOpen) return;
      if (ev.target instanceof Node && !el.contains(ev.target)) setSuggestOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [suggestOpen]);

  const startDownload = async () => {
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
      reportError(e instanceof Error ? e.message : String(e), { title: "Downloads" });
    } finally {
      setBusy(false);
    }
  };

  const pickSuggestion = (id: string) => {
    setName(id);
    setSuggestOpen(false);
    setSuggestions([]);
  };

  return (
    <div ref={rootRef} className="grid gap-4 lg:grid-cols-[1fr_1fr] lg:gap-6 lg:items-start">
      <Card className="overflow-visible border-border/80 shadow-sm">
        <CardHeader className="space-y-1 pb-3">
          <div className="flex items-start justify-between gap-2">
            <CardTitle className="text-base">Pull from Hugging Face</CardTitle>
            <PanelHelp content={help.downloadsStream} label="About downloads" />
          </div>
          <p className="text-sm text-muted-foreground">
            Search picks from the public HF catalog; <code className="text-xs">lms get</code> streams below.
          </p>
        </CardHeader>
        <CardContent className="space-y-4 pt-0">
          <div className="space-y-1.5">
            <label className="text-sm font-medium leading-none">Model id</label>
            <div className="relative">
              <input
                className="w-full"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setSuggestOpen(true);
                }}
                onFocus={() => setSuggestOpen(true)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setSuggestOpen(false);
                }}
                placeholder="Type to search (e.g. gemma, mlx-community/…)"
                autoComplete="off"
                aria-autocomplete="list"
                aria-expanded={suggestOpen && name.trim().length >= 2}
              />
              {suggestOpen && name.trim().length >= 2 && (
                <ul
                  className={cn(
                    "absolute left-0 right-0 top-full z-50 mt-1 max-h-60 overflow-auto rounded-lg border bg-popover text-popover-foreground shadow-md",
                    "py-1 text-sm"
                  )}
                  role="listbox"
                >
                  {suggestLoading && <li className="px-3 py-2 text-muted-foreground">Searching…</li>}
                  {!suggestLoading &&
                    suggestions.map((m) => (
                      <li key={m.id} role="option">
                        <button
                          type="button"
                          className="flex w-full flex-col items-start gap-0.5 px-3 py-2 text-left hover:bg-accent hover:text-accent-foreground"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => pickSuggestion(m.id)}
                        >
                          <span className="font-mono text-xs font-semibold text-foreground">{m.id}</span>
                          <span className="text-[0.7rem] text-muted-foreground">
                            {[m.pipeline_tag, m.likes != null ? `${m.likes} likes` : null]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        </button>
                      </li>
                    ))}
                  {!suggestLoading && suggestions.length === 0 && (
                    <li className="px-3 py-2 text-muted-foreground">No catalog matches</li>
                  )}
                </ul>
              )}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={mlx}
                onChange={(e) => setMlx(e.target.checked)}
                className="h-4 w-4 shrink-0"
              />
              MLX only
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={gguf}
                onChange={(e) => setGguf(e.target.checked)}
                className="h-4 w-4 shrink-0"
              />
              GGUF only
            </label>
          </div>

          <label className="block text-sm">
            Minimum free disk (GiB) pre-check
            <input value={minFreeGb} onChange={(e) => setMinFreeGb(e.target.value)} className="mt-1 w-full" />
          </label>

          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => void lookupHf()}>
              HF metadata
            </Button>
            <Button type="button" size="sm" disabled={busy || !name.trim()} onClick={() => void startDownload()}>
              {busy ? "Downloading…" : "Start download"}
            </Button>
          </div>

          {hfMeta && (
            <div>
              <p className="text-xs font-medium text-muted-foreground">Model JSON (snippet)</p>
              <pre className="log mt-1 max-h-40 overflow-auto rounded-md border bg-muted/30 p-2 text-[0.72rem]">
                {hfMeta}
              </pre>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-border/80 shadow-sm">
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Stream output</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <pre className="log max-h-[min(52vh,420px)] min-h-[200px] overflow-auto rounded-md border bg-muted/20 p-3 text-[0.72rem] leading-relaxed">
            {log || "—"}
          </pre>
        </CardContent>
      </Card>
    </div>
  );
}
