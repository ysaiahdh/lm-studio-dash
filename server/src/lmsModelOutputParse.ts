/**
 * Parse `lms log stream --source model --json --stats` NDJSON lines (LM CLI defaults to **both**
 * `llm.prediction.input` and `llm.prediction.output` when `--filter` is omitted).
 * Captures LM Studio inference (UI, LM Link, direct HTTP to LM) without the dash proxy.
 * Thread/session keys are taken from the payload when present so Activity analytics can group rows;
 * input lines are parsed separately and correlated with the next matching output (see ingest layer).
 */

import path from "node:path";
import {
  extractPromptCachedTokensFromStats,
  readOpenAiNumericField,
} from "./openAiStreamMetrics.js";

export const LMS_DIAGNOSTICS_COMPLETION_PATH = "lms_diagnostics/llm.prediction.output";

/**
 * Normalized basename from LM `modelPath` (strip `.gguf`/`.mlx`, lowercase) for correlating
 * `llm.prediction.input` ↔ `output` when `modelIdentifier` strings differ.
 */
export function lmModelPathBasenameKey(raw: string | undefined): string | null {
  const t = raw?.trim();
  if (!t) return null;
  const b = path.basename(t).replace(/\.(gguf|mlx)$/i, "");
  return b.length > 0 ? b.toLowerCase() : null;
}

function nonNegRoundMs(v: number | undefined): number | null {
  if (v == null || !Number.isFinite(v)) return null;
  return Math.max(0, Math.round(v));
}

function numFromStats(stats: Record<string, unknown>, keys: string[]): number | undefined {
  for (const k of keys) {
    const v = readOpenAiNumericField(stats[k]);
    if (v != null && Number.isFinite(v)) return v;
  }
  return undefined;
}

/** Prefer explicit ms fields; otherwise LM Studio `LLMPredictionStats` *Sec wall-clock fields (seconds). */
function msFromStatsPreferMs(
  stats: Record<string, unknown>,
  msKeys: string[],
  secKeys: string[]
): number | undefined {
  const ms = numFromStats(stats, msKeys);
  if (ms != null && Number.isFinite(ms)) return ms;
  const sec = numFromStats(stats, secKeys);
  if (sec != null && Number.isFinite(sec)) return sec * 1000;
  return undefined;
}

function floorNonNeg(n: number | undefined): number | undefined {
  if (n == null || !Number.isFinite(n)) return undefined;
  return Math.max(0, Math.floor(n));
}

/**
 * LM diagnostics often omit one of prompt / completion / total. Fill gaps so Activity
 * (token volumes, heatmaps, leaderboards) is not stuck at zero when TPS + wall time exist.
 */
function reconcileTokenCounts(
  promptIn: number | undefined,
  completionIn: number | undefined,
  totalIn: number | undefined,
  tpsIn: number | undefined,
  wallMsRaw: number | undefined
): { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } {
  let p = floorNonNeg(promptIn);
  let c = floorNonNeg(completionIn);
  let t = floorNonNeg(totalIn);

  if (c == null && tpsIn != null && tpsIn > 0) {
    const ms = wallMsRaw != null && Number.isFinite(wallMsRaw) ? Math.max(0, wallMsRaw) : null;
    if (ms != null && ms >= 50) {
      c = Math.max(1, Math.round(tpsIn * (ms / 1000)));
    }
  }

  if (t != null && p == null && c != null) p = Math.max(0, t - c);
  else if (t != null && c == null && p != null) c = Math.max(0, t - p);
  else if (p != null && c != null && t == null) t = p + c;

  const out: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } = {};
  if (p !== undefined) out.prompt_tokens = p;
  if (c !== undefined) out.completion_tokens = c;
  if (t !== undefined) out.total_tokens = t;
  return out;
}

function metadataRecord(x: Record<string, unknown>): Record<string, unknown> | undefined {
  const m = x.metadata;
  if (m && typeof m === "object" && !Array.isArray(m)) return m as Record<string, unknown>;
  return undefined;
}

/** First non-empty trimmed string among keys, searching each object left-to-right. */
function pickTrimmedString(
  keys: string[],
  ...objs: Array<Record<string, unknown> | undefined>
): string | undefined {
  const minLen = 4;
  for (const obj of objs) {
    if (!obj) continue;
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === "string") {
        const t = v.trim();
        if (t.length >= minLen) return t;
      }
    }
  }
  return undefined;
}

const LM_SESSION_ID_RE = /^(resp_|chatcmpl-|cmpl-|gen-)/i;

function looksLikeLmCorrelationId(s: string): boolean {
  return (
    LM_SESSION_ID_RE.test(s) ||
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(s) ||
    (s.length >= 28 && /^[0-9a-zA-Z_-]+$/.test(s))
  );
}

/** Large text blobs — never scan these for UUID-like substrings (avoids false positives from model text). */
const DIAGNOSTIC_TEXT_BLOB_KEYS = new Set([
  "input",
  "output",
  "content",
  "text",
  "message",
  "messages",
  "prompt",
  "body",
  "raw",
  "completion",
  "delta",
  "reasoning",
  "thought",
]);

function pushScanRecord(
  out: Record<string, unknown>[],
  seen: WeakSet<object>,
  r: Record<string, unknown> | undefined
): void {
  if (!r || seen.has(r)) return;
  seen.add(r);
  out.push(r);
}

/** Flat + one nested object level under `d` / `root` / metadata / stats for ID discovery. */
function collectDiagnosticIdScanRecords(
  d: Record<string, unknown>,
  root: Record<string, unknown>
): Record<string, unknown>[] {
  const seen = new WeakSet<object>();
  const out: Record<string, unknown>[] = [];
  pushScanRecord(out, seen, d);
  pushScanRecord(out, seen, metadataRecord(d));
  pushScanRecord(out, seen, root);
  pushScanRecord(out, seen, metadataRecord(root));
  const stats = readStatsBag(d);
  if (stats) pushScanRecord(out, seen, stats);

  const addNested = (obj: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(obj)) {
      if (DIAGNOSTIC_TEXT_BLOB_KEYS.has(k)) continue;
      if (v && typeof v === "object" && !Array.isArray(v)) pushScanRecord(out, seen, v as Record<string, unknown>);
    }
  };
  addNested(d);
  addNested(root);
  return out;
}

/** Keys such as `threadId`, `conversation_id`, `chatSessionId`, `sessionKey`. */
const THREAD_LIKE_KEY_RE =
  /(conversation|thread|chat|session)(?:_?(?:id|key|sid|ref|token))?$/i;

function pickThreadLikeIdFromKeyedFields(records: Record<string, unknown>[]): string | undefined {
  for (const rec of records) {
    for (const [k, v] of Object.entries(rec)) {
      if (DIAGNOSTIC_TEXT_BLOB_KEYS.has(k)) continue;
      if (!THREAD_LIKE_KEY_RE.test(k)) continue;
      if (/model/i.test(k) && !/(conversation|thread|chat)/i.test(k)) continue;
      if (typeof v === "string") {
        const t = v.trim();
        if (t.length >= 4) return t;
      }
      if (typeof v === "number" && Number.isFinite(v)) {
        const s = String(Math.trunc(v));
        if (s.length >= 6) return s;
      }
    }
  }
  return undefined;
}

function* iterShortStringFields(rec: Record<string, unknown>): Generator<string> {
  for (const [k, v] of Object.entries(rec)) {
    if (DIAGNOSTIC_TEXT_BLOB_KEYS.has(k)) continue;
    if (typeof v === "string") {
      const t = v.trim();
      if (t.length >= 6 && t.length <= 512) yield t;
    } else if (v && typeof v === "object" && !Array.isArray(v)) {
      for (const [k2, v2] of Object.entries(v as Record<string, unknown>)) {
        if (DIAGNOSTIC_TEXT_BLOB_KEYS.has(k2)) continue;
        if (typeof v2 === "string") {
          const t = v2.trim();
          if (t.length >= 6 && t.length <= 512) yield t;
        }
      }
    }
  }
}

function lmSessionCandidateScore(s: string): number {
  if (s.startsWith("resp_")) return 400 + Math.min(s.length, 200);
  if (s.startsWith("chatcmpl-")) return 300 + Math.min(s.length, 200);
  if (s.startsWith("cmpl-")) return 200 + Math.min(s.length, 200);
  if (s.startsWith("gen-")) return 150 + Math.min(s.length, 200);
  if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(s)) return 120;
  if (s.length >= 28 && /^[0-9a-zA-Z_-]+$/.test(s)) return 80;
  return 0;
}

/** Last resort: find `resp_` / `chatcmpl-` / UUID-like strings in non-blob fields (LM often nests these). */
function salvageLmStudioSessionFromRecords(records: Record<string, unknown>[]): string | undefined {
  let best: string | undefined;
  let bestScore = -1;
  for (const rec of records) {
    for (const s of iterShortStringFields(rec)) {
      if (!LM_SESSION_ID_RE.test(s) && !looksLikeLmCorrelationId(s)) continue;
      const sc = lmSessionCandidateScore(s);
      if (sc > bestScore) {
        bestScore = sc;
        best = s;
      }
    }
  }
  return best;
}

function extractSessionAndConversationIds(
  d: Record<string, unknown>,
  root: Record<string, unknown>
): { lm_studio_session_id?: string; conversation_id?: string } {
  const md = metadataRecord(d);
  const mr = metadataRecord(root);
  const lmExplicit = pickTrimmedString(
    [
      "response_id",
      "responseId",
      "lm_studio_session_id",
      "lmStudioSessionId",
      "completion_id",
      "completionId",
      "openai_completion_id",
      "openAiCompletionId",
      "prediction_id",
      "predictionId",
      "generation_id",
      "generationId",
      "ongoing_prediction_id",
      "ongoingPredictionId",
      "lms_prediction_id",
      "lmsPredictionId",
    ],
    d,
    md,
    root,
    mr
  );
  const correlationId = pickTrimmedString(
    [
      "request_id",
      "requestId",
      "client_request_id",
      "clientRequestId",
      "trace_id",
      "traceId",
      "correlation_id",
      "correlationId",
      "x_request_id",
      "xRequestId",
    ],
    d,
    md,
    root,
    mr
  );
  const genIdentifier = pickTrimmedString(
    ["prediction_identifier", "predictionIdentifier"],
    d,
    md,
    root,
    mr
  );
  const identifierLoose = pickTrimmedString(["identifier"], d, md, root, mr);
  const identifierAsSession =
    (genIdentifier && looksLikeLmCorrelationId(genIdentifier) ? genIdentifier : undefined) ??
    (identifierLoose && looksLikeLmCorrelationId(identifierLoose) ? identifierLoose : undefined);
  const idFromData = pickTrimmedString(["id"], d, md);
  const idFromRoot = pickTrimmedString(["id"], root, mr);
  const lmFromPattern =
    [idFromData, idFromRoot].find((x) => x && LM_SESSION_ID_RE.test(x)) ?? undefined;
  let lm_studio_session_id =
    lmExplicit ??
    lmFromPattern ??
    (correlationId && looksLikeLmCorrelationId(correlationId) ? correlationId : undefined) ??
    identifierAsSession;

  let conversation_id = pickTrimmedString(
    [
      "conversation_id",
      "conversationId",
      "thread_id",
      "threadId",
      "chat_id",
      "chatId",
      "session_id",
      "sessionId",
      "external_conversation_id",
      "externalConversationId",
      "chat_session_id",
      "chatSessionId",
      "workspace_thread_id",
      "workspaceThreadId",
    ],
    d,
    md,
    root,
    mr
  );

  const scan = collectDiagnosticIdScanRecords(d, root);
  if (!conversation_id) {
    conversation_id = pickThreadLikeIdFromKeyedFields(scan);
  }
  if (!lm_studio_session_id) {
    lm_studio_session_id = salvageLmStudioSessionFromRecords(scan);
  }
  if (!conversation_id) {
    const keyedLm = pickTrimmedString(
      ["lm_studio_session_id", "lmStudioSessionId", "response_id", "responseId"],
      ...scan
    );
    if (keyedLm) conversation_id = keyedLm;
  }

  if (!lm_studio_session_id && conversation_id) {
    lm_studio_session_id = conversation_id;
  }
  if (!conversation_id && lm_studio_session_id) {
    conversation_id = lm_studio_session_id;
  }

  return {
    lm_studio_session_id: lm_studio_session_id ?? undefined,
    conversation_id: conversation_id ?? undefined,
  };
}

export type ParsedModelOutputCompletion = {
  model: string;
  /** Raw LM `modelPath` when present; used only for ingest correlation with input lines. */
  model_path?: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  tps?: number;
  stream_elapsed_ms?: number | null;
  time_to_first_token_ms?: number | null;
  /** LM Studio diagnostics event time (ms). */
  lms_timestamp_ms: number;
  /** Thread / client key when LM emits it; else often same as `lm_studio_session_id` for grouping. */
  conversation_id?: string;
  /** LM completion id (`resp_…`, `chatcmpl-…`, etc.) when present in diagnostics. */
  lm_studio_session_id?: string;
  /** OpenAI-style prompt KV cache reuse when LM puts it on diagnostics `stats`. */
  prompt_cached_tokens?: number;
};

function parseDiagnosticsTimestampMsFromRoot(root: Record<string, unknown>, now = Date.now()): number {
  const ts = root.timestamp;
  let lmsTimestampMs: number;
  if (typeof ts === "number" && Number.isFinite(ts)) {
    lmsTimestampMs = Math.round(ts);
  } else if (typeof ts === "string") {
    const t = ts.trim();
    if (/^\d+(\.\d+)?$/.test(t)) {
      const n = Number(t);
      lmsTimestampMs = Number.isFinite(n) ? Math.round(n) : now;
    } else {
      lmsTimestampMs = now;
    }
  } else {
    lmsTimestampMs = now;
  }
  if (lmsTimestampMs >= 1e9 && lmsTimestampMs < 1e12) {
    lmsTimestampMs *= 1000;
  }
  if (lmsTimestampMs < 100_000_000_000 || lmsTimestampMs > now + 7_200_000) {
    lmsTimestampMs = now;
  }
  return lmsTimestampMs;
}

function unwrapPredictionPayload(
  root: Record<string, unknown>,
  expected: "llm.prediction.input" | "llm.prediction.output"
): Record<string, unknown> | null {
  let d: Record<string, unknown> | null = null;
  const wrapped = root.data;
  if (wrapped && typeof wrapped === "object" && !Array.isArray(wrapped)) {
    d = wrapped as Record<string, unknown>;
  } else if (root.type === expected) {
    d = root as Record<string, unknown>;
  }
  if (!d || d.type !== expected) return null;
  return d;
}

function resolveModelIdentifierFromPredictionData(d: Record<string, unknown>): string | null {
  const mid =
    (typeof d.modelIdentifier === "string" && d.modelIdentifier.trim().length > 0
      ? d.modelIdentifier.trim()
      : null) ??
    (typeof d.model === "string" && d.model.trim().length > 0 ? d.model.trim() : null) ??
    (typeof d.modelId === "string" && d.modelId.trim().length > 0 ? d.modelId.trim() : null) ??
    null;
  const modelPathRaw = typeof d.modelPath === "string" ? d.modelPath.trim() : "";
  return mid ?? (modelPathRaw.length > 0 ? lmModelPathBasenameKey(modelPathRaw) ?? modelPathRaw : null);
}

function readStatsBag(d: Record<string, unknown>): Record<string, unknown> | null {
  const statsRaw =
    (d.stats && typeof d.stats === "object" && !Array.isArray(d.stats) ? d.stats : null) ??
    (d.statistics && typeof d.statistics === "object" && !Array.isArray(d.statistics)
      ? d.statistics
      : null) ??
    (d.metrics && typeof d.metrics === "object" && !Array.isArray(d.metrics) ? d.metrics : null);
  if (!statsRaw) return null;
  return statsRaw as Record<string, unknown>;
}

/** Side-band context from `llm.prediction.input` for correlating session keys and prompt size with outputs. */
export type ParsedPredictionInputContext = {
  model: string;
  /** LM `modelPath` when present; ingest matches output ↔ input when identifiers differ but path matches. */
  modelPath?: string;
  lms_timestamp_ms: number;
  conversation_id?: string;
  lm_studio_session_id?: string;
  prompt_tokens?: number;
};

/**
 * Parse `llm.prediction.input` from the same `lms log stream` NDJSON as completions.
 * Stats are optional on input; model + time are always kept when present for ingest correlation.
 */
export function parsePredictionInputFromDiagnosticsLine(line: string): ParsedPredictionInputContext | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const root = obj as Record<string, unknown>;
  const d = unwrapPredictionPayload(root, "llm.prediction.input");
  if (!d) return null;
  const modelId = resolveModelIdentifierFromPredictionData(d);
  if (!modelId) return null;
  const lms_timestamp_ms = parseDiagnosticsTimestampMsFromRoot(root);
  const { conversation_id, lm_studio_session_id } = extractSessionAndConversationIds(d, root);
  const stats = readStatsBag(d);
  let prompt_tokens: number | undefined;
  if (stats) {
    const p = numFromStats(stats, [
      "prompt_tokens",
      "promptTokens",
      "promptTokensCount",
      "prompt_tokens_count",
      "input_tokens",
      "inputTokens",
      "n_prompt_tokens",
      "n_prompt",
      "n_prompt_eval",
      "prompt_eval_tokens",
      "n_p_eval",
      "prefill_tokens",
      "prefillTokens",
      "num_prompt_tokens",
    ]);
    const f = floorNonNeg(p);
    if (f !== undefined) prompt_tokens = f;
  }
  return {
    model: modelId,
    lms_timestamp_ms,
    ...(typeof d.modelPath === "string" && d.modelPath.trim().length > 0
      ? { modelPath: d.modelPath.trim() }
      : {}),
    ...(conversation_id ? { conversation_id } : {}),
    ...(lm_studio_session_id ? { lm_studio_session_id } : {}),
    ...(prompt_tokens !== undefined ? { prompt_tokens } : {}),
  };
}

/** Fill missing session keys / prompt tally on an output row using the nearest matching input (see ingest buffer). */
export function mergeOutputCompletionWithInputContext(
  out: ParsedModelOutputCompletion,
  input: ParsedPredictionInputContext | null
): ParsedModelOutputCompletion {
  if (!input) return out;
  const next: ParsedModelOutputCompletion = { ...out };
  if (!next.conversation_id && input.conversation_id) next.conversation_id = input.conversation_id;
  if (!next.lm_studio_session_id && input.lm_studio_session_id)
    next.lm_studio_session_id = input.lm_studio_session_id;
  if (next.prompt_tokens == null && input.prompt_tokens != null) {
    next.prompt_tokens = input.prompt_tokens;
    if (next.completion_tokens != null && next.total_tokens == null) {
      next.total_tokens = next.prompt_tokens + next.completion_tokens;
    } else if (next.total_tokens != null && next.completion_tokens == null) {
      next.completion_tokens = Math.max(0, next.total_tokens - next.prompt_tokens);
    }
  }
  return next;
}

/**
 * Returns a completion-shaped row for `llm.prediction.output` with token/TPS signal in `stats`,
 * `statistics`, or `metrics` (wrapped under `data` or flattened on the root object).
 */
export function parseModelOutputCompletionFromDiagnosticsLine(
  line: string
): ParsedModelOutputCompletion | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(trimmed) as unknown;
  } catch {
    return null;
  }
  if (!obj || typeof obj !== "object") return null;
  const root = obj as Record<string, unknown>;
  const now = Date.now();
  const lmsTimestampMs = parseDiagnosticsTimestampMsFromRoot(root, now);
  const d = unwrapPredictionPayload(root, "llm.prediction.output");
  if (!d) return null;
  const modelId = resolveModelIdentifierFromPredictionData(d);
  if (!modelId) return null;
  const stats = readStatsBag(d);
  if (!stats) return null;

  const prompt_tokens = numFromStats(stats, [
    "prompt_tokens",
    "promptTokens",
    "promptTokensCount",
    "prompt_tokens_count",
    "input_tokens",
    "inputTokens",
    "n_prompt_tokens",
    "n_prompt",
    "n_prompt_eval",
    "prompt_eval_tokens",
    "n_p_eval",
    "prefill_tokens",
    "prefillTokens",
    "num_prompt_tokens",
  ]);
  const completion_tokens = numFromStats(stats, [
    "completion_tokens",
    "completionTokens",
    "predictedTokensCount",
    "predicted_tokens_count",
    "output_tokens",
    "outputTokens",
    "n_predict",
    "n_predicted",
    "generated_tokens",
    "n_decoded",
    "eval_count",
    "eval_tokens",
    "generation_tokens",
    "generationTokens",
    "n_output",
  ]);
  const total_tokens = numFromStats(stats, [
    "total_tokens",
    "totalTokens",
    "totalTokensCount",
    "total_tokens_count",
    "n_tokens",
    "num_tokens_total",
    "token_count",
    "tokenCount",
  ]);
  const tps = numFromStats(stats, [
    "tokens_per_second",
    "tokenPerSecond",
    "tps",
    "tokensPerSecond",
    "throughput_tokens_per_second",
    "avg_tokens_per_second",
    "predicted_tokens_per_second",
    "predictedTokensPerSecond",
  ]);
  const stream_elapsed_ms = msFromStatsPreferMs(
    stats,
    [
      "total_time_ms",
      "totalTimeMs",
      "wall_time_ms",
      "wallTimeMs",
      "duration_ms",
      "durationMs",
      "elapsed_ms",
      "elapsedMs",
      "load_ms",
      "loadMs",
      "inference_time_ms",
      "inferenceTimeMs",
      "generation_time_ms",
      "generationTimeMs",
      "predict_time_ms",
      "predictTimeMs",
    ],
    ["totalTimeSec", "total_time_sec", "wallTimeSec", "wall_time_sec"]
  );
  const time_to_first_token_ms = msFromStatsPreferMs(
    stats,
    [
      "time_to_first_token_ms",
      "timeToFirstTokenMs",
      "ttft_ms",
      "ttftMs",
      "ttft",
      "prefill_time_ms",
      "prefillTimeMs",
      "first_token_latency_ms",
      "firstTokenLatencyMs",
    ],
    ["timeToFirstTokenSec", "time_to_first_token_sec"]
  );
  const promptCached = extractPromptCachedTokensFromStats(stats);

  const tallies = reconcileTokenCounts(
    prompt_tokens,
    completion_tokens,
    total_tokens,
    tps,
    stream_elapsed_ms
  );

  const hasSignal =
    (tallies.prompt_tokens != null && tallies.prompt_tokens >= 0) ||
    (tallies.completion_tokens != null && tallies.completion_tokens >= 0) ||
    (tallies.total_tokens != null && tallies.total_tokens >= 0) ||
    (tps != null && tps > 0) ||
    (promptCached != null && promptCached > 0) ||
    (stream_elapsed_ms != null && stream_elapsed_ms >= 50) ||
    (time_to_first_token_ms != null && time_to_first_token_ms >= 1);
  if (!hasSignal) return null;

  const { conversation_id, lm_studio_session_id } = extractSessionAndConversationIds(d, root);

  const modelPathRaw = typeof d.modelPath === "string" ? d.modelPath.trim() : "";

  return {
    model: modelId,
    ...(modelPathRaw.length > 0 ? { model_path: modelPathRaw } : {}),
    ...tallies,
    tps,
    stream_elapsed_ms: nonNegRoundMs(stream_elapsed_ms),
    time_to_first_token_ms: nonNegRoundMs(time_to_first_token_ms),
    lms_timestamp_ms: lmsTimestampMs,
    ...(conversation_id ? { conversation_id } : {}),
    ...(lm_studio_session_id ? { lm_studio_session_id } : {}),
    ...(promptCached != null && promptCached > 0 ? { prompt_cached_tokens: promptCached } : {}),
  };
}
