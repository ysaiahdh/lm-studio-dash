import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useSearchParams } from "react-router-dom";
import { apiFetch } from "../lib/api";
import { fetchLmsCatalogAndPs, loadedKeysFromLsPs } from "../lib/lmsLsPs";
import {
  dedupeQuantVariantPaths,
  resolveBareModelKeyToQuantDiskPath,
} from "../lib/dedupeModelPaths";
import { clampContextTokens } from "../lib/contextClamp";
import {
  collectLsCatalogLoadKeys,
  resolveModelKeyFromLsCatalog,
} from "../lib/resolveLmsModelKey";
import {
  guessHfRepoIdFromLsCatalog,
  guessHfRepoIdFromModelKey,
  guessHfRepoIdFromPath,
  hfHubModelUrl,
  hfHubSearchUrl,
  hfRepoLineRedundantWithModelId,
} from "../lib/guessHfRepoId";
import { parseLoadEstimateText } from "../lib/parseLoadEstimate";
import { copyToClipboard } from "../lib/clipboard";
import {
  getLoadedModelContextFromPs,
  getLoadedModelRunningConfigFromPs,
} from "../lib/psLoadedDetails";
import type { ActiveModelInfo, ActiveModelsSnapshot } from "../lib/activeModels";
import { modelAccent } from "../lib/gpu";
import { ActiveModelCards } from "../components/ActiveModelCards";
import { useVisibilityIntervalPoll } from "../lib/useVisibilityIntervalPoll";
import { DownloadModelsPanel } from "../components/DownloadModelsPanel";
import { LmsLocalServerControls } from "../components/LmsLocalServerControls";
import { PageSection, TonedPanel } from "../components/page-layout";
import { help } from "../lib/helpCopy";
import { useReportError, useReportSuccess } from "../context/ErrorToastContext";
import { toErrMessage } from "../lib/errors";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ClipboardCopy, ClipboardList, Files } from "lucide-react";

const invHelp = help.modelsInventory;

/** Inline CLI name; nowrap avoids awkward line breaks inside <code> in narrow cards */
function LmsPsCmd() {
  return (
    <code className="models-hub-cmd rounded-md bg-muted/55 px-1.5 py-0.5 text-[0.7rem] font-medium text-foreground/90">
      lms ps
    </code>
  );
}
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
    for (const x of Object.values(v as Record<string, unknown>))
      collectPaths(x, out, depth + 1);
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
  const pipeline =
    typeof o.pipeline_tag === "string" ? o.pipeline_tag : undefined;
  const likes = typeof o.likes === "number" ? o.likes : undefined;
  const downloads =
    typeof o.downloads === "number" ? o.downloads.toLocaleString() : undefined;
  return { title: id, pipeline, likes, downloads };
}

/** HF hub strip: prefers canonical `id` from `/api/hf/models/resolve`; search link on HF errors. */
function HfHubMetaStrip({
  repoFromPath,
  hf,
  primaryModelId,
}: {
  repoFromPath: string | null;
  hf: unknown;
  primaryModelId?: string;
}) {
  const sum = hfCardSummary(hf);
  const hfRec =
    hf && typeof hf === "object" ? (hf as Record<string, unknown>) : null;
  const hfFailed = Boolean(hfRec && "error" in hfRec);
  const canonicalId =
    hfRec &&
    !hfFailed &&
    typeof hfRec.id === "string" &&
    hfRec.id.trim()
      ? hfRec.id.trim()
      : null;

  const subtitleId = repoFromPath ?? sum?.title ?? canonicalId;
  if (!subtitleId) return null;

  const redundant =
    primaryModelId &&
    hfRepoLineRedundantWithModelId(primaryModelId, subtitleId);
  const hasChips = Boolean(
    sum?.pipeline || sum?.likes != null || sum?.downloads,
  );
  if (redundant && !hasChips && !hfFailed) return null;

  const searchQuery = (primaryModelId ?? repoFromPath ?? subtitleId).trim();
  const href = hfFailed
    ? hfHubSearchUrl(searchQuery)
    : hfHubModelUrl(canonicalId ?? repoFromPath ?? sum?.title ?? subtitleId);
  const linkText = hfFailed
    ? "Search on Hugging Face"
    : canonicalId ?? repoFromPath ?? sum?.title ?? subtitleId;

  return (
    <div className="models-hub-hf-strip">
      {(!redundant || hfFailed) ? (
        <a
          className="models-hub-hf-strip-id"
          href={href}
          title={hfFailed ? `HF lookup failed — search for "${searchQuery}"` : subtitleId}
          target="_blank"
          rel="noreferrer"
        >
          {linkText}
        </a>
      ) : null}
      {sum ? (
        <span className="models-hub-hf-strip-meta">
          {sum.pipeline ? (
            <span className="models-hub-hf-strip-chip">{sum.pipeline}</span>
          ) : null}
          {sum.likes != null ? (
            <span className="models-hub-hf-strip-chip">
              {sum.likes.toLocaleString()} likes
            </span>
          ) : null}
          {sum.downloads ? (
            <span className="models-hub-hf-strip-chip">{sum.downloads} dl</span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

function parseTab(raw: string | null): Tab {
  const t = (raw ?? "loaded").toLowerCase();
  if (t === "library" || t === "advanced" || t === "pull") return t;
  return "loaded";
}

function mergeEstimateIntoForm(
  prev: LoadForm,
  parsed: ReturnType<typeof parseLoadEstimateText>,
  hfClamp?: { min: number; max: number } | null,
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
    // Quantized / local GGUF often compiles to n_ctx below Hub config.json max.
    if (hfClamp && hfClamp.max > 0 && Number.isFinite(pn) && pn < hfClamp.max) {
      const floor = hfClamp.min > 0 ? hfClamp.min : 1;
      const compiledMax = Math.max(floor, Math.round(pn));
      const prevMaxStr = prev.contextMax.trim();
      const prevMaxNum = prevMaxStr
        ? Math.floor(Number(prevMaxStr.replace(/,/g, "")))
        : NaN;
      const looksLikeDefaultHfMax =
        !prevMaxStr ||
        !Number.isFinite(prevMaxNum) ||
        prevMaxNum === hfClamp.max;
      const prevHigherThanCompiled =
        Number.isFinite(prevMaxNum) && prevMaxNum > compiledMax;
      if (looksLikeDefaultHfMax || prevHigherThanCompiled) {
        next.contextMax = String(compiledMax);
      }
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
      { replace: true },
    );
    if (location.hash) {
      window.history.replaceState(
        null,
        "",
        `${location.pathname}${location.search}`,
      );
    }
  }, [location.hash, setSearch, tabRaw]);

  const [ls, setLs] = useState<unknown>(null);
  const [ps, setPs] = useState<unknown>(null);
  const [cfg, setCfg] = useState<ServerConfig | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [libQuery, setLibQuery] = useState("");
  const [hfById, setHfById] = useState<Record<string, unknown>>({});
  const [hfErr, setHfErr] = useState<string | null>(null);
  const [lmHttpIds, setLmHttpIds] = useState<string[]>([]);
  const [lmHttpErr, setLmHttpErr] = useState<string | null>(null);
  const [activeModels, setActiveModels] = useState<ActiveModelInfo[]>([]);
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
      const lmBundlePromise = (async () => {
        try {
          const lm = await apiFetch<{ ids?: string[] }>("/api/lm/v0/models");
          const ids = Array.isArray(lm.ids)
            ? lm.ids.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
            : [];
          return { ids, err: null as string | null };
        } catch (e) {
          return { ids: [] as string[], err: toErrMessage(e) };
        }
      })();

      const activePromise = apiFetch<ActiveModelsSnapshot>("/api/models/active").catch(
        () => ({ at: Date.now(), windowMs: 0, models: [] as ActiveModelInfo[] }),
      );
      const [{ ls, ps, lsError, psError }, c, lmBundle, activeSnap] = await Promise.all([
        fetchLmsCatalogAndPs(),
        apiFetch<ServerConfig>("/api/config"),
        lmBundlePromise,
        activePromise,
      ]);
      setLs(ls);
      setPs(ps);
      setCfg(c);
      setLmHttpIds(lmBundle.ids);
      setLmHttpErr(lmBundle.err);
      setActiveModels(activeSnap.models ?? []);
      const lmsParts = [lsError, psError].filter(Boolean);
      if (lmsParts.length) {
        reportError(lmsParts.join("\n\n"), { title: "Models (lms)" });
      }
      setLoadForm((f) => {
        const d = c.defaultLoadOptions;
        if (!d) return f;
        return {
          ...f,
          gpu: d.gpu ?? f.gpu,
          contextLength:
            d.contextLength != null ? String(d.contextLength) : f.contextLength,
          contextMin:
            d.contextLengthMin != null
              ? String(d.contextLengthMin)
              : f.contextMin,
          contextMax:
            d.contextLengthMax != null
              ? String(d.contextLengthMax)
              : f.contextMax,
          parallel:
            d.parallel != null ? String(d.parallel) : f.parallel.trim() || "1",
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

  useVisibilityIntervalPoll(
    true,
    useCallback(async (signal?: AbortSignal) => {
      try {
        const snap = await apiFetch<ActiveModelsSnapshot>("/api/models/active", { signal });
        if (!signal?.aborted) setActiveModels(snap.models ?? []);
      } catch {
        /* keep last snapshot */
      }
    }, []),
    12_000,
  );

  const loadedKeys = useMemo(() => loadedKeysFromLsPs(ls, ps), [ls, ps]);
  const activeByKey = useMemo(() => {
    const m = new Map<string, ActiveModelInfo>();
    for (const a of activeModels) m.set(a.model, a);
    return m;
  }, [activeModels]);

  const loadedContextByKey = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const k of loadedKeys) {
      m.set(k, getLoadedModelContextFromPs(ps, k));
    }
    return m;
  }, [ps, loadedKeys]);

  const loadedRunningByKey = useMemo(() => {
    const m = new Map<string, Record<string, unknown> | null>();
    for (const k of loadedKeys) {
      m.set(k, getLoadedModelRunningConfigFromPs(ps, k));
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
    [reportError, reportSuccess],
  );

  const copyLoadedContext = useCallback(
    async (k: string) => {
      const n = loadedContextByKey.get(k);
      if (n == null) return;
      const ok = await copyToClipboard(String(n));
      if (ok) {
        reportSuccess(`Copied context length ${n.toLocaleString()}.`, {
          title: "Clipboard",
        });
      } else {
        reportError("Could not copy to clipboard.", { title: "Clipboard" });
      }
    },
    [loadedContextByKey, reportError, reportSuccess],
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
          { title: "Clipboard" },
        );
      } else {
        reportError("Could not copy to clipboard.", { title: "Clipboard" });
      }
    },
    [loadedContextByKey, reportError, reportSuccess],
  );

  const lsCatalogHints = useMemo(() => collectLsCatalogLoadKeys(ls), [ls]);

  const diskPathsDeduped = useMemo(() => {
    const s = new Set<string>();
    for (const x of lmHttpIds) {
      if (x) s.add(x);
    }
    for (const x of lsCatalogHints) {
      if (x) s.add(x);
    }
    if (s.size > 0) {
      return dedupeQuantVariantPaths(
        [...s].sort((a, b) => a.localeCompare(b)),
      ).slice(0, 512);
    }
    const fallback = new Set<string>();
    collectPaths(ls, fallback);
    return dedupeQuantVariantPaths([...fallback].sort()).slice(0, 128);
  }, [ls, lmHttpIds, lsCatalogHints]);

  const libraryList = useMemo(() => {
    const base =
      lmHttpIds.length > 0 ? lmHttpIds : diskPathsDeduped;
    return dedupeQuantVariantPaths(
      [...base].sort((a, b) => a.localeCompare(b)),
    );
  }, [lmHttpIds, diskPathsDeduped]);

  const hfRepoForLoadedKey = useCallback(
    (k: string) => {
      const disk = resolveBareModelKeyToQuantDiskPath(k.trim(), diskPathsDeduped);
      return (
        guessHfRepoIdFromModelKey(k) ??
        guessHfRepoIdFromLsCatalog(k, ls) ??
        guessHfRepoIdFromPath(disk ?? "")
      );
    },
    [diskPathsDeduped, ls],
  );

  const effectiveModelKeyForLms = useCallback(
    (raw: string) => {
      const t = raw.trim();
      if (!t) return t;
      const fromCatalog = resolveModelKeyFromLsCatalog(t, ls);
      if (fromCatalog) return fromCatalog;
      return resolveBareModelKeyToQuantDiskPath(t, diskPathsDeduped) ?? t;
    },
    [ls, diskPathsDeduped],
  );

  const resolvedLoadRepo = useMemo(() => {
    const mk = loadForm.modelKey.trim();
    if (mk.length < 2) return null;
    return (
      guessHfRepoIdFromModelKey(effectiveModelKeyForLms(mk)) ??
      guessHfRepoIdFromLsCatalog(effectiveModelKeyForLms(mk), ls)
    );
  }, [loadForm.modelKey, effectiveModelKeyForLms, ls]);

  const [loadCtxBounds, setLoadCtxBounds] = useState<{
    min: number;
    max: number;
  } | null>(null);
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
        const res = await apiFetch<{
          bounds: { min: number; max: number } | null;
          error?: string;
        }>("/api/hf/models/context-bounds", {
          method: "POST",
          json: { id: fetchRepo },
          signal: ac.signal,
        });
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
            const lo = b.min > 0 ? b.min : 1;
            const t = f.contextLength.trim();
            const tn = t ? Math.floor(Number(t.replace(/,/g, ""))) : NaN;
            const effectiveMax =
              Number.isFinite(tn) && tn > 0 && tn < b.max
                ? Math.max(lo, tn)
                : b.max;
            const next = {
              ...f,
              contextMin: String(b.min),
              contextMax: String(effectiveMax),
            };
            if (t) {
              const n = Math.floor(Number(t.replace(/,/g, "")));
              if (Number.isFinite(n)) {
                const c = Math.min(effectiveMax, Math.max(lo, n));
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
    if (!q) return libraryList;
    return libraryList.filter((p) => p.toLowerCase().includes(q));
  }, [libraryList, libQuery]);

  useEffect(() => {
    if (tab !== "library" && tab !== "loaded") return;
    const ac = new AbortController();
    const rawIds =
      tab === "library"
        ? filteredLibrary.map(
            (p) =>
              guessHfRepoIdFromModelKey(p) ??
              guessHfRepoIdFromLsCatalog(p, ls) ??
              guessHfRepoIdFromPath(p),
          )
        : loadedKeys.map((k) => hfRepoForLoadedKey(k));
    const ids = [
      ...new Set(rawIds.filter((x): x is string => Boolean(x))),
    ].slice(0, 24);
    if (ids.length === 0) {
      setHfById({});
      setHfErr(null);
    } else {
      setHfErr(null);
      void (async () => {
        try {
          const res = await apiFetch<{ results: Record<string, unknown> }>(
            "/api/hf/models/resolve",
            {
              method: "POST",
              json: { ids },
              signal: ac.signal,
            },
          );
          if (!ac.signal.aborted) setHfById(res.results);
        } catch (e) {
          if (ac.signal.aborted) return;
          setHfById({});
          setHfErr(toErrMessage(e));
        }
      })();
    }
    return () => ac.abort();
  }, [tab, filteredLibrary, loadedKeys, hfRepoForLoadedKey, ls]);

  const pretty = useMemo(() => JSON.stringify({ ls, ps }, null, 2), [ls, ps]);
  const rawJsonBytes = useMemo(
    () => new globalThis.Blob([pretty]).size,
    [pretty],
  );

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
            contextLengthMin: loadForm.contextMin.trim()
              ? Number(loadForm.contextMin)
              : undefined,
            contextLengthMax: loadForm.contextMax.trim()
              ? Number(loadForm.contextMax)
              : undefined,
            parallel: loadForm.parallel.trim() ? Number(loadForm.parallel) : 1,
            ttl: loadForm.ttl.trim() ? Number(loadForm.ttl) : undefined,
            identifier: loadForm.identifier.trim() || undefined,
          },
        },
      });
      reportSuccess("Default load options saved to server.", {
        title: "Models",
      });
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
        loadForm.contextMax,
      );
      if (ctx != null) body.contextLength = ctx;
      const parallelStr = loadForm.parallel.trim() || "1";
      const parallelNum = Number(parallelStr);
      if (Number.isFinite(parallelNum) && parallelNum > 0)
        body.parallel = parallelNum;
      if (loadForm.ttl.trim()) body.ttl = Number(loadForm.ttl);
      if (loadForm.identifier.trim())
        body.identifier = loadForm.identifier.trim();
      const res = await apiFetch<{ code: number | null; stderr?: string }>(
        "/api/lms/load",
        { method: "POST", json: body },
      );
      if (res.code != null && res.code !== 0) {
        reportError(
          res.stderr?.trim() || `lms load exited with code ${res.code}`,
          {
            title: loadForm.estimateOnly ? "Load estimate" : "Load model",
          },
        );
        return;
      }
      reportSuccess(
        loadForm.estimateOnly ? `Estimate ready for ${mk}.` : `Loaded ${mk}.`,
        { title: loadForm.estimateOnly ? "Load estimate" : "Load model" },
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
      const res = await apiFetch<{ code: number | null; stderr?: string }>(
        "/api/lms/unload",
        {
          method: "POST",
          json: { modelKey },
        },
      );
      if (res.code != null && res.code !== 0) {
        reportError(
          res.stderr?.trim() || `lms unload exited with code ${res.code}`,
          {
            title: "Unload model",
          },
        );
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
      const res = await apiFetch<{ code: number | null; stderr?: string }>(
        "/api/lms/unload",
        {
          method: "POST",
          json: { all: true },
        },
      );
      if (res.code != null && res.code !== 0) {
        reportError(
          res.stderr?.trim() || `lms unload exited with code ${res.code}`,
          {
            title: "Unload all",
          },
        );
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
          `/api/lms/load-estimate?${q.toString()}`,
        );
        const combined = (res.stdout || "") + (res.stderr || "");
        setLoadForm((f) =>
          mergeEstimateIntoForm(
            f,
            parseLoadEstimateText(combined),
            hfCtxBoundsRef.current,
          ),
        );
        if (opts?.announce) {
          reportSuccess(
            resolved !== mk
              ? `Form updated from estimate (using disk path ${resolved}).`
              : "Form updated from load estimate (parsed where possible).",
            { title: "Load estimate" },
          );
        }
      } catch (e) {
        if (opts?.announce)
          reportError(toErrMessage(e), { title: "Load estimate" });
      }
    },
    [loadForm.modelKey, reportError, reportSuccess, effectiveModelKeyForLms],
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
            { signal: ac.signal },
          );
          if (ac.signal.aborted) return;
          const combined = (res.stdout || "") + (res.stderr || "");
          setLoadForm((f) =>
            mergeEstimateIntoForm(
              f,
              parseLoadEstimateText(combined),
              hfCtxBoundsRef.current,
            ),
          );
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
        `/api/lms/load-estimate?${q.toString()}`,
      );
      const out = (res.stdout || "") + (res.stderr || "");
      setMsg(out.trim() ? out : "(empty estimate output)");
      reportSuccess(
        "Estimate finished. Full output is in the message area at the top of this tab.",
        {
          title: "Load estimate",
        },
      );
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
    <div className="models-studio mx-auto flex min-h-[min(100vh,920px)] max-w-[1440px] flex-col border-x border-border/35 bg-gradient-to-b from-background via-background to-muted/[0.12]">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border/45 bg-muted/[0.06] px-4 py-3 md:px-5">
        <div className="min-w-0 max-w-full flex-1">
          <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-[0.22em] text-muted-foreground">
            Model manager
          </p>
          <h2 className="font-display text-lg font-bold tracking-tight text-foreground md:text-xl">
            Models
          </h2>
          <p className="mt-1 w-full text-pretty text-sm leading-relaxed text-foreground/70">
            Loaded models, disk inventory, HF pulls, and <code className="rounded bg-muted px-1 py-0.5 text-[0.75rem]">lms</code> helpers (
            <code className="rounded bg-muted px-1 py-0.5 text-[0.75rem]">ps</code>,{" "}
            <code className="rounded bg-muted px-1 py-0.5 text-[0.75rem]">ls</code>
            ) plus server scans.
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          className="shrink-0 gap-1.5"
          onClick={() => void refresh()}
        >
          Refresh
        </Button>
      </header>

      <div className="flex min-h-0 flex-1 flex-col">
        <div className="shrink-0 border-b border-border/35 bg-muted/[0.06] px-3 py-2.5 md:px-4">
          <LmsLocalServerControls onLmsChanged={() => void refresh()} />
        </div>
        <Tabs
          value={tab}
          onValueChange={(v) => setTab(v as Tab)}
          className="flex min-h-0 min-w-0 flex-1 flex-col"
        >
          <div className="border-b border-border/40 bg-muted/[0.06] px-3 py-2 md:px-4">
            <TabsList className="h-auto w-full flex-wrap justify-start gap-1 rounded-lg border border-border/30 bg-muted/25 p-1 shadow-none">
              <TabsTrigger value="loaded" className="text-xs sm:text-sm">
                Loaded ({loadedKeys.length})
              </TabsTrigger>
              <TabsTrigger value="library" className="text-xs sm:text-sm">
                On disk ({libraryList.length})
              </TabsTrigger>
              <TabsTrigger value="advanced" className="text-xs sm:text-sm">
                Load
              </TabsTrigger>
              <TabsTrigger value="pull" className="text-xs sm:text-sm">
                Pull model
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="main-scroll flex-1 overflow-auto px-4 py-4 md:px-5 md:py-5">
            {msg && <p className="muted mb-3">{msg}</p>}

            <TabsContent value="loaded" className="mt-0 outline-none">
              <PageSection
                heading="h3"
                title="Loaded in LM Studio"
                helpContent={invHelp}
                helpLabel="Loaded models"
                actions={
                  loadedKeys.length > 0 ? (
                    <button
                      type="button"
                      className="danger shrink-0"
                      onClick={() => void doUnloadAll()}
                    >
                      Unload all
                    </button>
                  ) : null
                }
              >
                <div className="flex flex-col gap-4">
                  {hfErr ? (
                    <p className="muted mt-2 m-0 text-[0.82rem]">
                      Hugging Face metadata: {hfErr}
                    </p>
                  ) : null}
                  {loadedKeys.length > 0 ? (
            <p className="muted m-0 text-[0.78rem] text-foreground/72">
                      Use <strong>Model id</strong> for tools like Codex <code>/model</code>. Context from{" "}
                      <LmsPsCmd /> when present; otherwise context copy stays off. HF repo id is guessed from key/path.
                    </p>
                  ) : null}
                  {activeModels.length > 0 ? (
                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="muted m-0 text-[0.78rem] text-foreground/72">
                          Parallel loaded models:{" "}
                          <strong>{activeModels.length}</strong> loaded ·{" "}
                          <strong>{activeModels.filter((m) => m.active).length}</strong> active (last 15 min window stats)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {activeModels.map((m) => (
                            <span
                              key={m.model}
                              className="inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-muted/25 px-2 py-0.5 font-mono text-[0.62rem]"
                              title={m.model}
                            >
                              <span
                                className="inline-block size-1.5 rounded-full"
                                style={{ background: modelAccent(m.model) }}
                                aria-hidden
                              />
                              {m.active ? "active" : "idle"}
                            </span>
                          ))}
                        </div>
                      </div>
                      <ActiveModelCards models={activeModels} />
                    </div>
                  ) : null}
                  {loadedKeys.length === 0 && activeModels.length === 0 ? (
                    <p className="muted text-sm text-foreground/72">
                      Nothing from <LmsPsCmd />. Load from <strong>On disk</strong> or <strong>Load</strong>.
                    </p>
                  ) : null}
                  {loadedKeys.length > 0 ? (
                    <ul className="models-hub-list models-hub-list--loaded-models">
                      {loadedKeys.map((k) => {
                        const ctx = loadedContextByKey.get(k) ?? null;
                        const repo = hfRepoForLoadedKey(k);
                        const hf = repo ? hfById[repo] : undefined;
                        const running = loadedRunningByKey.get(k) ?? null;
                        const live = activeByKey.get(k);
                        const accent = modelAccent(k);
                        let runningJson = "";
                        if (running) {
                          try {
                            runningJson = JSON.stringify(running, null, 2);
                          } catch {
                            runningJson = "(could not stringify)";
                          }
                        }
                        return (
                          <li
                            key={k}
                            className="models-hub-row models-hub-row--loaded"
                            style={{ borderLeftColor: accent }}
                            data-model-active={live?.active ? "true" : "false"}
                          >
                            <div className="models-hub-row-body">
                              <div className="models-hub-row-stack">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className="inline-block size-2 shrink-0 rounded-full"
                                  style={{ background: accent }}
                                  aria-hidden
                                />
                                <code
                                  className="models-hub-key min-w-0"
                                  title={k}
                                >
                                  {k}
                                </code>
                                {live ? (
                                  <span
                                    className={
                                      "rounded-full border px-2 py-0.5 text-[0.62rem] font-mono " +
                                      (live.active
                                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-400"
                                        : "border-border/60 bg-muted/30 text-muted-foreground")
                                    }
                                  >
                                    {live.active ? "active" : "idle"}
                                    {live.tokensPerSecond != null
                                      ? ` · ${live.tokensPerSecond.toFixed(1)} tok/s`
                                      : ""}
                                    {live.quantization ? ` · ${live.quantization}` : ""}
                                  </span>
                                ) : null}
                              </div>
                              {ctx != null ? (
                                <p className="muted m-0 text-[0.72rem] leading-snug text-foreground/72">
                                  Context (<LmsPsCmd />): {ctx.toLocaleString()} tok
                                </p>
                              ) : null}
                              {repo ? (
                                <HfHubMetaStrip
                                  repoFromPath={repo}
                                  hf={hf}
                                  primaryModelId={k}
                                />
                              ) : null}
                              <details className="models-hub-details mt-1 rounded-lg border border-border/30 bg-muted/[0.05] p-2.5 text-left shadow-none">
                                <summary className="cursor-pointer select-none text-[0.72rem] font-medium text-foreground/75 transition-colors hover:text-foreground">
                                  Running config (<LmsPsCmd />)
                                </summary>
                                {running ? (
                                  <pre className="mt-2 max-h-[min(50vh,420px)] overflow-auto whitespace-pre-wrap break-all rounded-md border border-border/25 bg-background/70 p-2.5 font-mono text-[0.68rem] leading-relaxed text-foreground">
                                    {runningJson}
                                  </pre>
                                ) : (
                                  <p className="muted mt-2 m-0 text-[0.7rem] leading-snug text-foreground/72">
                                    No <LmsPsCmd /> object for this model (JSON shape varies by LM Studio version).
                                  </p>
                                )}
                              </details>
                            </div>
                            </div>
                            <div
                              className="models-hub-actions"
                              role="toolbar"
                              aria-label={`Actions for ${k.length > 56 ? `${k.slice(0, 54)}…` : k}`}
                            >
                              <div className="models-hub-actions-copy">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                                  onClick={() => void copyLoadedModelId(k)}
                                >
                                  <ClipboardCopy
                                    className="size-3.5 shrink-0 opacity-70"
                                    aria-hidden
                                  />
                                  Model id
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                                  disabled={ctx == null}
                                  title={
                                    ctx == null
                                      ? "No context length in lms ps JSON for this model"
                                      : "Copy context length (tokens) only"
                                  }
                                  onClick={() => void copyLoadedContext(k)}
                                >
                                  <ClipboardList
                                    className="size-3.5 shrink-0 opacity-70"
                                    aria-hidden
                                  />
                                  Context
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  className="h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                                  disabled={ctx == null}
                                  title={
                                    ctx == null
                                      ? "No context length in lms ps JSON for this model"
                                      : "Two lines: model id, then context tokens"
                                  }
                                  onClick={() =>
                                    void copyLoadedModelIdAndContext(k)
                                  }
                                >
                                  <Files
                                    className="size-3.5 shrink-0 opacity-70"
                                    aria-hidden
                                  />
                                  Both
                                </Button>
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                className="h-8 shrink-0 border-destructive/30 bg-destructive/[0.07] text-xs font-semibold text-destructive hover:bg-destructive/12 hover:text-destructive"
                                onClick={() => void doUnloadOne(k)}
                              >
                                Unload
                              </Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              </PageSection>
            </TabsContent>

            <TabsContent value="library" className="mt-0 outline-none">
              <PageSection
                heading="h3"
                title="On disk"
                helpContent={invHelp}
                helpLabel="Disk library"
              >
                <TonedPanel className="space-y-2">
                  <label className="block text-sm">
                    Filter paths
                    <input
                      value={libQuery}
                      onChange={(e) => setLibQuery(e.target.value)}
                      placeholder="Substring match"
                      className="mt-1"
                    />
                  </label>
                </TonedPanel>
                <p className="muted mt-3 text-[0.78rem] text-foreground/72">
                  Primary list mirrors LM Studio <code>GET /api/v0/models</code> (same ids the server exposes to clients). When that HTTP call fails, the tab falls back to <code>lms ls</code> load keys.
                </p>
                <p className="muted mt-2 text-[0.78rem] text-foreground/72">
                  Hugging Face chips load after metadata resolves. LM Studio may hide some model types in specific pickers (for example embeddings).
                </p>
                <p className="muted mt-2 text-[0.78rem] text-foreground/72">
                  If <code>…/name</code> and <code>…/name@quant</code> both exist, only the <code>@…</code> path is listed (what <code>lms load</code> usually wants).
                </p>
                {lmHttpErr && lmHttpIds.length === 0 ? (
                  <p className="muted mt-2 text-[0.82rem] text-foreground/80">
                    <code>GET /api/v0/models</code> unavailable ({lmHttpErr}). Showing <code>lms ls</code> fallback keys instead.
                  </p>
                ) : null}
                {hfErr && (
                  <p className="muted mt-2 text-[0.82rem]">
                    Hugging Face metadata: {hfErr}
                  </p>
                )}
                {filteredLibrary.length === 0 ? (
                  <p className="muted mt-3 text-sm">No paths match.</p>
                ) : (
                  <ul className="models-hub-list models-hub-list--library mt-1">
                    {filteredLibrary.map((p) => {
                      const loaded = pathLooksLoaded(p, loadedKeys);
                      const repo =
                        guessHfRepoIdFromModelKey(p) ??
                        guessHfRepoIdFromLsCatalog(p, ls) ??
                        guessHfRepoIdFromPath(p);
                      const hf = repo ? hfById[repo] : undefined;
                      return (
                        <li key={p} className="models-hub-row models-hub-row--library">
                          <div className="models-hub-row-stack">
                            <div>
                              {loaded && (
                                <span className="models-hub-badge">Loaded</span>
                              )}
                              <code className="models-hub-key" title={p}>
                                {p.length > 96
                                  ? `${p.slice(0, 46)}…${p.slice(-36)}`
                                  : p}
                              </code>
                            </div>
                            {repo ? (
                              <HfHubMetaStrip
                                repoFromPath={repo}
                                hf={hf}
                                primaryModelId={p}
                              />
                            ) : null}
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
                              title={
                                loaded
                                  ? "Unload before deleting from disk"
                                  : undefined
                              }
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
              </PageSection>
            </TabsContent>

            <TabsContent value="advanced" className="mt-0 outline-none">
              <PageSection
                heading="h3"
                title="Load model"
                emphasis
                helpContent={help.modelsLoad}
                helpLabel="Load model"
                description={
                  <span className="muted text-[0.78rem] leading-relaxed text-foreground/72">
                    Debounced <code>lms load --estimate-only</code> fills GPU + target context when parsers match. HF min/max from <code>config.json</code>; max tightens if estimate shows smaller compiled <code>n_ctx</code>. Sampling after load lives in LM Studio Inference.
                  </span>
                }
              >
                {!!cfg?.recentModelKeys?.length && (
                  <div className="mb-6 min-w-0">
                    <p className="mb-2 text-[0.62rem] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      Recent keys
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {cfg.recentModelKeys.map((k) => (
                        <button
                          key={k}
                          type="button"
                          className="segment text-[0.78rem]"
                          onClick={() =>
                            setLoadForm((f) => ({ ...f, modelKey: k }))
                          }
                        >
                          {k.length > 42
                            ? `${k.slice(0, 20)}…${k.slice(-14)}`
                            : k}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid gap-2">
                  <label>
                    Model key
                    <input
                      value={loadForm.modelKey}
                      onChange={(e) =>
                        setLoadForm((f) => ({
                          ...f,
                          modelKey: e.target.value,
                        }))
                      }
                      placeholder="publisher/model-id or absolute path"
                    />
                  </label>
                  <label>
                    GPU offload (off | max | 0–1)
                    <input
                      value={loadForm.gpu}
                      onChange={(e) =>
                        setLoadForm((f) => ({ ...f, gpu: e.target.value }))
                      }
                      placeholder="max"
                    />
                  </label>
                  <TonedPanel className="space-y-3">
                    <p className="mb-0 text-xs font-semibold uppercase tracking-wide text-foreground/70">
                      Context (tokens)
                    </p>
                    {resolvedLoadRepo && loadCtxBounds && (
                      <p className="m-0 text-[0.72rem] text-foreground/72">
                        HF <code className="text-[0.7rem]">{resolvedLoadRepo}</code>:{" "}
                        {loadCtxBounds.min.toLocaleString()}–{loadCtxBounds.max.toLocaleString()} tok from config; form <strong>max</strong> can be lower after estimate.
                      </p>
                    )}
                    {resolvedLoadRepo && loadCtxBoundsErr && (
                      <p className="m-0 text-[0.72rem] text-amber-700 dark:text-amber-400">
                        HF context lookup: {loadCtxBoundsErr}
                      </p>
                    )}
                    <div className="grid gap-2 sm:grid-cols-3">
                      <label className="text-sm">
                        Min
                        <input
                          value={loadForm.contextMin}
                          onChange={(e) =>
                            setLoadForm((f) => ({
                              ...f,
                              contextMin: e.target.value,
                            }))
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
                            setLoadForm((f) => ({
                              ...f,
                              contextLength: e.target.value,
                            }))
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
                            setLoadForm((f) => ({
                              ...f,
                              contextMax: e.target.value,
                            }))
                          }
                          placeholder="131072"
                          className="mt-1 w-full"
                        />
                      </label>
                    </div>
                  </TonedPanel>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label>
                      Parallel predictions
                      <input
                        value={loadForm.parallel}
                        onChange={(e) =>
                          setLoadForm((f) => ({
                            ...f,
                            parallel: e.target.value,
                          }))
                        }
                        placeholder="1"
                      />
                    </label>
                    <label>
                      TTL seconds
                      <input
                        value={loadForm.ttl}
                        onChange={(e) =>
                          setLoadForm((f) => ({ ...f, ttl: e.target.value }))
                        }
                      />
                    </label>
                  </div>
                  <label>
                    API identifier
                    <input
                      value={loadForm.identifier}
                      onChange={(e) =>
                        setLoadForm((f) => ({
                          ...f,
                          identifier: e.target.value,
                        }))
                      }
                    />
                  </label>
                  <label className="row gap-2">
                    <input
                      type="checkbox"
                      checked={loadForm.estimateOnly}
                      onChange={(e) =>
                        setLoadForm((f) => ({
                          ...f,
                          estimateOnly: e.target.checked,
                        }))
                      }
                      style={{ width: "auto" }}
                    />
                    Estimate only
                  </label>
                  <div className="row flex-wrap gap-2">
                    <button
                      type="button"
                      className="primary"
                      onClick={() => void doLoad()}
                    >
                      Load
                    </button>
                    <button type="button" onClick={() => void estimate()}>
                      Estimate
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void fillCapsFromEstimate({ announce: true })
                      }
                    >
                      Fill from estimate
                    </button>
                    <button
                      type="button"
                      onClick={() => void saveLoadDefaults()}
                    >
                      Save as defaults
                    </button>
                  </div>
                </div>

                <details className="models-hub-raw-details mt-8 rounded-xl border border-border/40 bg-muted/[0.04]">
                  <summary className="cursor-pointer select-none list-none px-4 py-3 font-mono text-[0.72rem] font-semibold text-foreground/80 marker:content-none [&::-webkit-details-marker]:hidden">
                    Raw inventory
                    <span className="ml-2 font-sans text-[0.65rem] font-normal text-muted-foreground">
                      ({(rawJsonBytes / 1024).toFixed(1)} KB JSON)
                    </span>
                  </summary>
                  <pre className="log mx-3 mb-3 max-h-[min(60vh,520px)] overflow-auto rounded-lg border border-border/35 bg-background/80 p-3 font-mono text-[0.72rem] leading-relaxed">
                    {pretty}
                  </pre>
                </details>
              </PageSection>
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
