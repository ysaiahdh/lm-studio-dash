import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { apiFetch, getApiKey } from "../lib/api";
import { extractLoadedModelKeys } from "../lib/psKeys";
import { PanelHelp } from "../components/PanelHelp";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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

function parseUsage(payload: string): TurnMetric | null {
  if (!payload || payload === "[DONE]") return null;
  try {
    const j = JSON.parse(payload) as Record<string, unknown>;
    const usage = j.usage as Record<string, unknown> | undefined;
    if (!usage || typeof usage.completion_tokens !== "number") return null;
    const stats = (j.stats ?? {}) as Record<string, unknown>;
    return {
      prompt_tokens: typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : 0,
      completion_tokens: usage.completion_tokens,
      tps: typeof stats.tokens_per_second === "number" ? stats.tokens_per_second : null,
    };
  } catch {
    return null;
  }
}

async function consumeSseDataLines(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onPayload: (payload: string) => void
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

  const refreshModels = useCallback(async () => {
    setErr(null);
    try {
      const ps = await apiFetch<{ data?: unknown }>("/api/lms/ps");
      const keys = extractLoadedModelKeys(ps.data ?? ps);
      setLoadedKeys(keys);
      setModel((m) => (m && keys.includes(m) ? m : keys[0] ?? ""));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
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
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    const key = getApiKey();
    if (key) headers["X-API-Key"] = key;
    const apiMessages = nextLines.map(({ role, content }) => ({ role, content }));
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
          if (j?.error != null) msg = typeof j.error === "string" ? j.error : JSON.stringify(j.error);
        } catch {
          /* raw */
        }
        throw new Error(msg || `HTTP ${res.status}`);
      }
      if (!res.body) throw new Error("No response body");
      let assembled = "";
      await consumeSseDataLines(res.body.getReader(), (payload) => {
        const piece = parseDeltaContent(payload);
        if (piece) {
          assembled += piece;
          setStreaming(assembled);
        }
        const usage = parseUsage(payload);
        if (usage) setTurns((prev) => [...prev, usage]);
      });
      setLines((prev) => [...prev, { role: "assistant", content: assembled }]);
      setStreaming("");
    } catch (e) {
      if (e instanceof Error && e.name === "AbortError") return;
      const msg = e instanceof Error ? e.message : String(e);
      setErr(msg);
      setLines((prev) => prev.slice(0, -1));
    } finally {
      setBusy(false);
      abortRef.current = null;
    }
  };

  const displayLines: ChatLine[] =
    streaming.length > 0 ? [...lines, { role: "assistant", content: streaming }] : lines;

  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-6 px-4 py-6 md:grid-cols-[1fr_280px] md:px-6">
      <Card className="min-h-[420px] md:min-h-[560px]">
        <CardHeader className="pb-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-lg">Chat</CardTitle>
              <CardDescription>
                Streamed completions via dashboard; metrics count only this thread (
                <code className="text-xs">{conversationIdRef.current.slice(0, 8)}…</code>).
              </CardDescription>
            </div>
            <PanelHelp
              label="About chat"
              content={{
                purpose:
                  "Send prompts to a loaded LM Studio model. Token counts and TPS here are for this conversation thread only (not global Activity totals).",
                dataSource: "OpenAI-compatible SSE from LM Studio; usage on final chunk.",
                underTheHood: [
                  "POST /api/lm/chat-stream proxies to LM Studio and records SQLite rows with path /dashboard/chat and this thread's conversation id.",
                ],
              }}
            />
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-[12rem] flex-1 flex-col gap-1 text-sm">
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
                {!loadedKeys.length ? <option value="">No models loaded</option> : null}
                {loadedKeys.map((k) => (
                  <option key={k} value={k}>
                    {k.length > 64 ? `${k.slice(0, 61)}…` : k}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex w-24 flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Max tok</span>
              <input
                type="number"
                min={1}
                max={8192}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm"
                value={maxTokens}
                onChange={(e) => setMaxTokens(Number(e.target.value) || 512)}
              />
            </label>
            <Button type="button" variant="outline" size="sm" onClick={() => void refreshModels()}>
              Refresh models
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={startFresh}>
              New conversation
            </Button>
          </div>
          {!loadedKeys.length ? (
            <p className="text-sm text-muted-foreground">
              Load a model on the{" "}
              <Link to="/models" className="font-medium text-primary underline-offset-4 hover:underline">
                Models
              </Link>{" "}
              page first.
            </p>
          ) : null}
          {err ? <p className="text-sm text-destructive">{err}</p> : null}
          <ScrollArea className="h-[min(52vh,420px)] rounded-md border bg-muted/20 p-3">
            <div className="flex flex-col gap-3 pr-2">
              {displayLines.length === 0 ? (
                <p className="text-sm text-muted-foreground">No messages yet.</p>
              ) : (
                displayLines.map((ln, i) => (
                  <div
                    key={`m-${i}`}
                    className={cn(
                      "max-w-[95%] rounded-lg px-3 py-2 text-sm leading-relaxed",
                      ln.role === "user"
                        ? "ml-auto bg-primary text-primary-foreground"
                        : "mr-auto border bg-card text-card-foreground",
                    )}
                  >
                    <div className="mb-1 text-[0.65rem] font-semibold uppercase tracking-wide opacity-70">
                      {ln.role}
                    </div>
                    <div className="whitespace-pre-wrap break-words">{ln.content || "…"}</div>
                  </div>
                ))
              )}
              <div ref={bottomRef} />
            </div>
          </ScrollArea>
          <div className="flex gap-2">
            <textarea
              className="min-h-[72px] flex-1 resize-y rounded-md border border-input bg-background px-3 py-2 text-sm"
              placeholder="Message…"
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
            <Button type="button" className="self-end" disabled={busy || !model || !draft.trim()} onClick={() => void send()}>
              {busy ? "Sending…" : "Send"}
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card className="h-fit md:sticky md:top-20">
        <CardHeader className="pb-2">
          <CardTitle className="text-base">This conversation</CardTitle>
          <CardDescription className="text-xs">Totals from completion chunks in this tab only.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Assistant turns</span>
            <span className="font-mono font-medium">{sessionAgg.turns}</span>
          </div>
          <Separator />
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Prompt tokens (sum)</span>
            <span className="font-mono font-medium">{sessionAgg.prompt_tokens.toLocaleString()}</span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Completion tokens (sum)</span>
            <span className="font-mono font-medium">{sessionAgg.completion_tokens.toLocaleString()}</span>
          </div>
          <Separator />
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Last TPS</span>
            <span className="font-mono font-medium">
              {sessionAgg.lastTps != null ? sessionAgg.lastTps.toFixed(1) : "—"}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-muted-foreground">Avg TPS (turns w/ data)</span>
            <span className="font-mono font-medium">
              {sessionAgg.avgTps != null ? sessionAgg.avgTps.toFixed(1) : "—"}
            </span>
          </div>
          <Separator />
          <div className="text-xs text-muted-foreground">
            Last turn: {sessionAgg.lastPrompt ?? "—"} in / {sessionAgg.lastCompletion ?? "—"} out
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
