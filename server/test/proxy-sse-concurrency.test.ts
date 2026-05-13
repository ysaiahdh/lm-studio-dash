/**
 * Documents concurrent SSE proxy behaviour: one Node `http.Server`, per-connection
 * rollup state (no full-stream buffer), and completion inserts via a queued writer.
 * Run under load with: clinic flame / clinic doctor — see package scripts if added.
 */
import { describe, expect, it } from "vitest";
import { emptySseRollupState, ingestSseDataLineIntoRollup } from "../src/sseCompletion.js";

describe("proxy SSE concurrency model (unit smoke)", () => {
  it("keeps independent rollup state per logical stream simulation", () => {
    const a = emptySseRollupState();
    const b = emptySseRollupState();
    ingestSseDataLineIntoRollup(
      `data: ${JSON.stringify({ id: "chatcmpl-a", choices: [{ delta: { content: "x" } }] })}\n`,
      a,
    );
    ingestSseDataLineIntoRollup(
      `data: ${JSON.stringify({ id: "chatcmpl-b", choices: [{ delta: { content: "y" } }] })}\n`,
      b,
    );
    expect(a.lmStudioSessionId).toBe("chatcmpl-a");
    expect(b.lmStudioSessionId).toBe("chatcmpl-b");
  });
});
