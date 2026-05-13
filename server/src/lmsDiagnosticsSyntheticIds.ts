import { createHash } from "node:crypto";
import { lmModelPathBasenameKey, type ParsedModelOutputCompletion } from "./lmsModelOutputParse.js";

const burstState = new Map<string, { lastEventMs: number; key: string }>();

/** Clears gap-based session keys (tests + ingest shutdown). */
export function resetDiagnosticsBurstSessionState(): void {
  burstState.clear();
}

function modelKeyForBurst(parsed: ParsedModelOutputCompletion): string {
  return lmModelPathBasenameKey(parsed.model_path) ?? parsed.model.toLowerCase();
}

function clampGapMs(gapMs: number): number {
  if (!Number.isFinite(gapMs)) return 180_000;
  return Math.min(Math.max(gapMs, 15_000), 3_600_000);
}

/**
 * When LM Studio omits thread/session ids on `llm.prediction.output`, assign a shared synthetic
 * **`lms_ses_<hash>`** to consecutive completions for the same model within **`gapMs`** on the LM event clock,
 * so Activity Threads and LM sessions tables aggregate multi-turn chats.
 *
 * If the row already has **`conversation_id`** or **`lm_studio_session_id`**, it is left unchanged.
 */
export function applyBurstDiagnosticsSessionIds(
  parsed: ParsedModelOutputCompletion,
  gapMs: number
): ParsedModelOutputCompletion {
  if (parsed.lm_studio_session_id?.trim() || parsed.conversation_id?.trim()) return parsed;
  const ts = parsed.lms_timestamp_ms;
  if (!Number.isFinite(ts)) return parsed;
  const gap = clampGapMs(gapMs);
  const mk = modelKeyForBurst(parsed);
  const prev = burstState.get(mk);
  const next =
    prev != null && Math.abs(ts - prev.lastEventMs) <= gap
      ? { lastEventMs: Math.max(prev.lastEventMs, ts), key: prev.key }
      : {
          lastEventMs: ts,
          key: `lms_ses_${createHash("sha256").update(`${mk}|${ts}`, "utf8").digest("hex").slice(0, 20)}`,
        };
  burstState.set(mk, next);
  return { ...parsed, lm_studio_session_id: next.key, conversation_id: next.key };
}
