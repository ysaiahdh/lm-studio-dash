import { beforeEach, describe, expect, it } from "vitest";
import {
  applyBurstDiagnosticsSessionIds,
  resetDiagnosticsBurstSessionState,
} from "../src/lmsDiagnosticsSyntheticIds.js";

beforeEach(() => {
  resetDiagnosticsBurstSessionState();
});

describe("applyBurstDiagnosticsSessionIds", () => {
  it("assigns lms_ses keys when ids are missing", () => {
    const out = applyBurstDiagnosticsSessionIds(
      { model: "m", lms_timestamp_ms: 1_700_000_000_000, completion_tokens: 1 },
      180_000
    );
    expect(out.lm_studio_session_id).toMatch(/^lms_ses_[0-9a-f]{20}$/);
    expect(out.conversation_id).toBe(out.lm_studio_session_id);
  });

  it("reuses the same session when a second completion is within the gap", () => {
    const base = { model: "my-model", completion_tokens: 1 };
    const a = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 1000 }, 60_000);
    const b = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 5000 }, 60_000);
    expect(b.lm_studio_session_id).toBe(a.lm_studio_session_id);
  });

  it("starts a new session after a gap larger than configured", () => {
    const base = { model: "m", completion_tokens: 1 };
    const a = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 0 }, 10_000);
    const b = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 50_000 }, 10_000);
    expect(b.lm_studio_session_id).not.toBe(a.lm_studio_session_id);
  });

  it("uses separate bursts per model key", () => {
    const a = applyBurstDiagnosticsSessionIds(
      { model: "a", lms_timestamp_ms: 100, completion_tokens: 1 },
      60_000
    );
    const b = applyBurstDiagnosticsSessionIds(
      { model: "b", lms_timestamp_ms: 200, completion_tokens: 1 },
      60_000
    );
    expect(b.lm_studio_session_id).not.toBe(a.lm_studio_session_id);
  });

  it("skips when either id already set", () => {
    const out = applyBurstDiagnosticsSessionIds(
      { model: "m", lms_timestamp_ms: 1, conversation_id: "thread-abc" },
      180_000
    );
    expect(out.lm_studio_session_id).toBeUndefined();
    expect(out.conversation_id).toBe("thread-abc");
  });

  it("skips when only lm_studio_session_id is set", () => {
    const out = applyBurstDiagnosticsSessionIds(
      { model: "m", lms_timestamp_ms: 1, lm_studio_session_id: "resp_x" },
      180_000
    );
    expect(out.conversation_id).toBeUndefined();
    expect(out.lm_studio_session_id).toBe("resp_x");
  });

  it("returns unchanged when lms_timestamp_ms is not finite", () => {
    const base = { model: "m", completion_tokens: 1 };
    expect(
      applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: Number.NaN }, 60_000)
    ).toEqual({ ...base, lms_timestamp_ms: Number.NaN });
    expect(
      applyBurstDiagnosticsSessionIds(
        { ...base, lms_timestamp_ms: Number.POSITIVE_INFINITY },
        60_000
      )
    ).toEqual({ ...base, lms_timestamp_ms: Number.POSITIVE_INFINITY });
  });

  it("clamps gap below minimum to 15s", () => {
    const base = { model: "m", completion_tokens: 1 };
    const a = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 0 }, 5_000);
    const b = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 14_000 }, 5_000);
    expect(b.lm_studio_session_id).toBe(a.lm_studio_session_id);
    const c = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 29_001 }, 5_000);
    expect(c.lm_studio_session_id).not.toBe(a.lm_studio_session_id);
  });

  it("clamps gap above maximum to 1h", () => {
    const base = { model: "m", completion_tokens: 1 };
    const a = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 0 }, 9_999_999);
    const b = applyBurstDiagnosticsSessionIds(
      { ...base, lms_timestamp_ms: 3_500_000 },
      9_999_999
    );
    expect(b.lm_studio_session_id).toBe(a.lm_studio_session_id);
  });

  it("treats non-finite gap as default 180s window", () => {
    const base = { model: "m", completion_tokens: 1 };
    const a = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 0 }, Number.NaN);
    const b = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 60_000 }, Number.NaN);
    expect(b.lm_studio_session_id).toBe(a.lm_studio_session_id);
    const c = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 250_000 }, Number.NaN);
    expect(c.lm_studio_session_id).not.toBe(a.lm_studio_session_id);
  });

  it("uses model_path basename when present for burst key isolation", () => {
    const a = applyBurstDiagnosticsSessionIds(
      {
        model: "display-name",
        model_path: "/models/Alpha.gguf",
        lms_timestamp_ms: 100,
        completion_tokens: 1,
      },
      60_000
    );
    const b = applyBurstDiagnosticsSessionIds(
      {
        model: "other-display",
        model_path: "/models/Beta.gguf",
        lms_timestamp_ms: 200,
        completion_tokens: 1,
      },
      60_000
    );
    expect(b.lm_studio_session_id).not.toBe(a.lm_studio_session_id);
  });

  it("falls back to lowercased model when model_path has no basename key", () => {
    const out = applyBurstDiagnosticsSessionIds(
      { model: "UPPER", model_path: "   ", lms_timestamp_ms: 1, completion_tokens: 1 },
      60_000
    );
    expect(out.lm_studio_session_id).toMatch(/^lms_ses_/);
    const again = applyBurstDiagnosticsSessionIds(
      { model: "upper", model_path: "   ", lms_timestamp_ms: 2, completion_tokens: 1 },
      60_000
    );
    expect(again.lm_studio_session_id).toBe(out.lm_studio_session_id);
  });

  it("falls back to lowercased model when basename is empty after stripping extension", () => {
    const out = applyBurstDiagnosticsSessionIds(
      { model: "Zed", model_path: "/vol/.gguf", lms_timestamp_ms: 1, completion_tokens: 1 },
      60_000
    );
    expect(out.lm_studio_session_id).toMatch(/^lms_ses_/);
  });

  it("extends lastEventMs when reusing a burst with a later timestamp", () => {
    const base = { model: "m", completion_tokens: 1 };
    applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 1000 }, 60_000);
    const c = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 500 }, 60_000);
    const d = applyBurstDiagnosticsSessionIds({ ...base, lms_timestamp_ms: 2000 }, 60_000);
    expect(c.lm_studio_session_id).toBe(d.lm_studio_session_id);
  });
});
