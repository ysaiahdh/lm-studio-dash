/**
 * SSE completion rollup + DB insert. OpenAI field coercion lives in `openAiStreamMetrics.ts`.
 */
import { getDb, insertCompletion, lookupPromptCacheUsedFromLogEvents } from "./db/index.js";
import {
  PROMPT_CACHE_RECEIPT_PAD_SSE,
  promptCacheLogReceiptWallWindow,
} from "./promptCacheLogCorrelation.js";
import { enqueueCompletionWrite } from "./completionWriteQueue.js";
import {
  extractPromptCachedTokensFromOpenAiStyleChunk,
  extractPromptCachedTokensFromStats,
  extractPromptCachedTokensFromUsage,
  extractTpsFromOpenAiStyleChunk,
  readOpenAiNumericField,
} from "./openAiStreamMetrics.js";

export {
  extractPromptCachedTokensFromStats,
  extractPromptCachedTokensFromUsage,
  extractPromptCachedTokensFromOpenAiStyleChunk,
  extractTpsFromOpenAiStyleChunk,
};

export type ParsedSseUsage = {
  model?: string;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens?: number;
  tps?: number;
  /** From `usage.prompt_tokens_details.cached_tokens` when present. */
  prompt_cached_tokens?: number;
};

function firstChoiceRecord(
  chunk: Record<string, unknown>,
): Record<string, unknown> | null {
  const ch = chunk.choices;
  if (!Array.isArray(ch) || ch.length === 0) return null;
  const c0 = ch[0];
  if (!c0 || typeof c0 !== "object") return null;
  return c0 as Record<string, unknown>;
}

/**
 * One `usage` object from Chat Completions (`prompt_tokens` / …) or Responses API
 * (`input_tokens` / `output_tokens` / …).
 */
function usageObjectToParsed(
  usageRaw: unknown,
  chunk: Record<string, unknown>,
  modelFromNestedResponse?: string
): ParsedSseUsage | null {
  if (!usageRaw || typeof usageRaw !== "object") return null;
  const u = usageRaw as Record<string, unknown>;
  const pick = (snake: string, camel: string) =>
    readOpenAiNumericField(u[snake]) ?? readOpenAiNumericField(u[camel]);

  const pt =
    pick("prompt_tokens", "promptTokens") ??
    readOpenAiNumericField(u.input_tokens) ??
    readOpenAiNumericField(u.inputTokens) ??
    0;
  let ct =
    pick("completion_tokens", "completionTokens") ??
    readOpenAiNumericField(u.output_tokens) ??
    readOpenAiNumericField(u.outputTokens);
  const total = pick("total_tokens", "totalTokens");
  if (ct == null && total != null) {
    ct = Math.max(0, total - pt);
  }
  if (ct == null) return null;

  const tps = extractTpsFromOpenAiStyleChunk(chunk) ?? undefined;
  const model =
    modelFromNestedResponse ??
    (typeof chunk.model === "string" ? chunk.model : undefined);
  const totalOut = total != null ? total : pt + ct;

  const pc = extractPromptCachedTokensFromOpenAiStyleChunk(chunk);
  const prompt_cached_tokens =
    pc != null && Number.isFinite(pc) ? Math.floor(pc) : undefined;

  return {
    model,
    prompt_tokens: pt,
    completion_tokens: ct,
    total_tokens: totalOut,
    tps,
    prompt_cached_tokens,
  };
}

/** Pull token usage from one streaming `data:` JSON (Chat Completions or Responses API). */
export function extractUsageFromSseChunk(chunk: Record<string, unknown>): ParsedSseUsage | null {
  const fromRoot = usageObjectToParsed(chunk.usage, chunk);
  if (fromRoot) return fromRoot;
  const c0 = firstChoiceRecord(chunk);
  if (c0) {
    const fromChoice = usageObjectToParsed(c0.usage, chunk);
    if (fromChoice) return fromChoice;
  }
  const resp = chunk.response;
  if (resp && typeof resp === "object") {
    const r = resp as Record<string, unknown>;
    const nestedModel = typeof r.model === "string" ? r.model : undefined;
    const fromNested = usageObjectToParsed(r.usage, chunk, nestedModel);
    if (fromNested) return fromNested;
  }
  return null;
}

/** LM Studio / OpenAI-style completion identity: prefer native `response_id`, else root `id`. */
export function pickLmStudioSessionId(chunk: Record<string, unknown>): string | null {
  const rid = chunk.response_id;
  if (typeof rid === "string" && rid.trim()) return rid.trim();
  const id = chunk.id;
  if (typeof id === "string" && id.trim()) return id.trim();
  const resp = chunk.response;
  if (resp && typeof resp === "object") {
    const r = resp as Record<string, unknown>;
    const nestedRid = r.response_id;
    if (typeof nestedRid === "string" && nestedRid.trim()) return nestedRid.trim();
    const nestedId = r.id;
    if (typeof nestedId === "string" && nestedId.trim()) return nestedId.trim();
  }
  return null;
}

/** Carries an incomplete SSE line across TCP chunks (no `\n` yet). */
export type SseLineCarry = { buf: string };

function deltaHasStreamedText(delta: Record<string, unknown>): boolean {
  const c = delta.content;
  if (typeof c === "string" && c.length > 0) return true;
  if (Array.isArray(c)) {
    for (const part of c) {
      if (part && typeof part === "object") {
        const p = part as Record<string, unknown>;
        if (typeof p.text === "string" && p.text.length > 0) return true;
      }
    }
  }
  const rc = delta.reasoning_content;
  if (typeof rc === "string" && rc.length > 0) return true;
  return false;
}

/** True when an OpenAI-style SSE JSON line carries streamed model output (not only role / tool scaffolding). */
export function openAiStyleSseChunkHasStreamedToken(chunk: Record<string, unknown>): boolean {
  if (chunk.type === "response.output_text.delta") {
    return typeof chunk.delta === "string" && chunk.delta.length > 0;
  }
  const choices = chunk.choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return false;
  const delta = (choices[0] as Record<string, unknown>).delta as Record<string, unknown> | undefined;
  if (!delta) return false;
  return deltaHasStreamedText(delta);
}

/**
 * Scans incoming UTF-8 for complete `data: …` lines; returns true the first time a streamed token payload appears.
 * Mutates `carry.buf` with trailing partial line.
 */
export function consumeSseUtf8ForFirstStreamedToken(
  carry: SseLineCarry,
  utf8Chunk: string
): boolean {
  const s = carry.buf + utf8Chunk;
  const parts = s.split("\n");
  carry.buf = parts.pop() ?? "";
  for (const line of parts) {
    if (!line.startsWith("data: ")) continue;
    const payload = line.slice(6).trim().replace(/\r$/, "");
    if (!payload || payload === "[DONE]") continue;
    try {
      const json = JSON.parse(payload) as Record<string, unknown>;
      if (openAiStyleSseChunkHasStreamedToken(json)) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

/** Incremental SSE parse state: one `JSON.parse` per `data:` line when using line-based ingest (dashboard chat-stream pairs rollup + optional live preview). */
export type SseRollupState = {
  best: ParsedSseUsage | null;
  lastTps: number | null;
  lmStudioSessionId: string | null;
  assistantParts: string[];
};

export function emptySseRollupState(): SseRollupState {
  return { best: null, lastTps: null, lmStudioSessionId: null, assistantParts: [] };
}

/** Merge a newer usage snapshot into the rollup: LM Studio may drop `cached_tokens` on the final chunk. */
export function mergeParsedSseUsage(prev: ParsedSseUsage, next: ParsedSseUsage): ParsedSseUsage {
  return {
    ...next,
    prompt_cached_tokens:
      next.prompt_cached_tokens !== undefined ? next.prompt_cached_tokens : prev.prompt_cached_tokens,
    model: next.model ?? prev.model,
    tps: next.tps ?? prev.tps,
    total_tokens: next.total_tokens ?? prev.total_tokens,
  };
}

/** Merge one already-parsed OpenAI-style SSE JSON object into rollup (avoids second `JSON.parse` on the dashboard chat-stream path). */
function ingestSseChunkIntoRollup(
  chunk: Record<string, unknown>,
  state: SseRollupState,
  opts?: { collectAssistant?: boolean }
): void {
  const sid = pickLmStudioSessionId(chunk);
  if (sid && !state.lmStudioSessionId) {
    state.lmStudioSessionId = sid;
  }
  const t = extractTpsFromOpenAiStyleChunk(chunk);
  if (t != null) state.lastTps = t;
  const row = extractUsageFromSseChunk(chunk);
  if (row) state.best = state.best ? mergeParsedSseUsage(state.best, row) : row;
  if (opts?.collectAssistant) appendAssistantDeltaFromChunk(chunk, state.assistantParts);
}

/** Merge one complete SSE text line into rollup (`data: …` OpenAI-style JSON). */
export function ingestSseDataLineIntoRollup(
  line: string,
  state: SseRollupState,
  opts?: { collectAssistant?: boolean }
): void {
  if (!line.startsWith("data: ")) return;
  const payload = line.slice(6).trim().replace(/\r$/, "");
  if (!payload || payload === "[DONE]") return;
  let chunk: Record<string, unknown>;
  try {
    chunk = JSON.parse(payload) as Record<string, unknown>;
  } catch {
    return;
  }
  ingestSseChunkIntoRollup(chunk, state, opts);
}

/** Full-buffer fold (single line scan, one parse per `data:` line). */
export function foldSseBufferIntoRollup(
  buffer: string,
  opts?: { collectAssistant?: boolean }
): SseRollupState {
  const state = emptySseRollupState();
  for (const line of buffer.split("\n")) {
    ingestSseDataLineIntoRollup(line, state, opts);
  }
  return state;
}

/** Apply last-seen TPS fallback to best usage row (same rules as legacy `parseUsageFromSseBuffer`). */
export function parsedUsageFromRollup(state: SseRollupState): ParsedSseUsage | null {
  if (!state.best) return null;
  if (state.lastTps != null && (state.best.tps == null || !Number.isFinite(state.best.tps))) {
    return { ...state.best, tps: state.lastTps };
  }
  return state.best;
}

function appendAssistantDeltaFromChunk(chunk: Record<string, unknown>, parts: string[]): void {
  if (chunk.type === "response.output_text.delta" && typeof chunk.delta === "string" && chunk.delta.length) {
    parts.push(chunk.delta);
    return;
  }
  const choices = chunk.choices as unknown[] | undefined;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return;
  const delta = (choices[0] as Record<string, unknown>).delta as Record<string, unknown> | undefined;
  if (!delta) return;
  const c = delta.content;
  if (typeof c === "string" && c.length) parts.push(c);
  else if (Array.isArray(c)) {
    for (const part of c) {
      if (part && typeof part === "object") {
        const t = (part as Record<string, unknown>).text;
        if (typeof t === "string" && t.length) parts.push(t);
      }
    }
  }
  const rc = delta.reasoning_content;
  if (typeof rc === "string" && rc.length) parts.push(rc);
}

export function extractLmStudioSessionIdFromSseBuffer(buffer: string): string | null {
  return foldSseBufferIntoRollup(buffer).lmStudioSessionId;
}

export function parseUsageFromSseBuffer(buffer: string): ParsedSseUsage | null {
  return parsedUsageFromRollup(foldSseBufferIntoRollup(buffer));
}

/** When LM Studio omits `stats`, approximate decode TPS from total stream duration (includes TTFT). */
export function withFallbackStreamTps(
  row: ParsedSseUsage,
  streamElapsedMs?: number | null
): ParsedSseUsage {
  let tps = row.tps;
  if (
    (tps == null || !Number.isFinite(tps)) &&
    row.completion_tokens > 0 &&
    streamElapsedMs != null &&
    streamElapsedMs >= 50
  ) {
    tps = row.completion_tokens / (streamElapsedMs / 1000);
  }
  return { ...row, tps };
}

/** Persist completion row from rollup (tests / tooling only; production stats use `lms log` ingest). */
export function recordCompletionFromSseRollup(
  state: SseRollupState,
  path: string,
  statusCode: number,
  conversationId?: string | null,
  streamElapsedMs?: number | null,
  timeToFirstTokenMs?: number | null,
  opts?: { queueInsert?: boolean }
): void {
  if (statusCode < 200 || statusCode >= 300) return;
  const parsed = parsedUsageFromRollup(state);
  if (!parsed) return;
  const row = withFallbackStreamTps(parsed, streamElapsedMs);
  const lmStudioSessionId = state.lmStudioSessionId ?? undefined;
  const explicit =
    typeof conversationId === "string" ? conversationId.trim() : "";
  const doInsert = (): void => {
    const insertTs = Date.now();
    let promptCached: number | null =
      row.prompt_cached_tokens != null && Number.isFinite(row.prompt_cached_tokens)
        ? Math.max(0, Math.floor(row.prompt_cached_tokens))
        : null;
    if (promptCached == null && row.prompt_tokens > 0) {
      const { windowStartTs, windowEndTs } = promptCacheLogReceiptWallWindow(
        insertTs,
        streamElapsedMs,
        PROMPT_CACHE_RECEIPT_PAD_SSE.beforeMs,
        PROMPT_CACHE_RECEIPT_PAD_SSE.afterMs
      );
      const fromLog = lookupPromptCacheUsedFromLogEvents(getDb(), {
        windowStartTs,
        windowEndTs,
        maxPromptTokens: row.prompt_tokens,
      });
      if (fromLog != null) promptCached = fromLog;
    }
    insertCompletion(getDb(), {
      model: row.model,
      prompt_tokens: row.prompt_tokens,
      completion_tokens: row.completion_tokens,
      total_tokens: row.total_tokens,
      tps: row.tps,
      via_proxy: false,
      ingest_channel: "lms_log",
      status_code: statusCode,
      path,
      conversation_id: explicit.length > 0 ? explicit : undefined,
      lm_studio_session_id: lmStudioSessionId,
      stream_elapsed_ms:
        streamElapsedMs != null && Number.isFinite(streamElapsedMs) ? streamElapsedMs : null,
      time_to_first_token_ms:
        timeToFirstTokenMs != null && Number.isFinite(timeToFirstTokenMs)
          ? Math.max(0, Math.round(timeToFirstTokenMs))
          : null,
      prompt_cached_tokens: promptCached,
    });
  };
  if (opts?.queueInsert === false) {
    doInsert();
  } else {
    enqueueCompletionWrite(doInsert);
  }
}
