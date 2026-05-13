import { describe, expect, it } from "vitest";
import {
  appendUtf8ChunkEmitCompleteLines,
  type SseUtf8LineBuffer,
} from "../src/sseUtf8LineAccumulator.js";

describe("appendUtf8ChunkEmitCompleteLines", () => {
  it("buffers partial lines and emits complete ones", () => {
    const buf: SseUtf8LineBuffer = { carry: "" };
    const lines: string[] = [];
    appendUtf8ChunkEmitCompleteLines(buf, "aa\nbb\n", 100, (l) => lines.push(l));
    expect(lines).toEqual(["aa", "bb"]);
    expect(buf.carry).toBe("");
  });

  it("caps carry growth", () => {
    const buf: SseUtf8LineBuffer = { carry: "" };
    const lines: string[] = [];
    appendUtf8ChunkEmitCompleteLines(buf, "x".repeat(20) + "\n", 10, (l) => lines.push(l));
    expect(lines.length).toBe(1);
    expect(lines[0]?.length).toBe(9);
  });
});
