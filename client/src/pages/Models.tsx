import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { apiFetch } from "../lib/api";
import { dedupeQuantVariantPaths, resolveBareModelKeyToQuantDiskPath } from "../lib/dedupeModelPaths";
import { clampContextTokens } from "../lib/contextClamp";
import { dedupeLoadedModelKeys, resolveModelKeyFromLsCatalog } from "../lib/resolveLmsModelKey";
import { guessHfRepoIdFromPath, guessHfRepoIdFromModelKey } from "../lib/guessHfRepoId";
import { parseLoadEstimateText } from "../lib/parseLoadEstimate";
import { extractLoadedModelKeys } from "../lib/psKeys";
import { copyToClipboard } from "../lib/clipboard";
import { getLoadedModelContextFromPs } from "../lib/psLoadedDetails";
import { DownloadModelsPanel } from "../components/DownloadModelsPanel";
import { PanelHelp } from "../components/PanelHelp";
import { help } from "../lib/helpCopy";
import { useReportError, useReportSuccess } from "../context/ErrorToastContext";
import { toErrMessage } from "../lib/errors";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

const invHelp = help.modelsInventory;
const PULL_HASH = "models-pull-dock";

type Tab = "loaded" | "library" | "advanced" | "pull";

type LoadForm = {
  modelKey: string;
  gpu: string;
  contextLength: string;
  contextMin: string;
  contextMax: string;
  parallel: string;
  ttl: string;
  identifier: string;
  estimateOnly: boolean;
};

type ServerConfig = {
  defaultLoadOptions: {
    gpu?: string;
    contextLength?: number;
    contextLengthMin?: number;
    contextLengthMax?: number;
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

function parseTab(raw: string | null): Tab {
  const t = (raw ?? "loaded").toLowerCase();
  if (t === "library" || t === "advanced" || t === "pull") return t;
  return "loaded";
}

function mergeEstimateIntoForm(
  prev: LoadForm,
  parsed: ReturnType<typeof parseLoadEstimateText>,
  hfClamp?: { min: number; max: number } | null
): LoadForm {
  const next = { ...prev };
  if (parsed.gpu?.trim()) next.gpu = parsed.gpu.trim();
  if (parsed.ttl?.trim()) next.ttl = parsed.ttl.trim();
  if (parsed.identifier?.trim()) next.identifier = parsed.identifier.trim();
  if (parsed.contextLength?.trim()) {
    let pn = Number(parsed.contextLength.replace(/,/g, ""));
    if (hfClamp && hfClamp.max > 0 && Number.isFinite(pn)) {
      const lo = hfClamp.min > 0 ? hfClamp.min : 1;
      pn = Math.min(hfClamp.max, Math.max(lo, Math.round(pn)));
    }
    const curTrim = prev.contextLength.trim();
    const cn = curTrim ? Number(curTrim.replace(/,/g, "")) : NaN;
    if (Number.isFinite(pn) && (!curTrim || !Number.isFinite(cn) || pn >= cn)) {
      next.contextLength = String(pn);
    }
  }
  if (!next.gpu.trim() && parsed.contextLength) {
    next.gpu = "max";
  }
  return next;
}

export default function Models() {
  const reportError = useReportError();
  const reportSuccess = useReportSuccess();
  const location = useLocation();
  const [search, setSearch] = useSearchParams();
  const tabRaw = (search.get("tab") ?? "loaded").toLowerCase();
  const tab = parseTab(search.get("tab"));

  const setTab = (t: Tab) => {
    setSearch((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", t);
      return next;
    });
  };

  useEffect(() => {
    const legacyDownloadTab = tabRaw === "download";
    const hashPull = location.hash === `#${PULL_HASH}`;
    if (!legacyDownloadTab && !hashPull) return;

    setSearch(
      (prev) => {
        const next = new URLSearchParams(prev);
        next.set("tab", "pull");
        return next;
      },
      { replace: true }
    );
    if (location.hash) {
      window.history.replaceState(null, "", `${location.pathname}${location.search}`);
    }
  }, [location.hash, setSearch, tabRaw]);

  const [ls, setLs] = useState<unknown>(null);
  const [ps, setPs] = useState<unknown>(null);
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [showRaw, setShowRaw] = useState(false);
  const [libQuery, setLibQuery] = useState("");
  const [hfById, setHfById] = useState<Record<string, unknown>>({});
  const [hfErr, setHfErr] = useState<string | null>(null);
  const [loadForm, setLoadForm] = useState<LoadForm>({
    modelKey: "",
    gpu: "",
    contextLength: "",
    contextMin: "",
    contextMax: "",
    parallel: "1",
    ttl: "",
    identifier: "",
    estimateOnly: false,
  });

  const refresh = useCallback(async () => {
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
          contextMin: d.contextLengthMin != null ? String(d.contextLengthMin) : f.contextMin,
          contextMax: d.contextLengthMax != null ? String(d.contextLengthMax) : f.contextMax,
          parallel: d.parallel != null ? String(d.parallel) : f.parallel.trim() || "1",
          ttl: d.ttl != null ? String(d.ttl) : f.ttl,
          identifier: d.identifier ?? f.identifier,
        };
      });
    } catch (e) {
      reportError(toErrMessage(e), { title: "Models" });
    }
  }, [reportError]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const loadedKeys = useMemo(
    () => dedupeLoadedModelKeys(extractLoadedModelKeys(ps), ls),
    [ps, ls]
  );

  const loadedContextByKey = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const k of loadedKeys) {
      m.set(k, getLoadedModelContextFromPs(ps, k));
    }
    return m;
  }, [ps, loadedKeys]);

  const copyLoadedModelId = useCallback(
    async (k: string) => {
      const ok = await copyToClipboard(k);
      if (ok) {
        const preview = k.length > 56 ? `${k.slice(0, 56)}…` : k;
        reportSuccess(`Copied model id: ${preview}`, { title: "Clipboard" });
      } else {
        reportError("Could not copy to clipboard.", { title: "Clipboard" });
      }
    },
    [reportError, reportSuccess]
  );

  const copyLoadedContext = useCallback(
    async (k: string) => {
      const n = loadedContextByKey.get(k);
      if (n == null) return;
      const ok = await copyToClipboard(String(n));
      if (ok) {
        reportSuccess(`Copied context length ${n.toLocaleString()}.`, { title: "Clipboard" });
      } else {
        reportError("Could not copy to clipboard.", { title: "Clipboard" });
      }
    },
    [loadedContextByKey, reportError, reportSuccess]
  );

  const copyLoadedModelIdAndContext = useCallback(
    async (k: string) => {
      const n = loadedContextByKey.get(k);
      if (n == null) return;
      const text = `${k}\n${n}`;
      const ok = await copyToClipboard(text);
      if (ok) {
        reportSuccess(
          `Copied model id and context (${n.toLocaleString()} tokens). Two lines for tools like Codex.`,
          { title: "Clipboard" }
        );
      } else {
        reportError("Could not copy to clipboard.", { title: "Clipboard" });
      }
    },
    [loadedContextByKey, reportError, reportSuccess]
  );

  const diskPaths = useMemo(() => {
    const s = new Set<string>();
    collectPaths(ls, s);
    return [...s].sort().slice(0, 128);
  }, [ls]);

  const diskPathsDeduped = useMemo(() => dedupeQuantVariantPaths(diskPaths), [diskPaths]);

  const effectiveModelKeyForLms = useCallback(
    (raw: string) => {
      const t = raw.trim();
      if (!t) return t;
      const fromCatalog = resolveModelKeyFromLsCatalog(t, ls);
      if (fromCatalog) return fromCatalog;
      return resolveBareModelKeyToQuantDiskPath(t, diskPaths) ?? t;
    },
    [ls, diskPaths]
  );

  const resolvedLoadRepo = useMemo(() => {
    const mk = loadForm.modelKey.trim();
    if (mk.length < 2) return null;
    return guessHfRepoIdFromModelKey(effectiveModelKeyForLms(mk));
  }, [loadForm.modelKey, effectiveModelKeyForLms]);

  const [loadCtxBounds, setLoadCtxBounds] = useState<{ min: number; max: number } | null>(null);
  const [loadCtxBoundsErr, setLoadCtxBoundsErr] = useState<string | null>(null);
  const latestResolvedLoadRepoRef = useRef<string | null>(null);
  const hfCtxBoundsRef = useRef<{ min: number; max: number } | null>(null);
  const hfFetchRepoSeq = useRef<string>("");
  const hfAppliedBoundsForRepo = useRef<string | null>(null);

  latestResolvedLoadRepoRef.current = resolvedLoadRepo;

  useEffect(() => {
    hfCtxBoundsRef.current = loadCtxBounds;
  }, [loadCtxBounds]);

  useEffect(() => {
    if (tab !== "advanced") return;
    const repo = resolvedLoadRepo;
    if (!repo) {
      setLoadCtxBounds(null);
      setLoadCtxBoundsErr(null);
      hfFetchRepoSeq.current = "";
      hfAppliedBoundsForRepo.current = null;
      return;
    }

    if (hfFetchRepoSeq.current !== repo) {
      hfFetchRepoSeq.current = repo;
      hfAppliedBoundsForRepo.current = null;
    }

    const ac = new AbortController();
    const fetchRepo = repo;

    void (async () => {
      try {
        const res = await apiFetch<{ bounds: { min: number; max: number } | null; error?: string }>(
          "/api/hf/models/context-bounds",
          { method: "POST", json: { id: fetchRepo }, signal: ac.signal }
        );
        if (ac.signal.aborted) return;
        if (latestResolvedLoadRepoRef.current !== fetchRepo) return;
        if (res.error) {
          setLoadCtxBoundsErr(res.error);
          setLoadCtxBounds(null);
          return;
        }
        setLoadCtxBoundsErr(null);
        setLoadCtxBounds(res.bounds ?? null);
        if (res.bounds && hfAppliedBoundsForRepo.current !== fetchRepo) {
          hfAppliedBoundsForRepo.current = fetchRepo;
          const b = res.bounds;
          setLoadForm((f) => {
            const next = { ...f, contextMin: String(b.min), contextMax: String(b.max) };
            const t = next.contextLength.trim();
            if (t) {
              const n = Math.floor(Number(t.replace(/,/g, "")));
              if (Number.isFinite(n)) {
                const c = Math.min(b.max, Math.max(b.min, n));
                next.contextLength = String(c);
              }
            }
            return next;
          });
        }
      } catch (e) {
        if (ac.signal.aborted) return;
        if (latestResolvedLoadRepoRef.current !== fetchRepo) return;
        setLoadCtxBounds(null);
        setLoadCtxBoundsErr(toErrMessage(e));
      }
    })();

    return () => ac.abort();
  }, [tab, resolvedLoadRepo]);

  const filteredLibrary = useMemo(() => {
    const q = libQuery.trim().toLowerCase();
    if (!q) return diskPathsDeduped;
    return diskPathsDeduped.filter((p) => p.toLowerCase().includes(q));
  }, [diskPathsDeduped, libQuery]);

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
          setHfErr(toErrMessage(e));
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
    try {
      await apiFetch("/api/settings/model-defaults", {
        method: "POST",
        json: {
          defaultLoadOptions: {
            gpu: loadForm.gpu.trim() || undefined,
            contextLength: loadForm.contextLength.trim()
              ? Number(loadForm.contextLength)
              : undefined,
            contextLengthMin: loadForm.contextMin.trim() ? Number(loadForm.contextMin) : undefined,
            contextLengthMax: loadForm.contextMax.trim() ? Number(loadForm.contextMax) : undefined,
            parallel: loadForm.parallel.trim() ? Number(loadForm.parallel) : 1,
            ttl: loadForm.ttl.trim() ? Number(loadForm.ttl) : undefined,
            identifier: loadForm.identifier.trim() || undefined,
          },
        },
      });
      reportSuccess("Default load options saved to server.", { title: "Models" });
      await refresh();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Models" });
    }
  };

  const doLoad = async (modelKey?: string) => {
    setMsg(null);
    const raw = (modelKey ?? loadForm.modelKey).trim();
    const mk = effectiveModelKeyForLms(raw);
    try {
      const body: Record<string, unknown> = {
        modelKey: mk,
        estimateOnly: loadForm.estimateOnly,
      };
      if (loadForm.gpu.trim()) body.gpu = loadForm.gpu.trim();
      const ctx = clampContextTokens(
        loadForm.contextLength,
        loadForm.contextMin,
        loadForm.contextMax
      );
      if (ctx != null) body.contextLength = ctx;
      const parallelStr = loadForm.parallel.trim() || "1";
      const parallelNum = Number(parallelStr);
      if (Number.isFinite(parallelNum) && parallelNum > 0) body.parallel = parallelNum;
      if (loadForm.ttl.trim()) body.ttl = Number(loadForm.ttl);
      if (loadForm.identifier.trim()) body.identifier = loadForm.identifier.trim();
      const res = await apiFetch<{ code: number | null; stderr?: string }>(
        "/api/lms/load",
        { method: "POST", json: body }
      );
      if (res.code != null && res.code !== 0) {
        reportError(res.stderr?.trim() || `lms load exited with code ${res.code}`, {
          title: loadForm.estimateOnly ? "Load estimate" : "Load model",
        });
        return;
      }
      reportSuccess(
        loadForm.estimateOnly
          ? `Estimate ready for ${mk}.`
          : `Loaded ${mk}.`,
        { title: loadForm.estimateOnly ? "Load estimate" : "Load model" }
      );
      if (mk && !loadForm.estimateOnly) await pushRecent(mk);
      await refresh();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Models" });
    }
  };

  const doUnloadOne = async (modelKey: string) => {
    setMsg(null);
    try {
      const res = await apiFetch<{ code: number | null; stderr?: string }>("/api/lms/unload", {
        method: "POST",
        json: { modelKey },
      });
      if (res.code != null && res.code !== 0) {
        reportError(res.stderr?.trim() || `lms unload exited with code ${res.code}`, {
          title: "Unload model",
        });
        return;
      }
      reportSuccess(`Unloaded ${modelKey}.`, { title: "Unload model" });
      await refresh();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Models" });
    }
  };

  const doUnloadAll = async () => {
    if (!window.confirm("Unload all models from LM Studio?")) return;
    setMsg(null);
    try {
      const res = await apiFetch<{ code: number | null; stderr?: string }>("/api/lms/unload", {
        method: "POST",
        json: { all: true },
      });
      if (res.code != null && res.code !== 0) {
        reportError(res.stderr?.trim() || `lms unload exited with code ${res.code}`, {
          title: "Unload all",
        });
        return;
      }
      reportSuccess("All models unloaded.", { title: "Unload all" });
      await refresh();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Models" });
    }
  };

  const fillCapsFromEstimate = useCallback(
    async (opts?: { announce?: boolean }) => {
      const mk = loadForm.modelKey.trim();
      if (!mk) {
        if (opts?.announce) {
          setMsg("Set model key first.");
        }
        return;
      }
      try {
        const resolved = effectiveModelKeyForLms(mk);
        const q = new URLSearchParams({ modelKey: resolved });
        const res = await apiFetch<{ stdout?: string; stderr?: string }>(
          `/api/lms/load-estimate?${q.toString()}`
        );
        const combined = (res.stdout || "") + (res.stderr || "");
        setLoadForm((f) => mergeEstimateIntoForm(f, parseLoadEstimateText(combined), hfCtxBoundsRef.current));
        if (opts?.announce) {
          reportSuccess(
            resolved !== mk
              ? `Form updated from estimate (using disk path ${resolved}).`
              : "Form updated from load estimate (parsed where possible).",
            { title: "Load estimate" }
          );
        }
      } catch (e) {
        if (opts?.announce)
          reportError(toErrMessage(e), { title: "Load estimate" });
      }
    },
    [loadForm.modelKey, reportError, reportSuccess, effectiveModelKeyForLms]
  );

  useEffect(() => {
    if (tab !== "advanced") return;
    const raw = loadForm.modelKey.trim();
    if (raw.length < 2) return;
    const mk = effectiveModelKeyForLms(raw);
    if (mk.length < 2) return;
    const ac = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const q = new URLSearchParams({ modelKey: mk });
          const res = await apiFetch<{ stdout?: string; stderr?: string }>(
            `/api/lms/load-estimate?${q.toString()}`,
            { signal: ac.signal }
          );
          if (ac.signal.aborted) return;
          const combined = (res.stdout || "") + (res.stderr || "");
          setLoadForm((f) => mergeEstimateIntoForm(f, parseLoadEstimateText(combined), hfCtxBoundsRef.current));
        } catch {
          /* silent autofill */
        }
      })();
    }, 900);
    return () => {
      ac.abort();
      window.clearTimeout(timer);
    };
  }, [tab, loadForm.modelKey, effectiveModelKeyForLms]);

  const estimate = async () => {
    setMsg(null);
    try {
      const mk = effectiveModelKeyForLms(loadForm.modelKey.trim());
      const q = new URLSearchParams({
        modelKey: mk,
      });
      const res = await apiFetch<{ stdout?: string; stderr?: string }>(
        `/api/lms/load-estimate?${q.toString()}`
      );
      const out = (res.stdout || "") + (res.stderr || "");
      setMsg(out.trim() ? out : "(empty estimate output)");
      reportSuccess("Estimate finished. Full output is in the message area at the top of this tab.", {
        title: "Load estimate",
      });
    } catch (e) {
      reportError(toErrMessage(e), { title: "Load estimate" });
    }
  };

  const doRemove = async (absolutePath: string) => {
    const target = absolutePath.trim();
    if (!target) return;
    if (!window.confirm(`Permanently delete from disk?\n${target}`)) return;
    setMsg(null);
    try {
      await apiFetch("/api/models/remove-download", {
        method: "POST",
        json: { absolutePath: target },
      });
      reportSuccess("Removed path (if it existed).", { title: "Models" });
      await refresh();
    } catch (e) {
      reportError(toErrMessage(e), { title: "Models" });
    }
  };

  return (
    <div className="models-studio mx-auto flex min-h-[min(100vh,920px)] max-w-[1440px] flex-col border-x border-border/60 bg-gradient-to-b from-background via-background to-muted/20">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/80 bg-card/40 px-4 py-3 backdrop-blur-sm md:px-5">
        <div>
          <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            Model manager
          </p>
          <h2 className="font-display text-lg font-bold tracking-tight text-foreground md:text-xl">Models</h2>
        </div>
        <Button type="button" size="sm" className="shrink-0 gap-1.5" onClick={() => void refresh()}>
          Refresh
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col">
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <div className="border-b border-border/50 bg-muted/30 px-3 py-2 md:px-4">
            <TabsList className="h-auto w-full flex-wrap justify-start gap-1 rounded-lg bg-muted/60 p-1">
              <TabsTrigger value="loaded" className="text-xs sm:text-sm">
                Loaded ({loadedKeys.length})
              </TabsTrigger>
              <TabsTrigger value="library" className="text-xs sm:text-sm">
                On disk ({diskPathsDeduped.length})
              </TabsTrigger>
              <TabsTrigger value="advanced" className="text-xs sm:text-sm">
                Load & tools
              </TabsTrigger>
              <TabsTrigger value="pull" className="text-xs sm:text-sm">
                Pull model
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="main-scroll flex-1 overflow-auto px-4 py-4 md:px-5 md:py-5">
            {msg && <p className="muted mb-3">{msg}</p>}

            <TabsContent value="loaded" className="mt-0 outline-none">
              <div className="card">
                <div className="flex flex-col gap-4">
                  <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-3 border-b border-border/50 pb-3">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      <h3 className="m-0 text-base font-semibold leading-tight">Loaded in LM Studio</h3>
                      <PanelHelp content={invHelp} label="About loaded models" />
                    </div>
                    {loadedKeys.length > 0 ? (
                      <button type="button" className="danger shrink-0" onClick={() => void doUnloadAll()}>
                        Unload all
                      </button>
                    ) : null}
                  </div>
                  {loadedKeys.length > 0 ? (
                    <p className="muted m-0 text-[0.78rem]">
                      Use <strong>Copy id</strong> for Codex <code>/model</code>. Context length is taken from{" "}
                      <code>lms ps</code> when the JSON includes it; otherwise context copy actions stay disabled.
                    </p>
                  ) : null}
                  {loadedKeys.length === 0 ? (
                    <p className="muted text-sm">
                      Nothing reported from <code>lms ps</code>. Load a model from On disk or Advanced.
                    </p>
                  ) : (
                    <ul className="models-hub-list">
                      {loadedKeys.map((k) => {
                        const ctx = loadedContextByKey.get(k) ?? null;
                        return (
                          <li key={k} className="models-hub-row">
                            <div className="models-hub-row-stack">
                              <code className="models-hub-key min-w-0" title={k}>
                                {k}
                              </code>
                              {ctx != null ? (
                                <p className="muted m-0 text-[0.72rem]">
                                  Context (from <code>lms ps</code>): {ctx.toLocaleString()} tokens
                                </p>
                              ) : null}
                            </div>
                            <div className="flex flex-wrap items-center justify-end gap-1.5">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 shrink-0 text-xs"
                                onClick={() => void copyLoadedModelId(k)}
                              >
                                Copy id
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 shrink-0 text-xs"
                                disabled={ctx == null}
                                title={
                                  ctx == null
                                    ? "No context length found in lms ps JSON for this model"
                                    : "Copy token count only"
                                }
                                onClick={() => void copyLoadedContext(k)}
                              >
                                Copy ctx
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 shrink-0 text-xs"
                                disabled={ctx == null}
                                title={
                                  ctx == null
                                    ? "No context length found in lms ps JSON for this model"
                                    : "Two lines: model id, then context tokens"
                                }
                                onClick={() => void copyLoadedModelIdAndContext(k)}
                              >
                                Copy both
                              </Button>
                              <button type="button" className="danger shrink-0" onClick={() => void doUnloadOne(k)}>
                                Unload
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </TabsContent>

            <TabsContent value="library" className="mt-0 outline-none">
              <div className="card">
                <div className="chart-title-row">
                  <h3 className="m-0 text-base font-semibold">On disk (from ls JSON)</h3>
                  <PanelHelp content={invHelp} label="About library" />
                </div>
                <label className="mt-2 block text-sm">
                  Filter paths
                  <input value={libQuery} onChange={(e) => setLibQuery(e.target.value)} placeholder="Substring match" />
                </label>
                <p className="muted mt-1 text-[0.78rem]">
                  When both <code>…/name</code> and <code>…/name@4bit</code> exist, only the <code>@…</code> path is
                  shown — that is usually what <code>lms load</code> expects.
                </p>
                {hfErr && (
                  <p className="muted mt-2 text-[0.82rem]">Hugging Face metadata: {hfErr}</p>
                )}
                {filteredLibrary.length === 0 ? (
                  <p className="muted mt-3 text-sm">No paths match.</p>
                ) : (
                  <ul className="models-hub-list mt-3">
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
                              <div className="muted text-[0.72rem]">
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
                          <div className="row flex-wrap gap-1.5">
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
            </TabsContent>

            <TabsContent value="advanced" className="mt-0 outline-none">
              <>
                {!!cfg?.recentModelKeys?.length && (
                  <div className="card mb-4">
                    <div className="chart-title-row">
                      <h3 className="m-0 text-base font-semibold">Recent model keys</h3>
                      <PanelHelp content={invHelp} label="About inventory" />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1.5">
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

                <div className="card mb-4">
                  <div className="chart-title-row">
                    <h3 className="mt-0 text-base font-semibold">Load model</h3>
                    <PanelHelp content={help.modelsLoad} label="About load" />
                  </div>
                  <p className="muted text-[0.78rem] leading-relaxed">
                    After you enter a model key, an estimate runs automatically (debounced) while you stay on this tab;
                    GPU and <strong>target</strong> context length fill when <code>lms load --estimate-only</code> output
                    matches common patterns (target is clamped to HF min/max when loaded). Parallel defaults to{" "}
                    <strong>1</strong> and is not overwritten by the estimate. Use &quot;Fill from estimate&quot; for an
                    immediate refresh. If your repo id has no <code>@quant</code> suffix but <code>lms ls</code> shows
                    exactly one matching folder with <code>@…</code> on disk, load/estimate use that full path
                    automatically.
                  </p>
                  <div className="grid gap-2">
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
                    <div className="rounded-lg border border-border/60 bg-muted/15 p-3">
                      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                        Context (tokens)
                      </p>
                      <p className="mb-3 text-[0.78rem] leading-snug text-muted-foreground">
                        <code>lms load</code> uses one <code>--context-length</code>. <strong>Target</strong> defaults from{" "}
                        <code>lms load --estimate-only</code> (debounced on this tab) and is clamped to min/max. When
                        the model key maps to a Hugging Face repo, <strong>min</strong> and <strong>max</strong> are
                        filled from that repo&apos;s <code>config.json</code> (max context); you can still edit any
                        field afterward.
                      </p>
                      {resolvedLoadRepo && loadCtxBounds && (
                        <p className="mb-3 text-[0.72rem] text-muted-foreground">
                          HF <code className="text-[0.7rem]">{resolvedLoadRepo}</code>: allow{" "}
                          {loadCtxBounds.min.toLocaleString()}–{loadCtxBounds.max.toLocaleString()} tokens (from Hub
                          config).
                        </p>
                      )}
                      {resolvedLoadRepo && loadCtxBoundsErr && (
                        <p className="mb-3 text-[0.72rem] text-amber-700 dark:text-amber-400">
                          HF context lookup: {loadCtxBoundsErr}
                        </p>
                      )}
                      <div className="grid gap-2 sm:grid-cols-3">
                        <label className="text-sm">
                          Min
                          <input
                            value={loadForm.contextMin}
                            onChange={(e) =>
                              setLoadForm((f) => ({ ...f, contextMin: e.target.value }))
                            }
                            placeholder="e.g. 4096"
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-sm">
                          Target
                          <input
                            value={loadForm.contextLength}
                            onChange={(e) =>
                              setLoadForm((f) => ({ ...f, contextLength: e.target.value }))
                            }
                            placeholder="8192"
                            className="mt-1 w-full"
                          />
                        </label>
                        <label className="text-sm">
                          Max
                          <input
                            value={loadForm.contextMax}
                            onChange={(e) =>
                              setLoadForm((f) => ({ ...f, contextMax: e.target.value }))
                            }
                            placeholder="131072"
                            className="mt-1 w-full"
                          />
                        </label>
                      </div>
                    </div>
                    <label>
                      Parallel predictions
                      <input
                        value={loadForm.parallel}
                        onChange={(e) =>
                          setLoadForm((f) => ({ ...f, parallel: e.target.value }))
                        }
                        placeholder="1"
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
                    <label className="row gap-2">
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
                    <div className="row flex-wrap gap-2">
                      <button type="button" className="primary" onClick={() => void doLoad()}>
                        Load
                      </button>
                      <button type="button" onClick={() => void estimate()}>
                        Estimate
                      </button>
                      <button type="button" onClick={() => void fillCapsFromEstimate({ announce: true })}>
                        Fill from estimate
                      </button>
                      <button type="button" onClick={() => void saveLoadDefaults()}>
                        Save as defaults
                      </button>
                    </div>
                  </div>
                </div>

                <div className="card">
                  <div className="chart-title-row">
                    <h3 className="mt-0 text-base font-semibold">Raw inventory</h3>
                    <PanelHelp content={invHelp} label="About raw JSON" />
                  </div>
                  <button type="button" className="mt-1" onClick={() => setShowRaw((v) => !v)}>
                    {showRaw ? "Hide" : "Show"} JSON
                  </button>
                  {showRaw && <pre className="log mt-3">{pretty}</pre>}
                </div>
              </>
            </TabsContent>

            <TabsContent value="pull" className="mt-0 outline-none">
              <DownloadModelsPanel />
            </TabsContent>
          </div>
        </Tabs>
      </div>
    </div>
  );
}
