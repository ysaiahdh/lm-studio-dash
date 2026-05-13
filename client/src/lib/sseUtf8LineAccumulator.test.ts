import { describe, expect, it } from "vitest";
import {
  appendUtf8ChunkEmitCompleteLines,
  type SseUtf8LineBuffer,
} from "./sseUtf8LineAccumulator";

describe("appendUtf8ChunkEmitCompleteLines (client)", () => {
  it("caps carry like the server helper", () => {
    const buf: SseUtf8LineBuffer = { carry: "" };
    const lines: string[] = [];
    appendUtf8ChunkEmitCompleteLines(buf, "y".repeat(20) + "\n", 10, (l) => lines.push(l));
    expect(lines.length).toBe(1);
    expect(lines[0]?.length).toBe(9);
  });
});
