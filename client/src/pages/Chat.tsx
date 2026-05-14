import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import { Link } from "react-router-dom";
import { apiFetch, authHeaders } from "../lib/api";
import { toErrMessage } from "../lib/errors";
import { formatChartAxisTime } from "../lib/format";
import { fetchLmsCatalogAndPs, loadedKeysFromLsPs } from "../lib/lmsLsPs";
import { canonicalLoadedKey } from "../lib/resolveLmsModelKey";
import { parseTurnMetricFromOpenAiSseChunk } from "../lib/openAiChatTurnMetric";
import {
  extractPromptCachedTokensFromChunkSurface,
  extractTpsFromOpenAiStyleChunk,
} from "../lib/openAiStreamMetrics";
import { appendUtf8ChunkEmitCompleteLines, type SseUtf8LineBuffer } from "../lib/sseUtf8LineAccumulator";
import { PanelHelp } from "../components/PanelHelp";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { transcriptFromTurnSnapshots, type ChatLine } from "../lib/chatTranscriptFromSnapshots.js";

type TurnMetric = {
  prompt_tokens: number;
  completion_tokens: number;
  tps: number | null;
  /** From `usage` / `stats` on SSE chunks; merged across chunks when LM drops cache on the final usage. */
  prompt_cached_tokens?: number | null;
  /** Wall ms from stream start to first assistant delta (client-measured). */
  time_to_first_token_ms?: number | null;
  /** Wall ms for the full stream (client-measured). */
  stream_elapsed_ms?: number | null;
};

function newConversationId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `conv-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function parseDeltaContent(payload: string): string | null {
  if (!payload || payload === "[DONE]") return null;
  try {
    const j = JSON.parse(payload) as Record<string, unknown>;
    const choices = j.choices as unknown[] | undefined;
    const c0 = choices?.[0] as Record<string, unknown> | undefined;
    const delta = c0?.delta as Record<string, unknown> | undefined;
    if (!delta) return null;
    const t = delta.content;
    if (typeof t === "string" && t.length > 0) return t;
    if (Array.isArray(t)) {
      for (const part of t) {
        if (part && typeof part === "object") {
          const tx = (part as Record<string, unknown>).text;
          if (typeof tx === "string" && tx.length > 0) return tx;
        }
      }
    }
    const rc = delta.reasoning_content;
    if (typeof rc === "string" && rc.length > 0) return rc;
    return null;
  } catch {
    return null;
  }
}

function mergePromptCached(
  prev: number | null | undefined,
  next: number | null | undefined,
): number | null {
  const n = next != null && next > 0 ? next : null;
  const p = prev != null && prev > 0 ? prev : null;
  return n ?? p ?? null;
}

function mergeTurnUsage(prev: TurnMetric, next: TurnMetric): TurnMetric {
  return {
    ...next,
    prompt_cached_tokens: mergePromptCached(
      prev.prompt_cached_tokens,
      next.prompt_cached_tokens,
    ),
    tps: next.tps ?? prev.tps ?? null,
  };
}

function formatMsDur(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

function formatStreamWall(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1) return "<1 ms";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/** Match default server `CHAT_STREAM_SSE_LINE_CARRY_MAX_CHARS` to bound browser memory. */
const CHAT_CLIENT_SSE_LINE_CARRY_MAX = 262_144;

async function consumeSseDataLines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onPayload: (payload: string) => void,
): Promise<void> {
  const dec = new TextDecoder();
  const buf: SseUtf8LineBuffer = { carry: "" };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunkUtf8 = dec.decode(value, { stream: true });
    appendUtf8ChunkEmitCompleteLines(buf, chunkUtf8, CHAT_CLIENT_SSE_LINE_CARRY_MAX, (line) => {
      if (line.startsWith("data: ")) onPayload(line.slice(6).trim());
    });
  }
  if (buf.carry.startsWith("data: ")) onPayload(buf.carry.slice(6).trim());
}

function MetricCell({
  label,
  value,
  wide,
}: {
  label: string;
  value: ReactNode;
  wide?: boolean;
}) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-md border border-border/25 bg-muted/20 px-2 py-1.5",
        wide && "col-span-2",
      )}
    >
      <p className="text-[0.6rem] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </p>
      <p className="mt-0.5 truncate font-mono text-[0.75rem] font-medium tabular-nums text-foreground sm:text-sm">
        {value}
      </p>
    </div>
  );
}

type SessionAgg = {
  turns: number;
  prompt_tokens: number;
  completion_tokens: number;
  avgTps: number | null;
  lastTps: number | null;
  lastPrompt: number | null;
  lastCompletion: number | null;
  sumCached: number;
  lastCached: number | null;
  avgTtft: number | null;
  lastTtft: number | null;
  lastStreamMs: number | null;
};

function ThreadMetricsGrid({
  sessionAgg,
  showHeading = true,
}: {
  sessionAgg: SessionAgg;
  showHeading?: boolean;
}) {
  return (
    <>
      {showHeading ? (
        <p className="mb-2 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
          Live thread metrics
        </p>
      ) : null}
      <div className="grid grid-cols-2 gap-1.5">
        <MetricCell label="Turns" value={sessionAgg.turns} />
        <MetricCell
          label="Σ prompt tok"
          value={sessionAgg.prompt_tokens.toLocaleString()}
        />
        <MetricCell
          label="Σ completion tok"
          value={sessionAgg.completion_tokens.toLocaleString()}
        />
        <MetricCell
          label="Σ prompt cache"
          value={
            sessionAgg.sumCached > 0
              ? `${sessionAgg.sumCached.toLocaleString()} tok`
              : "—"
          }
        />
        <MetricCell
          label="Last turn in"
          value={
            sessionAgg.lastPrompt != null
              ? sessionAgg.lastPrompt.toLocaleString()
              : "—"
          }
        />
        <MetricCell
          label="Last turn out"
          value={
            sessionAgg.lastCompletion != null
              ? sessionAgg.lastCompletion.toLocaleString()
              : "—"
          }
        />
        <MetricCell
          label="Last turn cache"
          value={
            sessionAgg.lastCached != null
              ? `${sessionAgg.lastCached.toLocaleString()} tok`
              : "—"
          }
        />
        <MetricCell label="Last TTFT" value={formatMsDur(sessionAgg.lastTtft)} />
        <MetricCell
          label="Avg TTFT"
          value={
            sessionAgg.turns > 0 && sessionAgg.avgTtft != null
              ? formatMsDur(sessionAgg.avgTtft)
              : "—"
          }
        />
        <MetricCell
          label="Last stream wall"
          value={formatStreamWall(sessionAgg.lastStreamMs)}
        />
        <MetricCell
          label="Last TPS"
          value={
            sessionAgg.lastTps != null ? sessionAgg.lastTps.toFixed(1) : "—"
          }
        />
        <MetricCell
          label="Avg TPS"
          value={sessionAgg.avgTps != null ? sessionAgg.avgTps.toFixed(1) : "—"}
        />
      </div>
      <p className="mt-2.5 text-[0.65rem] leading-snug text-muted-foreground">
        Usage + client TTFT from SSE when present. Prompt cache scans root /{" "}
        <code className="rounded bg-muted/80 px-0.5 font-mono text-[0.6rem]">choices[0]</code> / nested{" "}
        <code className="rounded bg-muted/80 px-0.5 font-mono text-[0.6rem]">response</code> for{" "}
        <code className="rounded bg-muted/80 px-0.5 font-mono text-[0.6rem]">
          usage.prompt_tokens_details.cached_tokens
        </code>
        ,{" "}
        <code className="rounded bg-muted/80 px-0.5 font-mono text-[0.6rem]">
          usage.input_tokens_details.cached_tokens
        </code>
        , flat cache fields, and <code className="rounded bg-muted/80 px-0.5 font-mono text-[0.6rem]">stats.*</code>{" "}
        some LMs emit; max is taken per chunk if multiple surfaces disagree. Values are merged across chunks if the final usage omits cache.
      </p>
    </>
  );
}

type ChatSessionRow = {
  kind: "thread" | "lm" | "proxy";
  id: string;
  last_ts: number;
  turn_count: number;
  model: string | null;
};

function sessionRowKey(s: ChatSessionRow): string {
  return `${s.kind}:${s.id}`;
}

type ChatTurnSnapshot = {
  id: number;
  ts: number;
  model: string | null;
  messages_json: string;
  assistant_text: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tps: number | null;
  prompt_cached_tokens?: number | null;
};

type ChatCompletionRow = {
  id: number;
  ts: number;
  model: string | null;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tps: number | null;
  path: string | null;
  conversation_id?: string | null;
  lm_studio_session_id?: string | null;
  stream_elapsed_ms?: number | null;
  time_to_first_token_ms?: number | null;
  prompt_cached_tokens?: number | null;
};

type ChatSessionDetail = {
  kind: "thread" | "lm" | "proxy";
  id: string;
  turns: ChatTurnSnapshot[];
  completions: ChatCompletionRow[];
};

function messageBubbleClass(role: ChatLine["role"]) {
  return cn(
    "max-w-[min(100%,42rem)] rounded-lg px-3 py-2 text-sm leading-relaxed",
    role === "user"
      ? "ml-auto bg-primary text-primary-foreground"
      : role === "system"
        ? "mx-auto max-w-[min(100%,36rem)] border border-dashed border-border/60 bg-muted/25 text-muted-foreground"
        : "mr-auto border border-border bg-background",
  );
}

export default function Chat() {
  const [conversationId, setConversationId] = useState(() => newConversationId());
  const [model, setModel] = useState("");
  const [loadedKeys, setLoadedKeys] = useState<string[]>([]);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [maxTokens, setMaxTokens] = useState(512);
  const [turns, setTurns] = useState<TurnMetric[]>([]);
  const [sessions, setSessions] = useState<ChatSessionRow[]>([]);
  const [sessionsPending, setSessionsPending] = useState(false);
  const [selectedSession, setSelectedSession] = useState<ChatSessionRow | null>(
    null,
  );
  const [sessionDetail, setSessionDetail] = useState<ChatSessionDetail | null>(
    null,
  );
  const [sessionDetailPending, setSessionDetailPending] = useState(false);
  const [metricsSheetOpen, setMetricsSheetOpen] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  /** Coalesce token deltas to at most one React commit per animation frame. */
  const streamFlushRaf = useRef<number | null>(null);
  const streamPendingRef = useRef("");

  const refreshModels = useCallback(async () => {
    setErr(null);
    const { ls, ps, lsError, psError } = await fetchLmsCatalogAndPs();
    const keys = loadedKeysFromLsPs(ls, ps);
    setLoadedKeys(keys);
    setModel((prev) => {
      if (!keys.length) return "";
      const c = prev.trim() ? canonicalLoadedKey(prev, ls) : "";
      if (c && keys.includes(c)) return c;
      return keys[0] ?? "";
    });
    const parts = [lsError, psError].filter(Boolean);
    if (parts.length) setErr(parts.join("\n\n"));
  }, []);

  useEffect(() => {
    void refreshModels();
  }, [refreshModels]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [lines.length, streaming]);

  const sessionAgg = useMemo(() => {
    let pt = 0;
    let ct = 0;
    let tpsSum = 0;
    let tpsN = 0;
    let cachedSum = 0;
    let ttftSum = 0;
    let ttftN = 0;
    for (const t of turns) {
      pt += t.prompt_tokens;
      ct += t.completion_tokens;
      if (t.tps != null) {
        tpsSum += t.tps;
        tpsN += 1;
      }
      const pc = t.prompt_cached_tokens;
      if (pc != null && pc > 0) cachedSum += pc;
      const tt = t.time_to_first_token_ms;
      if (tt != null && Number.isFinite(tt) && tt >= 0) {
        ttftSum += tt;
        ttftN += 1;
      }
    }
    const last = turns[turns.length - 1];
    const lastTpsFromWall =
      last &&
      last.completion_tokens > 0 &&
      last.stream_elapsed_ms != null &&
      Number.isFinite(last.stream_elapsed_ms) &&
      last.stream_elapsed_ms >= 0
        ? last.completion_tokens /
          (Math.max(last.stream_elapsed_ms, 1) / 1000)
        : null;
    return {
      turns: turns.length,
      prompt_tokens: pt,
      completion_tokens: ct,
      avgTps: tpsN ? tpsSum / tpsN : null,
      lastTps:
        last?.tps != null && Number.isFinite(last.tps)
          ? last.tps
          : lastTpsFromWall != null && Number.isFinite(lastTpsFromWall)
            ? lastTpsFromWall
            : null,
      lastPrompt: last?.prompt_tokens ?? null,
      lastCompletion: last?.completion_tokens ?? null,
      sumCached: cachedSum,
      lastCached:
        last?.prompt_cached_tokens != null && last.prompt_cached_tokens > 0
          ? last.prompt_cached_tokens
          : null,
      avgTtft: ttftN ? ttftSum / ttftN : null,
      lastTtft: last?.time_to_first_token_ms ?? null,
      lastStreamMs: last?.stream_elapsed_ms ?? null,
    };
  }, [turns]);

  const loadSessions = useCallback(async () => {
    setSessionsPending(true);
    try {
      const r = await apiFetch<{ sessions: ChatSessionRow[] }>(
        "/api/chat/sessions?limit=100",
      );
      setSessions(r.sessions);
    } catch (e) {
      setErr(toErrMessage(e));
    } finally {
      setSessionsPending(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const loadSessionDetail = useCallback(async (row: ChatSessionRow) => {
    setSessionDetailPending(true);
    setSessionDetail(null);
    try {
      const q = new URLSearchParams({ kind: row.kind, id: row.id });
      const d = await apiFetch<ChatSessionDetail>(`/api/chat/session?${q}`);
      setSessionDetail(d);
    } catch (e) {
      setErr(toErrMessage(e));
    } finally {
      setSessionDetailPending(false);
    }
  }, []);

  useEffect(() => {
    if (!selectedSession) {
      setSessionDetail(null);
      return;
    }
    void loadSessionDetail(selectedSession);
  }, [selectedSession, loadSessionDetail]);

  const toggleSessionRow = useCallback((s: ChatSessionRow) => {
    setSelectedSession((prev) =>
      prev?.kind === s.kind && prev?.id === s.id ? null : s,
    );
  }, []);

  const resumeThreadInComposer = useCallback(() => {
    if (
      !selectedSession ||
      selectedSession.kind !== "thread" ||
      !sessionDetail
    )
      return;
    abortRef.current?.abort();
    abortRef.current = null;
    if (streamFlushRaf.current != null) {
      cancelAnimationFrame(streamFlushRaf.current);
      streamFlushRaf.current = null;
    }
    streamPendingRef.current = "";
    setConversationId(selectedSession.id);
    setLines(transcriptFromTurnSnapshots(sessionDetail.turns));
    setTurns(
      sessionDetail.turns.map((t) => ({
        prompt_tokens: t.prompt_tokens ?? 0,
        completion_tokens: t.completion_tokens ?? 0,
        tps: t.tps ?? null,
        prompt_cached_tokens:
          t.prompt_cached_tokens != null && t.prompt_cached_tokens > 0
            ? t.prompt_cached_tokens
            : null,
        time_to_first_token_ms: null,
        stream_elapsed_ms: null,
      })),
    );
    const lastModel =
      sessionDetail.turns[sessionDetail.turns.length - 1]?.model?.trim();
    if (lastModel && loadedKeys.includes(lastModel)) setModel(lastModel);
    setStreaming("");
    setDraft("");
    setErr(null);
    setBusy(false);
    setSelectedSession(null);
    setSessionDetail(null);
  }, [selectedSession, sessionDetail, loadedKeys]);

  const startFresh = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (streamFlushRaf.current != null) {
      cancelAnimationFrame(streamFlushRaf.current);
      streamFlushRaf.current = null;
    }
    streamPendingRef.current = "";
    setConversationId(newConversationId());
    setLines([]);
    setTurns([]);
    setStreaming("");
    setDraft("");
    setErr(null);
    setBusy(false);
    setSelectedSession(null);
    setSessionDetail(null);
  };

  const send = async () => {
    const text = draft.trim();
    if (!model || !text || busy) return;
    setErr(null);
    setDraft("");
    const userLine: ChatLine = { role: "user", content: text };
    const nextLines = [...lines, userLine];
    setLines(nextLines);
    setStreaming("");
    setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;
    const headers: Record<string, string> = {
      ...authHeaders(),
      "Content-Type": "application/json",
    };
    const apiMessages = nextLines.map(({ role, content }) => ({
      role,
      content,
    }));
    try {
      const res = await fetch("/api/lm/chat-stream", {
        method: "POST",
        headers,
        signal: ac.signal,
        body: JSON.stringify({
          model,
          messages: apiMessages,
          max_tokens: maxTokens,
          conversation_id: conversationId,
        }),
      });
      if (!res.ok) {
        const t = await res.text();
        let msg = t;
        try {
          const j = JSON.parse(t) as { error?: unknown };
          if (j?.error != null)
            msg =
              typeof j.error === "string" ? j.error : JSON.stringify(j.error);
        } catch {
          /* raw */
        }
        throw new Error(msg || `HTTP ${res.status}`);
      }
      if (!res.body) throw new Error("No response body");
      const streamT0 = performance.now();
      let assembled = "";
      let firstTokenAt: number | null = null;
      const sseAcc = {
        turnUsage: null as TurnMetric | null,
        lastStreamTps: null as number | null,
        pendingCache: null as number | null,
      };
      streamPendingRef.current = "";
      if (streamFlushRaf.current != null) {
        cancelAnimationFrame(streamFlushRaf.current);
        streamFlushRaf.current = null;
      }
      await consumeSseDataLines(res.body.getReader(), (payload) => {
        let chunk: Record<string, unknown> | null = null;
        try {
          if (payload && payload !== "[DONE]") {
            chunk = JSON.parse(payload) as Record<string, unknown>;
          }
        } catch {
          chunk = null;
        }
        if (chunk) {
          const t = extractTpsFromOpenAiStyleChunk(chunk);
          if (t != null) sseAcc.lastStreamTps = t;
          const usage = parseTurnMetricFromOpenAiSseChunk(chunk);
          if (usage) {
            const mergedTps = usage.tps ?? sseAcc.lastStreamTps ?? null;
            const mergedCache =
              usage.prompt_cached_tokens != null && usage.prompt_cached_tokens > 0
                ? usage.prompt_cached_tokens
                : sseAcc.pendingCache;
            sseAcc.pendingCache = null;
            const u: TurnMetric = {
              ...usage,
              tps: mergedTps,
              prompt_cached_tokens: mergedCache,
            };
            sseAcc.turnUsage = sseAcc.turnUsage
              ? mergeTurnUsage(sseAcc.turnUsage, u)
              : u;
          } else {
            const oc = extractPromptCachedTokensFromChunkSurface(chunk);
            if (oc != null && oc > 0) {
              if (sseAcc.turnUsage) {
                sseAcc.turnUsage = {
                  ...sseAcc.turnUsage,
                  prompt_cached_tokens: mergePromptCached(
                    sseAcc.turnUsage.prompt_cached_tokens,
                    oc,
                  ),
                };
              } else {
                sseAcc.pendingCache = mergePromptCached(sseAcc.pendingCache, oc);
              }
            }
          }
        }
        const piece = parseDeltaContent(payload);
        if (piece) {
          if (firstTokenAt == null && piece.length > 0) {
            firstTokenAt = performance.now();
          }
          assembled += piece;
          streamPendingRef.current = assembled;
          if (streamFlushRaf.current == null) {
            streamFlushRaf.current = requestAnimationFrame(() => {
              streamFlushRaf.current = null;
              setStreaming(streamPendingRef.current);
            });
          }
        }
      });
      if (streamFlushRaf.current != null) {
        cancelAnimationFrame(streamFlushRaf.current);
        streamFlushRaf.current = null;
      }
      setLines((prev) => [...prev, { role: "assistant", content: assembled }]);
      setStreaming("");
      const u = sseAcc.turnUsage;
      const lastStreamTps = sseAcc.lastStreamTps;
      const streamWallMs = performance.now() - streamT0;
      if (u) {
        let merged: TurnMetric = {
          ...u,
          tps:
            u.tps != null && Number.isFinite(u.tps)
              ? u.tps
              : lastStreamTps != null && Number.isFinite(lastStreamTps)
                ? lastStreamTps
                : null,
          stream_elapsed_ms: streamWallMs,
          time_to_first_token_ms:
            firstTokenAt != null ? firstTokenAt - streamT0 : null,
        };
        if (
          (merged.tps == null || !Number.isFinite(merged.tps)) &&
          merged.completion_tokens > 0 &&
          streamWallMs >= 0
        ) {
          const sec = Math.max(streamWallMs, 1) / 1000;
          merged = {
            ...merged,
            tps: merged.completion_tokens / sec,
          };
        }
        setTurns((prev) => [...prev, merged]);
      }
      void loadSessions();
    } catch (e) {
      if (streamFlushRaf.current != null) {
        cancelAnimationFrame(streamFlushRaf.current);
        streamFlushRaf.current = null;
      }
      streamPendingRef.current = "";
      if (e instanceof Error && e.name === "AbortError") {
        setStreaming("");
        return;
      }
      const msg = toErrMessage(e);
      setErr(msg);
      setLines((prev) => prev.slice(0, -1));
      setStreaming("");
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const displayLines: ChatLine[] =
    streaming.length > 0
      ? [...lines, { role: "assistant", content: streaming }]
      : lines;

  const threadPreviewLines = useMemo(() => {
    if (
      !sessionDetail ||
      selectedSession?.kind !== "thread" ||
      !sessionDetail.turns.length
    )
      return [];
    return transcriptFromTurnSnapshots(sessionDetail.turns);
  }, [sessionDetail, selectedSession?.kind]);

  return (
    <div className="flex h-full min-h-0 w-full min-w-0 flex-1 flex-col px-3 py-2 sm:px-4 sm:py-3">
      <section
        className={cn(
          "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/45 bg-background text-foreground shadow-none",
        )}
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-border/35 bg-gradient-to-br from-muted/25 via-background to-muted/10 px-3 py-2.5 sm:px-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <p className="font-display text-[0.6rem] font-bold uppercase tracking-[0.18em] text-muted-foreground">
                Composer
              </p>
              <h2 className="font-display text-base font-semibold tracking-tight text-foreground">
                Chat
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="whitespace-nowrap">Thread</span>
              <code
                className="max-w-[min(100%,20rem)] truncate rounded-md border border-border/40 bg-muted/30 px-1.5 py-0.5 font-mono text-[0.65rem] text-foreground"
                title={conversationId}
              >
                {conversationId}
              </code>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 px-2 text-[0.65rem] text-muted-foreground hover:text-foreground"
                onClick={() => void navigator.clipboard.writeText(conversationId)}
              >
                Copy id
              </Button>
              <span className="hidden text-border sm:inline" aria-hidden>
                ·
              </span>
              <Link
                to="/activity"
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Activity
              </Link>
              <span className="text-[0.65rem] leading-snug sm:text-xs">
                — scope there is global ingest; metrics rail = this thread only.
              </span>
            </div>
          </div>
          <PanelHelp
            label="About chat"
            content={{
              purpose:
                "Chat with a loaded model over streaming SSE. Per-turn metrics (tokens, TPS, cache, timing) are shown from the live stream; Activity completion stats use LM diagnostics log ingest.",
              dataSource:
                "OpenAI-compatible SSE from LM Studio; usage on the final chunk when present. TTFT is measured client-side to the first assistant token.",
              underTheHood: [
                "`POST /api/lm/chat-stream` forwards to LM with `stream_options.include_usage` when supported.",
                "Transcript rows are stored in `chat_turn_snapshots` when you pass `conversation_id` (token fields come from the same SSE rollup).",
                "Time-to-first-token is measured in the browser (first non-empty assistant delta vs stream start).",
                "`prompt_tokens_details` / `input_tokens_details` cached counts, flat cache fields, `stats.*`, and `choices[0].usage` when root omits cache; merged across SSE chunks when the final usage drops cache.",
                "`GET /api/chat/sessions` lists dashboard transcript threads plus LM `lm_studio_session_id` groups and external `conversation_id` threads from `lms log` completion rows.",
                "`GET /api/chat/session` returns transcript turns for app threads, or `completion_observations` rows (`ingest_channel=lms_log`) for LM / external sessions.",
              ],
            }}
          />
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row lg:items-stretch">
          <aside className="flex max-h-[min(52dvh,26rem)] min-h-0 w-full shrink-0 flex-col border-b border-border/35 bg-muted/5 lg:max-h-none lg:w-[17.5rem] lg:border-b-0 lg:border-r">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border/30 px-3 py-2">
              <p className="text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                Sessions
              </p>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 px-2 text-xs"
                disabled={sessionsPending}
                onClick={() => void loadSessions()}
              >
                {sessionsPending ? "…" : "Sync list"}
              </Button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2">
              {sessions.length === 0 && !sessionsPending ? (
                <p className="px-1 py-4 text-center text-xs text-muted-foreground">
                  No recorded sessions yet.
                </p>
              ) : (
                <div className="flex flex-col gap-1.5">
                  {sessions.map((s) => {
                    const expanded =
                      selectedSession?.kind === s.kind &&
                      selectedSession?.id === s.id;
                    return (
                      <div
                        key={sessionRowKey(s)}
                        className={cn(
                          "overflow-hidden rounded-lg border text-left transition-colors",
                          expanded
                            ? "border-primary/45 bg-primary/5"
                            : "border-border/35 bg-muted/5",
                        )}
                      >
                        <button
                          type="button"
                          className="flex w-full items-start gap-2 px-2 py-2 text-left text-xs"
                          aria-expanded={expanded}
                          onClick={() => toggleSessionRow(s)}
                        >
                          <ChevronDown
                            className={cn(
                              "mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
                              expanded && "rotate-180",
                            )}
                            aria-hidden
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={cn(
                                  "shrink-0 rounded px-1 py-0.5 font-mono text-[0.6rem] font-medium",
                                  s.kind === "thread"
                                    ? "bg-sky-500/15 text-sky-800 dark:text-sky-200"
                                    : s.kind === "lm"
                                      ? "bg-amber-500/15 text-amber-900 dark:text-amber-100"
                                      : "bg-violet-500/15 text-violet-900 dark:text-violet-100",
                                )}
                              >
                                {s.kind === "thread"
                                  ? "App"
                                  : s.kind === "lm"
                                    ? "LM"
                                    : "Proxy"}
                              </span>
                              <span className="min-w-0 truncate text-foreground">
                                {formatChartAxisTime(s.last_ts)}
                              </span>
                            </span>
                            <span className="mt-0.5 block truncate text-[0.65rem] text-muted-foreground">
                              {(s.model ?? "—").length > 42
                                ? `${(s.model ?? "—").slice(0, 39)}…`
                                : (s.model ?? "—")}{" "}
                              · {s.turn_count}{" "}
                              {s.kind === "thread" ? "turns" : "calls"}
                            </span>
                          </span>
                        </button>
                        {expanded ? (
                          <div className="border-t border-border/30 bg-background/70 px-2 pb-2 pt-1.5">
                            {sessionDetailPending ? (
                              <p className="py-4 text-center text-xs text-muted-foreground">
                                Loading preview…
                              </p>
                            ) : sessionDetail &&
                              selectedSession?.kind === s.kind &&
                              selectedSession?.id === s.id ? (
                              <>
                                <p className="mb-2 truncate font-mono text-[0.6rem] text-muted-foreground">
                                  {selectedSession.kind === "thread"
                                    ? "thread"
                                    : selectedSession.kind === "proxy"
                                      ? "proxy thread"
                                      : "LM session"}
                                  :
                                  <span className="text-foreground">
                                    {" "}
                                    {selectedSession.id.length > 36
                                      ? `${selectedSession.id.slice(0, 33)}…`
                                      : selectedSession.id}
                                  </span>
                                </p>
                                <div className="max-h-[min(40vh,320px)] overflow-y-auto rounded-md border border-border/30 bg-background/60 p-2">
                                  {selectedSession.kind === "thread" ? (
                                    threadPreviewLines.length === 0 ? (
                                      <p className="py-4 text-center text-xs text-muted-foreground">
                                        No transcript snapshots for this thread.
                                      </p>
                                    ) : (
                                      <div className="flex flex-col gap-2">
                                        {threadPreviewLines.map((ln, i) => (
                                          <div
                                            key={`pv-${i}`}
                                            className={cn(
                                              messageBubbleClass(ln.role),
                                              "max-w-none text-[0.8rem]",
                                            )}
                                          >
                                            <div className="mb-0.5 text-[0.6rem] font-semibold uppercase tracking-wide opacity-70">
                                              {ln.role}
                                            </div>
                                            <div className="whitespace-pre-wrap break-words">
                                              {ln.content || "…"}
                                            </div>
                                          </div>
                                        ))}
                                      </div>
                                    )
                                  ) : sessionDetail.completions.length === 0 ? (
                                    <p className="py-4 text-center text-xs text-muted-foreground">
                                      {selectedSession.kind === "proxy"
                                        ? "No completions for this proxy thread id."
                                        : "No completions for this LM session id."}
                                    </p>
                                  ) : (
                                    <div className="flex flex-col gap-2">
                                      {sessionDetail.completions.map((c) => (
                                        <div
                                          key={c.id}
                                          className="rounded border border-border/40 bg-muted/10 px-2 py-1.5 text-[0.7rem] leading-snug"
                                        >
                                          <div className="font-mono text-[0.65rem] text-muted-foreground">
                                            {formatChartAxisTime(c.ts)}
                                            {c.path ? (
                                              <span className="text-foreground">
                                                {" "}
                                                · {c.path}
                                              </span>
                                            ) : null}
                                          </div>
                                          <div className="mt-0.5 truncate">
                                            {c.model ?? "—"}
                                          </div>
                                          <div className="mt-0.5 font-mono text-[0.65rem] text-muted-foreground">
                                            in {c.prompt_tokens ?? "—"} / out{" "}
                                            {c.completion_tokens ?? "—"}
                                            {c.tps != null
                                              ? ` · ${c.tps.toFixed(1)} t/s`
                                              : ""}
                                            {c.stream_elapsed_ms != null
                                              ? ` · stream ${(c.stream_elapsed_ms / 1000).toFixed(1)}s`
                                              : ""}
                                            {c.time_to_first_token_ms != null
                                              ? ` · ttft ${formatMsDur(c.time_to_first_token_ms)}`
                                              : ""}
                                            {c.prompt_cached_tokens != null &&
                                            c.prompt_cached_tokens > 0
                                              ? ` · cache ${c.prompt_cached_tokens} tok`
                                              : ""}
                                          </div>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                                {selectedSession.kind === "thread" ? (
                                  <Button
                                    type="button"
                                    className="mt-2 w-full shrink-0"
                                    size="sm"
                                    variant="secondary"
                                    disabled={!sessionDetail.turns.length}
                                    onClick={resumeThreadInComposer}
                                  >
                                    Open in composer
                                  </Button>
                                ) : selectedSession.kind === "proxy" ? (
                                  <p className="mt-2 text-[0.65rem] leading-snug text-muted-foreground">
                                    Proxy thread: read-only completion rows (no
                                    stored transcript). Set{" "}
                                    <code className="rounded bg-muted px-0.5">
                                      X-LM-Dash-Conversation-Id
                                    </code>{" "}
                                    or{" "}
                                    <code className="rounded bg-muted px-0.5">
                                      dash_conversation_id
                                    </code>{" "}
                                    on each request to group multi-turn traffic
                                    here.
                                  </p>
                                ) : (
                                  <p className="mt-2 text-[0.65rem] leading-snug text-muted-foreground">
                                    LM-only sessions are read-only here (no
                                    stored transcript). Use the proxy path and{" "}
                                    <code className="rounded bg-muted px-0.5">
                                      lm_studio_session_id
                                    </code>{" "}
                                    to correlate.
                                  </p>
                                )}
                              </>
                            ) : (
                              <p className="py-3 text-center text-xs text-muted-foreground">
                                No detail loaded.
                              </p>
                            )}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row lg:items-stretch">
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            <div className="shrink-0 space-y-2 border-b border-border/35 bg-muted/10 px-3 py-2.5 sm:px-4">
              <div className="flex flex-wrap items-end gap-2">
                <label className="flex min-w-[10rem] flex-1 flex-col gap-1 text-xs sm:text-sm">
                  <span className="text-muted-foreground">Model (loaded)</span>
                  <select
                    className={cn(
                      "h-9 w-full rounded-md border border-input bg-background px-2 text-sm",
                      !loadedKeys.length && "opacity-70",
                    )}
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                    disabled={!loadedKeys.length}
                  >
                    {!loadedKeys.length ? (
                      <option value="">No models loaded</option>
                    ) : null}
                    {loadedKeys.map((k) => (
                      <option key={k} value={k}>
                        {k.length > 64 ? `${k.slice(0, 61)}…` : k}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex w-[5.5rem] flex-col gap-1 text-xs sm:text-sm">
                  <span className="text-muted-foreground">Max tok</span>
                  <input
                    type="number"
                    min={1}
                    max={8192}
                    className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                    value={maxTokens}
                    onChange={(e) =>
                      setMaxTokens(Number(e.target.value) || 512)
                    }
                  />
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void refreshModels()}
                >
                  Reload models
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={startFresh}
                >
                  New chat
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="lg:hidden"
                  onClick={() => setMetricsSheetOpen(true)}
                >
                  Metrics
                </Button>
              </div>
              {!loadedKeys.length ? (
                <p className="text-xs text-muted-foreground sm:text-sm">
                  Load a model on the{" "}
                  <Link
                    to="/models"
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >
                    Models
                  </Link>{" "}
                  page first.
                </p>
              ) : null}
              {err ? (
                <p className="text-xs text-destructive sm:text-sm">{err}</p>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-muted/5 px-3 py-3 sm:px-4">
              <div className="flex flex-col gap-3">
                {displayLines.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No messages yet.
                  </p>
                ) : (
                  displayLines.map((ln, i) => (
                    <div key={`m-${i}`} className={messageBubbleClass(ln.role)}>
                      <div className="mb-1 text-[0.65rem] font-semibold uppercase tracking-wide opacity-70">
                        {ln.role}
                      </div>
                      <div className="whitespace-pre-wrap break-words">
                        {ln.content || "…"}
                      </div>
                    </div>
                  ))
                )}
                <div ref={bottomRef} />
              </div>
            </div>

            <div className="shrink-0 border-t border-border/35 bg-background px-3 py-3 sm:px-4">
              <div className="flex gap-2">
                <textarea
                  className="min-h-[4.5rem] flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm"
                  placeholder="Message… (Enter send, Shift+Enter newline)"
                  value={draft}
                  disabled={busy || !model}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                />
                <Button
                  type="button"
                  className="self-end shrink-0"
                  disabled={busy || !model || !draft.trim()}
                  onClick={() => void send()}
                >
                  {busy ? "…" : "Send"}
                </Button>
              </div>
            </div>
              </div>

          <aside
            className="hidden w-[18rem] shrink-0 flex-col border-l border-border/35 bg-muted/10 px-3 py-3 lg:flex"
            aria-label="Thread metrics from live stream"
          >
            <ThreadMetricsGrid sessionAgg={sessionAgg} />
          </aside>
            </div>

            <Sheet open={metricsSheetOpen} onOpenChange={setMetricsSheetOpen}>
              <SheetContent
                side="right"
                className="w-full overflow-y-auto sm:max-w-md"
              >
                <SheetHeader className="pr-8 text-left">
                  <SheetTitle className="font-display text-lg">
                    Thread metrics
                  </SheetTitle>
                  <SheetDescription>
                    Current composer thread (SSE). Activity page uses global
                    ingest — different scope.
                  </SheetDescription>
                </SheetHeader>
                <div className="mt-4">
                  <ThreadMetricsGrid sessionAgg={sessionAgg} showHeading={false} />
                </div>
              </SheetContent>
            </Sheet>
          </div>
        </div>
      </section>
    </div>
  );
}
