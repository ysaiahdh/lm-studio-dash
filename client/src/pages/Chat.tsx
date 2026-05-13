import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { apiFetch, authHeaders } from "../lib/api";
import { toErrMessage } from "../lib/errors";
import { formatChartAxisTime } from "../lib/format";
import { fetchLmsCatalogAndPs, loadedKeysFromLsPs } from "../lib/lmsLsPs";
import { canonicalLoadedKey } from "../lib/resolveLmsModelKey";
import { PanelHelp } from "../components/PanelHelp";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

type ChatLine = { role: "user" | "assistant" | "system"; content: string };

type TurnMetric = {
  prompt_tokens: number;
  completion_tokens: number;
  tps: number | null;
  /** From `usage.prompt_tokens_details.cached_tokens` when LM Studio sends it. */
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
    const t = delta?.content;
    return typeof t === "string" ? t : null;
  } catch {
    return null;
  }
}

function readUsageNum(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function extractPromptCachedTokensFromUsage(
  usageRaw: Record<string, unknown>,
): number | null {
  const details =
    usageRaw.prompt_tokens_details ?? usageRaw.promptTokensDetails;
  if (!details || typeof details !== "object") return null;
  const d = details as Record<string, unknown>;
  const v =
    (typeof d.cached_tokens === "number" ? d.cached_tokens : null) ??
    (typeof d.cachedTokens === "number" ? d.cachedTokens : null);
  if (typeof v !== "number" || !Number.isFinite(v) || v < 0) return null;
  return Math.floor(v);
}

function extractTpsFromOpenAiStyleChunk(
  chunk: Record<string, unknown>,
): number | null {
  const tryRec = (rec: Record<string, unknown>): number | null => {
    const keys = [
      "tokens_per_second",
      "tokensPerSecond",
      "predicted_tokens_per_second",
      "predictedTokensPerSecond",
      "generation_tokens_per_second",
      "throughput_tokens_per_second",
      "tps",
    ];
    for (const k of keys) {
      const v = readUsageNum(rec[k]);
      if (v != null && v >= 0) return v;
    }
    return null;
  };
  const fromStats = tryRec((chunk.stats ?? {}) as Record<string, unknown>);
  if (fromStats != null) return fromStats;
  const usage = chunk.usage;
  if (usage && typeof usage === "object") {
    const u = tryRec(usage as Record<string, unknown>);
    if (u != null) return u;
  }
  return null;
}

function parseUsage(payload: string): TurnMetric | null {
  if (!payload || payload === "[DONE]") return null;
  try {
    const j = JSON.parse(payload) as Record<string, unknown>;
    const usage = j.usage as Record<string, unknown> | undefined;
    if (!usage || typeof usage !== "object") return null;

    const pick = (snake: string, camel: string) =>
      readUsageNum(usage[snake]) ?? readUsageNum(usage[camel]);

    const pt = pick("prompt_tokens", "promptTokens") ?? 0;
    let ct = pick("completion_tokens", "completionTokens");
    const total = pick("total_tokens", "totalTokens");
    if (ct == null && total != null) {
      ct = Math.max(0, total - pt);
    }
    if (ct == null) return null;

    const tps = extractTpsFromOpenAiStyleChunk(j);
    const prompt_cached_tokens =
      extractPromptCachedTokensFromUsage(usage) ??
      readUsageNum(usage.prompt_cached_tokens) ??
      readUsageNum(usage.promptCachedTokens);

    return {
      prompt_tokens: pt,
      completion_tokens: ct,
      tps,
      prompt_cached_tokens:
        prompt_cached_tokens != null && prompt_cached_tokens > 0
          ? prompt_cached_tokens
          : null,
    };
  } catch {
    return null;
  }
}

function formatMsDur(ms: number | null | undefined): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

async function consumeSseDataLines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onPayload: (payload: string) => void,
): Promise<void> {
  const dec = new TextDecoder();
  let carry = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    carry += dec.decode(value, { stream: true });
    const parts = carry.split("\n");
    carry = parts.pop() ?? "";
    for (const line of parts) {
      if (line.startsWith("data: ")) onPayload(line.slice(6).trim());
    }
  }
  if (carry.startsWith("data: ")) onPayload(carry.slice(6).trim());
}

function StatRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-2 border-b border-border/50 py-2 text-sm last:border-b-0 last:pb-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="shrink-0 font-mono text-xs font-medium tabular-nums sm:text-sm">
        {value}
      </span>
    </div>
  );
}

type ChatSessionRow = {
  kind: "thread" | "lm" | "proxy";
  id: string;
  last_ts: number;
  turn_count: number;
  model: string | null;
};

type ChatTurnSnapshot = {
  id: number;
  ts: number;
  model: string | null;
  messages_json: string;
  assistant_text: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tps: number | null;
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

/** Each snapshot stores the full `messages` array sent for that turn; use the latest row only to avoid duplicates. */
function transcriptFromTurnSnapshots(turns: ChatTurnSnapshot[]): ChatLine[] {
  if (!turns.length) return [];
  const last = turns[turns.length - 1];
  const out: ChatLine[] = [];
  try {
    const raw = JSON.parse(last.messages_json) as unknown;
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (!item || typeof item !== "object") continue;
        const o = item as { role?: unknown; content?: unknown };
        const role = o.role;
        const content = typeof o.content === "string" ? o.content : "";
        if (role === "user" || role === "assistant" || role === "system") {
          out.push({ role, content });
        }
      }
    }
  } catch {
    /* skip malformed */
  }
  out.push({
    role: "assistant",
    content:
      typeof last.assistant_text === "string" ? last.assistant_text : "",
  });
  return out;
}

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
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  /** Coalesce token deltas to at most one React commit per animation frame. */
  const streamFlushRaf = useRef<number | null>(null);
  const streamPendingRef = useRef("");

  const refreshModels = useCallback(async () => {
    setErr(null);
    try {
      const { ls, ps } = await fetchLmsCatalogAndPs();
      const keys = loadedKeysFromLsPs(ls, ps);
      setLoadedKeys(keys);
      setModel((prev) => {
        if (!keys.length) return "";
        const c = prev.trim() ? canonicalLoadedKey(prev, ls) : "";
        if (c && keys.includes(c)) return c;
        return keys[0] ?? "";
      });
    } catch (e) {
      setErr(toErrMessage(e));
    }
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
    return {
      turns: turns.length,
      prompt_tokens: pt,
      completion_tokens: ct,
      avgTps: tpsN ? tpsSum / tpsN : null,
      lastTps: last?.tps ?? null,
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
      sessionDetail.completions.map((c) => ({
        prompt_tokens: c.prompt_tokens ?? 0,
        completion_tokens: c.completion_tokens ?? 0,
        tps: c.tps ?? null,
        prompt_cached_tokens: c.prompt_cached_tokens ?? null,
        time_to_first_token_ms: c.time_to_first_token_ms ?? null,
        stream_elapsed_ms: c.stream_elapsed_ms ?? null,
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
        const usage = parseUsage(payload);
        if (usage)
          sseAcc.turnUsage = {
            ...usage,
            tps: usage.tps ?? sseAcc.lastStreamTps ?? null,
          };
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
          merged.completion_tokens > 0
        ) {
          const sec = streamWallMs / 1000;
          if (sec >= 0.05) {
            merged = { ...merged, tps: merged.completion_tokens / sec };
          }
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
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-border/35 bg-muted/10 px-3 py-2.5 sm:px-4">
          <div className="min-w-0 w-full max-w-full space-y-0.5">
            <h2 className="font-display text-base font-semibold tracking-tight">
              Chat
            </h2>
            <p className="w-full text-pretty text-xs leading-relaxed text-muted-foreground sm:text-sm">
              OpenAI-compatible chat through this app. Token counts, TPS, prompt
              cache hits (when LM reports them), and time-to-first-token below
              apply to this thread only (
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.65rem]">
                {conversationId.slice(0, 8)}…
              </code>
              ), not the Activity page totals.
            </p>
          </div>
          <PanelHelp
            label="About chat"
            content={{
              purpose:
                "Proxy to a loaded model with streaming replies. Metrics here are per conversation thread: tokens, TPS, prompt-cache hits when reported, and TTFT / stream wall time.",
              dataSource:
                "OpenAI-compatible SSE from LM Studio; usage on the final chunk when present. TTFT is measured client-side to the first assistant token.",
              underTheHood: [
                "`POST /api/lm/chat-stream` forwards to LM with `stream_options.include_usage` when supported.",
                "Rows use path `/dashboard/chat` and this thread’s `conversation_id`.",
                "Time-to-first-token is measured in the browser (first non-empty assistant delta vs stream start); Activity uses the same value persisted from the server.",
                "`prompt_tokens_details.cached_tokens` is shown when the final usage chunk includes it (often absent in LM Studio).",
                "`GET /api/chat/sessions` lists dashboard transcript threads, LM `lm_studio_session_id` groups (including proxy fallback ids), and proxy-only `conversation_id` threads.",
                "`GET /api/chat/session` returns transcript turns (dashboard) or completion rows (proxy / external clients).",
              ],
            }}
          />
        </header>

        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden lg:flex-row lg:items-stretch">
          <aside className="flex min-h-0 w-full shrink-0 flex-col border-b border-border/35 bg-muted/5 lg:w-[17.5rem] lg:border-b-0 lg:border-r">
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
                {sessionsPending ? "…" : "Refresh"}
              </Button>
            </div>
            <div className="min-h-0 max-h-[28vh] flex-1 overflow-y-auto p-2 lg:max-h-none lg:flex-[0.85]">
              {sessions.length === 0 && !sessionsPending ? (
                <p className="px-1 py-4 text-center text-xs text-muted-foreground">
                  No recorded sessions yet.
                </p>
              ) : (
                <div className="flex flex-col gap-1">
                  {sessions.map((s) => {
                    const sel =
                      selectedSession?.kind === s.kind &&
                      selectedSession?.id === s.id;
                    return (
                      <button
                        key={`${s.kind}:${s.id}`}
                        type="button"
                        className={cn(
                          "rounded-md border px-2 py-2 text-left text-xs transition-colors",
                          sel
                            ? "border-primary/45 bg-primary/10"
                            : "border-transparent hover:bg-muted/45",
                        )}
                        onClick={() => setSelectedSession(s)}
                      >
                        <div className="flex items-center gap-1.5">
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
                            {s.kind === "thread" ? "App" : s.kind === "lm" ? "LM" : "Proxy"}
                          </span>
                          <span className="min-w-0 truncate text-foreground">
                            {formatChartAxisTime(s.last_ts)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-[0.65rem] text-muted-foreground">
                          {(s.model ?? "—").length > 42
                            ? `${(s.model ?? "—").slice(0, 39)}…`
                            : (s.model ?? "—")}{" "}
                          · {s.turn_count}{" "}
                          {s.kind === "thread" ? "turns" : "calls"}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            <Separator className="shrink-0 opacity-50" />
            <div className="flex min-h-0 flex-[1.1] flex-col px-2 py-2">
              {!selectedSession ? (
                <p className="py-6 text-center text-[0.7rem] leading-snug text-muted-foreground">
                  Select a session to preview transcript or proxy traffic.
                </p>
              ) : sessionDetailPending ? (
                <p className="py-8 text-center text-xs text-muted-foreground">
                  Loading preview…
                </p>
              ) : sessionDetail ? (
                <>
                  <p className="mb-2 shrink-0 truncate font-mono text-[0.6rem] text-muted-foreground">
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
                  <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-border/30 bg-background/60 p-2">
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
                              {c.tps != null ? ` · ${c.tps.toFixed(1)} t/s` : ""}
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
                      className="mt-2 shrink-0"
                      size="sm"
                      variant="secondary"
                      disabled={!sessionDetail.turns.length}
                      onClick={resumeThreadInComposer}
                    >
                      Open in composer
                    </Button>
                  ) : selectedSession.kind === "proxy" ? (
                    <p className="mt-2 shrink-0 text-[0.65rem] leading-snug text-muted-foreground">
                      Proxy thread: read-only completion rows (no stored transcript).
                      Set{" "}
                      <code className="rounded bg-muted px-0.5">
                        X-LM-Dash-Conversation-Id
                      </code>{" "}
                      or{" "}
                      <code className="rounded bg-muted px-0.5">
                        dash_conversation_id
                      </code>{" "}
                      on each request to group multi-turn traffic here.
                    </p>
                  ) : (
                    <p className="mt-2 shrink-0 text-[0.65rem] leading-snug text-muted-foreground">
                      LM-only sessions are read-only here (no stored
                      transcript). Use the proxy path and{" "}
                      <code className="rounded bg-muted px-0.5">
                        lm_studio_session_id
                      </code>{" "}
                      to correlate.
                    </p>
                  )}
                </>
              ) : null}
            </div>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:flex-row md:items-stretch">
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
                  Refresh
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={startFresh}
                >
                  New chat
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

          <aside className="flex w-full shrink-0 flex-col border-t border-border/35 bg-muted/10 px-3 py-3 sm:px-4 md:w-[14.5rem] md:border-l md:border-t-0 lg:w-[15.5rem]">
            <p className="mb-1 text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
              This conversation
            </p>
            <p className="mb-3 text-[0.7rem] text-muted-foreground">
              From completion usage and timing for the current composer thread
              (cache when LM includes{" "}
              <code className="rounded bg-muted px-0.5 font-mono text-[0.65rem]">
                cached_tokens
              </code>
              ).
            </p>
            <div className="rounded-lg border border-border/40 bg-background/90 px-2.5 py-0.5">
              <StatRow label="Assistant turns" value={sessionAgg.turns} />
              <StatRow
                label="Prompt Σ"
                value={sessionAgg.prompt_tokens.toLocaleString()}
              />
              <StatRow
                label="Completion Σ"
                value={sessionAgg.completion_tokens.toLocaleString()}
              />
              <StatRow
                label="Prompt cache Σ"
                value={
                  sessionAgg.sumCached > 0
                    ? `${sessionAgg.sumCached.toLocaleString()} tok`
                    : "—"
                }
              />
              <StatRow
                label="Last TTFT"
                value={formatMsDur(sessionAgg.lastTtft)}
              />
              <StatRow
                label="Avg TTFT"
                value={
                  sessionAgg.turns > 0 && sessionAgg.avgTtft != null
                    ? formatMsDur(sessionAgg.avgTtft)
                    : "—"
                }
              />
              <StatRow
                label="Last stream"
                value={
                  sessionAgg.lastStreamMs != null
                    ? `${(sessionAgg.lastStreamMs / 1000).toFixed(1)} s wall`
                    : "—"
                }
              />
              <StatRow
                label="Last TPS"
                value={
                  sessionAgg.lastTps != null
                    ? sessionAgg.lastTps.toFixed(1)
                    : "—"
                }
              />
              <StatRow
                label="Avg TPS"
                value={
                  sessionAgg.avgTps != null ? sessionAgg.avgTps.toFixed(1) : "—"
                }
              />
            </div>
            <Separator className="my-3 opacity-60" />
            <p className="text-[0.7rem] leading-snug text-muted-foreground">
              Last turn: {sessionAgg.lastPrompt ?? "—"} in /{" "}
              {sessionAgg.lastCompletion ?? "—"} out
              {sessionAgg.lastCached != null ? (
                <>
                  {" "}
                  · cache{" "}
                  <span className="tabular-nums">
                    {sessionAgg.lastCached.toLocaleString()}
                  </span>{" "}
                  tok
                </>
              ) : null}
            </p>
          </aside>
          </div>
        </div>
      </section>
    </div>
  );
}
