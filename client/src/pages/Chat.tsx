import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { apiFetch, getApiKey } from "../lib/api";
import { toErrMessage } from "../lib/errors";
import { extractLoadedModelKeys } from "../lib/psKeys";
import {
  canonicalLoadedKey,
  dedupeLoadedModelKeys,
} from "../lib/resolveLmsModelKey";
import { PanelHelp } from "../components/PanelHelp";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

type ChatLine = { role: "user" | "assistant"; content: string };

type TurnMetric = {
  prompt_tokens: number;
  completion_tokens: number;
  tps: number | null;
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

    return {
      prompt_tokens: pt,
      completion_tokens: ct,
      tps,
    };
  } catch {
    return null;
  }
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

export default function Chat() {
  const conversationIdRef = useRef(newConversationId());
  const [model, setModel] = useState("");
  const [loadedKeys, setLoadedKeys] = useState<string[]>([]);
  const [lines, setLines] = useState<ChatLine[]>([]);
  const [draft, setDraft] = useState("");
  const [streaming, setStreaming] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [maxTokens, setMaxTokens] = useState(512);
  const [turns, setTurns] = useState<TurnMetric[]>([]);
  const abortRef = useRef<AbortController | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  /** Coalesce token deltas to at most one React commit per animation frame. */
  const streamFlushRaf = useRef<number | null>(null);
  const streamPendingRef = useRef("");

  const refreshModels = useCallback(async () => {
    setErr(null);
    try {
      const [lsRes, psRes] = await Promise.all([
        apiFetch<{ data?: unknown }>("/api/lms/ls"),
        apiFetch<{ data?: unknown }>("/api/lms/ps"),
      ]);
      const ls = lsRes.data ?? lsRes;
      const ps = psRes.data ?? psRes;
      const keys = dedupeLoadedModelKeys(extractLoadedModelKeys(ps), ls);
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
    for (const t of turns) {
      pt += t.prompt_tokens;
      ct += t.completion_tokens;
      if (t.tps != null) {
        tpsSum += t.tps;
        tpsN += 1;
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
    };
  }, [turns]);

  const startFresh = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    if (streamFlushRaf.current != null) {
      cancelAnimationFrame(streamFlushRaf.current);
      streamFlushRaf.current = null;
    }
    streamPendingRef.current = "";
    conversationIdRef.current = newConversationId();
    setLines([]);
    setTurns([]);
    setStreaming("");
    setDraft("");
    setErr(null);
    setBusy(false);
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
      "Content-Type": "application/json",
    };
    const key = getApiKey();
    if (key) headers["X-API-Key"] = key;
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
          conversation_id: conversationIdRef.current,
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
      if (u) {
        let merged: TurnMetric = {
          ...u,
          tps:
            u.tps != null && Number.isFinite(u.tps)
              ? u.tps
              : lastStreamTps != null && Number.isFinite(lastStreamTps)
                ? lastStreamTps
                : null,
        };
        if (
          (merged.tps == null || !Number.isFinite(merged.tps)) &&
          merged.completion_tokens > 0
        ) {
          const sec = (performance.now() - streamT0) / 1000;
          if (sec >= 0.05) {
            merged = { ...merged, tps: merged.completion_tokens / sec };
          }
        }
        setTurns((prev) => [...prev, merged]);
      }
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

  return (
    <div className="flex min-h-0 w-full flex-1 flex-col px-3 py-2 sm:px-4 sm:py-3">
      <section
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/45 bg-background text-foreground shadow-none",
        )}
      >
        <header className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-border/35 bg-muted/10 px-3 py-2.5 sm:px-4">
          <div className="min-w-0 w-full max-w-full space-y-0.5">
            <h2 className="font-display text-base font-semibold tracking-tight">
              Chat
            </h2>
            <p className="w-full text-pretty text-xs leading-relaxed text-muted-foreground sm:text-sm">
              OpenAI-style chat via this app. Tokens and TPS below are for this
              thread only (
              <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.65rem]">
                {conversationIdRef.current.slice(0, 8)}…
              </code>
              ), not Activity totals.
            </p>
          </div>
          <PanelHelp
            label="About chat"
            content={{
              purpose:
                "Proxy to a loaded model with streaming replies. Metrics here are per conversation thread.",
              dataSource:
                "OpenAI-compatible SSE from LM Studio; usage on the final chunk when available. TPS from stream stats when present, else from completion tokens ÷ wall time.",
              underTheHood: [
                "`POST /api/lm/chat-stream` forwards to LM with `stream_options.include_usage` when supported.",
                "Rows use path `/dashboard/chat` and this thread’s `conversation_id`.",
              ],
            }}
          />
        </header>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row md:items-stretch">
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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

            <div className="min-h-[12rem] flex-1 overflow-y-auto bg-muted/5 px-3 py-3 sm:px-4">
              <div className="flex flex-col gap-3">
                {displayLines.length === 0 ? (
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    No messages yet.
                  </p>
                ) : (
                  displayLines.map((ln, i) => (
                    <div
                      key={`m-${i}`}
                      className={cn(
                        "max-w-[min(100%,42rem)] rounded-lg px-3 py-2 text-sm leading-relaxed",
                        ln.role === "user"
                          ? "ml-auto bg-primary text-primary-foreground"
                          : "mr-auto border border-border bg-background",
                      )}
                    >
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
              From completion usage in this tab only.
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
            </p>
          </aside>
        </div>
      </section>
    </div>
  );
}
