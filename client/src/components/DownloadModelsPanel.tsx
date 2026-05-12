import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch } from "../lib/api";
import { streamDownloadSse } from "../lib/sse";
import { guessHfRepoIdFromModelKey } from "../lib/guessHfRepoId";
import { PanelHelp } from "./PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError } from "../context/ErrorToastContext";
import { toErrMessage, isAbortError } from "../lib/errors";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

type HfSearchRow = {
  id: string;
  pipeline_tag?: string;
  likes?: number;
  downloads?: number;
};

/** First search token as a Hub `org/model` id (paths and blocked orgs match Models rules). */
export function parseHfModelIdQuery(raw: string): string | null {
  const head = (raw.trim().split(/[\s,]+/)[0] ?? "").trim();
  if (!head) return null;
  return guessHfRepoIdFromModelKey(head);
}

type HfCardVm = {
  id: string;
  href: string;
  pipeline?: string;
  library?: string;
  likes?: number;
  downloads?: number;
  gated?: boolean;
  safetensorsLine?: string;
  tagSample: string[];
  siblingCount?: number;
  license?: string;
  languages?: string[];
};

function vmFromHfApi(data: Record<string, unknown>): HfCardVm | null {
  const id = typeof data.id === "string" ? data.id : "";
  if (!id) return null;
  const likes = typeof data.likes === "number" ? data.likes : undefined;
  const downloads = typeof data.downloads === "number" ? data.downloads : undefined;
  const pipeline = typeof data.pipeline_tag === "string" ? data.pipeline_tag : undefined;
  const library = typeof data.library_name === "string" ? data.library_name : undefined;
  const gated = data.gated === true;
  const tags = Array.isArray(data.tags)
    ? data.tags.filter((x): x is string => typeof x === "string")
    : [];
  const siblingCount = Array.isArray(data.siblings) ? data.siblings.length : undefined;

  let safetensorsLine: string | undefined;
  const st = data.safetensors;
  if (st && typeof st === "object") {
    const o = st as { parameters?: Record<string, unknown>; total?: number };
    const parts: string[] = [];
    if (o.parameters && typeof o.parameters === "object") {
      for (const [k, v] of Object.entries(o.parameters).slice(0, 4)) {
        parts.push(`${k}: ${typeof v === "number" ? v.toLocaleString() : String(v)}`);
      }
    }
    if (typeof o.total === "number" && Number.isFinite(o.total)) {
      parts.push(`total ~${(o.total / 1e9).toFixed(2)}B params`);
    }
    if (parts.length) safetensorsLine = parts.join(" · ");
  }

  let license: string | undefined;
  let languages: string[] | undefined;
  const cd = data.cardData;
  if (cd && typeof cd === "object") {
    const c = cd as Record<string, unknown>;
    if (typeof c.license === "string") license = c.license;
    if (Array.isArray(c.language)) {
      languages = c.language.filter((x): x is string => typeof x === "string");
    }
  }

  return {
    id,
    href: `https://huggingface.co/${encodeURI(id)}`,
    pipeline,
    library,
    likes,
    downloads,
    gated,
    safetensorsLine,
    tagSample: tags.slice(0, 14),
    siblingCount,
    license,
    languages,
  };
}

function HfModelSideCard({
  vm,
  loading,
  error,
  modelIdHint,
  className,
}: {
  vm: HfCardVm | null;
  loading: boolean;
  error: string | null;
  modelIdHint: string | null;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-border/45 bg-muted/[0.04] shadow-none",
        className,
      )}
    >
      <div className="shrink-0 space-y-1 border-b border-border/35 px-4 pb-3 pt-4">
        <h3 className="text-base font-semibold tracking-tight">Model card</h3>
        <p className="text-sm text-muted-foreground">
          From the public{" "}
          <a className="text-primary underline-offset-2 hover:underline" href="https://huggingface.co/docs/api">
            Hugging Face Hub API
          </a>{" "}
          (<code className="text-xs">/api/models/…</code>), updated as you type a valid <code className="text-xs">org/model</code> id.
        </p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col space-y-3 px-4 pb-4 pt-3">
        {!modelIdHint && !loading && (
          <p className="text-sm text-muted-foreground">
            Type or pick a catalog id like <code className="text-xs">microsoft/phi-2</code> to load the card.
          </p>
        )}
        {loading && (
          <p className="text-sm text-muted-foreground" aria-live="polite">
            Loading Hub metadata…
          </p>
        )}
        {error && !loading && (
          <p className="text-sm text-amber-800 dark:text-amber-300" role="alert">
            {error}
          </p>
        )}
        {vm && !loading && (
          <div className="models-hf-card max-w-none">
            <div className="models-hf-card-title">{vm.id}</div>
            <div className="models-hf-card-meta">
              {vm.pipeline && <span>{vm.pipeline}</span>}
              {vm.library && <span>{vm.library}</span>}
              {vm.likes != null && <span>{vm.likes.toLocaleString()} likes</span>}
              {vm.downloads != null && <span>{vm.downloads.toLocaleString()} downloads</span>}
              {vm.siblingCount != null && <span>{vm.siblingCount} files</span>}
              {vm.gated && <span className="text-amber-700 dark:text-amber-400">Gated</span>}
            </div>
            {vm.safetensorsLine && (
              <p className="mt-2 text-[0.7rem] leading-snug text-muted-foreground">{vm.safetensorsLine}</p>
            )}
            {(vm.license || (vm.languages && vm.languages.length > 0)) && (
              <p className="mt-1.5 text-[0.7rem] leading-snug text-muted-foreground">
                {vm.license && (
                  <>
                    License: <span className="text-foreground">{vm.license}</span>
                  </>
                )}
                {vm.license && vm.languages && vm.languages.length > 0 ? " · " : null}
                {vm.languages && vm.languages.length > 0 && (
                  <>
                    Languages: <span className="text-foreground">{vm.languages.slice(0, 6).join(", ")}</span>
                  </>
                )}
              </p>
            )}
            {vm.tagSample.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1">
                {vm.tagSample.map((tag) => (
                  <Badge key={tag} variant="outline" className="font-normal text-[0.65rem]">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
            <a className="models-hf-card-link" href={vm.href} target="_blank" rel="noreferrer">
              Open on Hugging Face
            </a>
          </div>
        )}
        <div className="min-h-0 flex-1" aria-hidden />
      </div>
    </div>
  );
}

/** Hugging Face / `lms get` download UI. */
export function DownloadModelsPanel() {
  const reportError = useReportError();
  const downloadAcRef = useRef<AbortController | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [name, setName] = useState("");
  const [mlx, setMlx] = useState(false);
  const [gguf, setGguf] = useState(false);
  const [minFreeGb, setMinFreeGb] = useState("8");
  const [log, setLog] = useState("");
  const [busy, setBusy] = useState(false);
  const [hfPayload, setHfPayload] = useState<Record<string, unknown> | null>(null);
  const [hfLoading, setHfLoading] = useState(false);
  const [hfErr, setHfErr] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<HfSearchRow[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);

  const hfVm = hfPayload ? vmFromHfApi(hfPayload) : null;
  const normId = parseHfModelIdQuery(name);

  const fetchHfCard = useCallback(
    async (id: string, opts?: { signal?: AbortSignal; toastOnError?: boolean }) => {
      setHfLoading(true);
      setHfErr(null);
      try {
        const q = new URLSearchParams({ id });
        const data = await apiFetch<Record<string, unknown>>(`/api/hf/model?${q}`, { signal: opts?.signal });
        if (typeof data.error === "string") throw new Error(data.error);
        setHfPayload(data);
      } catch (e) {
        if (opts?.signal?.aborted) return;
        setHfPayload(null);
        const msg = toErrMessage(e);
        setHfErr(msg);
        if (opts?.toastOnError) reportError(msg, { title: "HF metadata" });
      } finally {
        if (!opts?.signal?.aborted) setHfLoading(false);
      }
    },
    [reportError]
  );

  useEffect(() => {
    const norm = parseHfModelIdQuery(name);
    if (!norm) {
      setHfPayload(null);
      setHfErr(null);
      setHfLoading(false);
      return;
    }
    const ac = new AbortController();
    const tid = window.setTimeout(() => {
      void fetchHfCard(norm, { signal: ac.signal });
    }, 480);
    return () => {
      ac.abort();
      window.clearTimeout(tid);
    };
  }, [name, fetchHfCard]);

  const lookupHf = async () => {
    const id = parseHfModelIdQuery(name);
    if (!id) {
      reportError("Enter a Hub model id as org/model (e.g. microsoft/phi-2).", { title: "HF metadata" });
      return;
    }
    await fetchHfCard(id, { toastOnError: true });
  };

  const runSearch = useCallback(
    async (q: string) => {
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
        reportError(toErrMessage(e), { title: "HF search" });
      } finally {
        setSuggestLoading(false);
      }
    },
    [reportError]
  );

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

  useEffect(() => {
    return () => downloadAcRef.current?.abort();
  }, []);

  const startDownload = async () => {
    setLog("");
    setBusy(true);
    downloadAcRef.current?.abort();
    const ac = new AbortController();
    downloadAcRef.current = ac;
    try {
      const params = new URLSearchParams({ name: name.trim() });
      if (mlx) params.set("mlx", "true");
      if (gguf) params.set("gguf", "true");
      if (minFreeGb.trim()) params.set("minFreeGb", minFreeGb.trim());
      await streamDownloadSse(
        params.toString(),
        (ev, data) => {
          setLog((l) => `${l}[${ev}] ${JSON.stringify(data)}\n`);
        },
        { signal: ac.signal },
      );
    } catch (e) {
      if (isAbortError(e)) return;
      reportError(toErrMessage(e), { title: "Downloads" });
    } finally {
      if (downloadAcRef.current === ac) {
        downloadAcRef.current = null;
        setBusy(false);
      }
    }
  };

  const pickSuggestion = (id: string) => {
    setName(id);
    setSuggestOpen(false);
    setSuggestions([]);
  };

  return (
    <div
      ref={rootRef}
      className={cn("grid grid-cols-1 gap-4 items-stretch", "lg:grid-cols-2 lg:gap-6")}
    >
      <div className="flex h-full min-h-0 flex-col overflow-visible rounded-xl border border-border/45 bg-muted/[0.04] shadow-none">
        <div className="shrink-0 space-y-1 border-b border-border/35 px-4 pb-3 pt-4">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-base font-semibold tracking-tight">Pull from Hugging Face</h3>
            <PanelHelp content={help.downloadsStream} label="About downloads" />
          </div>
          <p className="text-sm text-muted-foreground">
            Search picks from the public HF catalog; <code className="text-xs">lms get</code> streams below. The{" "}
            <strong>model card</strong> uses the same Hub metadata as the Models library.
          </p>
        </div>
        <div className="flex min-h-0 flex-1 flex-col space-y-4 px-4 pb-4 pt-3">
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
          <div className="min-h-0 flex-1" aria-hidden />
        </div>
      </div>

      <HfModelSideCard vm={hfVm} loading={hfLoading} error={hfErr} modelIdHint={normId} />

      <div className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-border/45 bg-muted/[0.04] shadow-none lg:col-span-2">
        <div className="shrink-0 border-b border-border/35 px-4 pb-3 pt-4">
          <h3 className="text-base font-semibold tracking-tight">Stream output</h3>
        </div>
        <div className="min-h-0 flex-1 px-4 pb-4 pt-3">
          <pre className="log max-h-[min(52vh,420px)] min-h-[min(12rem,28vh)] w-full overflow-auto rounded-md border border-border/40 bg-muted/15 p-3 text-[0.72rem] leading-relaxed">
            {log || "—"}
          </pre>
        </div>
      </div>
    </div>
  );
}
