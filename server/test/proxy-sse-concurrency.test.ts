/**
 * Documents SSE rollup behaviour used by dashboard chat (`/api/lm/chat-stream`) for
 * transcript snapshots: independent rollup state per stream. The HTTP proxy forwards bytes only.
 */
import { describe, expect, it } from "vitest";
import { emptySseRollupState, ingestSseDataLineIntoRollup } from "../src/sseCompletion.js";

describe("SSE rollup concurrency (unit smoke)", () => {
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
