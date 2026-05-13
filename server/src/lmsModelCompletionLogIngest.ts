import type { ChildProcess } from "node:child_process";
import { effectiveLmDashCacheLogIngest } from "./effectiveTelemetry.js";
import { env } from "./env.js";
import {
  getDb,
  insertCompletion,
} from "./db/index.js";
import { backfillDiagnosticsPromptCachedFromCacheLog } from "./lmsDiagnosticsCacheBackfill.js";
import {
  applyBurstDiagnosticsSessionIds,
  resetDiagnosticsBurstSessionState,
} from "./lmsDiagnosticsSyntheticIds.js";
import {
  LMS_DIAGNOSTICS_COMPLETION_PATH,
  lmModelPathBasenameKey,
  mergeOutputCompletionWithInputContext,
  type ParsedModelOutputCompletion,
  type ParsedPredictionInputContext,
  parseModelOutputCompletionFromDiagnosticsLine,
  parsePredictionInputFromDiagnosticsLine,
} from "./lmsModelOutputParse.js";
import { spawnLmsLogStream } from "./lmsRunner.js";

let child: ChildProcess | null = null;
let carry = "";
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let ingestStopped = false;

/** Recent `llm.prediction.input` rows (same order as LM emitted) for session / prompt hints on outputs. */
const INPUT_CONTEXT_BUFFER_MAX = 400;
const inputContextBuffer: ParsedPredictionInputContext[] = [];

function rememberPredictionInputContext(ctx: ParsedPredictionInputContext): void {
  inputContextBuffer.push(ctx);
  while (inputContextBuffer.length > INPUT_CONTEXT_BUFFER_MAX) {
    inputContextBuffer.shift();
  }
}

/** LM sometimes uses different `modelIdentifier` strings for the same loaded file on input vs output. */
function modelsCorrelateForIngest(
  out: ParsedModelOutputCompletion,
  ctx: ParsedPredictionInputContext
): boolean {
  if (out.model === ctx.model) return true;
  const ob = lmModelPathBasenameKey(out.model_path);
  const ib = lmModelPathBasenameKey(ctx.modelPath);
  return ob != null && ib != null && ob === ib;
}

/**
 * Pick the latest input for the same model that is not after the output (LM order is usually input → output).
 * Allows small clock skew and ignores matches older than 5 minutes.
 */
function pickNearestInputContextForOutput(
  out: ParsedModelOutputCompletion
): ParsedPredictionInputContext | null {
  const skewAllowMs = 5000;
  const maxAgeMs = 300_000;
  let best: ParsedPredictionInputContext | null = null;
  let bestTs = -Infinity;
  for (let i = inputContextBuffer.length - 1; i >= 0; i--) {
    const c = inputContextBuffer[i];
    if (!modelsCorrelateForIngest(out, c)) continue;
    if (c.lms_timestamp_ms > out.lms_timestamp_ms + skewAllowMs) continue;
    if (out.lms_timestamp_ms - c.lms_timestamp_ms > maxAgeMs) continue;
    if (c.lms_timestamp_ms >= bestTs) {
      bestTs = c.lms_timestamp_ms;
      best = c;
    }
  }
  return best;
}

function ingestEnabled(): boolean {
  return effectiveLmDashCacheLogIngest();
}

function scheduleRestart(): void {
  if (restartTimer) return;
  if (!ingestEnabled() || ingestStopped) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startLmsModelCompletionLogIngest();
  }, 3000);
}

function clearCarryInputBufferAndBurstState(): void {
  carry = "";
  inputContextBuffer.length = 0;
  resetDiagnosticsBurstSessionState();
}

function insertParsedDiagnosticsCompletion(
  db: Parameters<typeof insertCompletion>[0],
  parsed: ParsedModelOutputCompletion,
): void {
  insertCompletion(db, {
    ts: parsed.lms_timestamp_ms,
    model: parsed.model,
    prompt_tokens: parsed.prompt_tokens,
    completion_tokens: parsed.completion_tokens,
    total_tokens: parsed.total_tokens,
    tps: parsed.tps,
    via_proxy: false,
    status_code: 200,
    path: LMS_DIAGNOSTICS_COMPLETION_PATH,
    conversation_id: parsed.conversation_id ?? null,
    lm_studio_session_id: parsed.lm_studio_session_id ?? null,
    ingest_channel: "lms_log",
    stream_elapsed_ms: parsed.stream_elapsed_ms ?? null,
    time_to_first_token_ms: parsed.time_to_first_token_ms ?? null,
    prompt_cached_tokens: parsed.prompt_cached_tokens ?? null,
  });
}

function onLine(line: string): void {
  const inputCtx = parsePredictionInputFromDiagnosticsLine(line);
  if (inputCtx) {
    rememberPredictionInputContext(inputCtx);
  }
  const parsed = parseModelOutputCompletionFromDiagnosticsLine(line);
  if (!parsed) return;
  const merged = mergeOutputCompletionWithInputContext(
    parsed,
    pickNearestInputContextForOutput(parsed)
  );
  const withIds = env.LM_DASH_SYNTHETIC_DIAGNOSTICS_IDS
    ? applyBurstDiagnosticsSessionIds(merged, env.LM_DASH_DIAGNOSTICS_CONV_GAP_MS)
    : merged;
  const db = getDb();
  const row = backfillDiagnosticsPromptCachedFromCacheLog(db, withIds);
  try {
    insertParsedDiagnosticsCompletion(db, row);
  } catch {
    /* best-effort telemetry */
  }
}

/** `lms log stream --source model --json --stats` (input + output; LM default) → completion_observations (LM UI / LM Link / direct). */
export function startLmsModelCompletionLogIngest(): void {
  if (!ingestEnabled() || ingestStopped) return;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (child && !child.killed) return;

  child = spawnLmsLogStream({
    source: "model",
    jsonLines: true,
    stats: true,
  });

  carry = "";
  const c = child;
  c.stdout?.setEncoding("utf8");
  c.stdout?.on("data", (chunk: string) => {
    carry += chunk;
    const parts = carry.split("\n");
    carry = parts.pop() ?? "";
    for (const part of parts) {
      if (part.trim()) onLine(part);
    }
  });
  c.stderr?.setEncoding("utf8");
  c.stderr?.on("data", () => {
    /* ignore CLI banners */
  });
  c.on("error", () => {
    child = null;
    scheduleRestart();
  });
  c.on("close", () => {
    if (child === c) child = null;
    scheduleRestart();
  });
}

export function syncModelCompletionLogIngestWithEffective(): void {
  if (ingestStopped) return;
  if (!ingestEnabled()) {
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (child && !child.killed) {
      child.kill("SIGTERM");
    }
    child = null;
    clearCarryInputBufferAndBurstState();
    return;
  }
  startLmsModelCompletionLogIngest();
}

export function stopLmsModelCompletionLogIngest(): void {
  ingestStopped = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  if (child && !child.killed) {
    child.kill("SIGTERM");
  }
  child = null;
  clearCarryInputBufferAndBurstState();
}
