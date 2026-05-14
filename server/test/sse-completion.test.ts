import { describe, expect, it } from "vitest";
import {
  extractLmStudioSessionIdFromSseBuffer,
  extractTpsFromOpenAiStyleChunk,
  extractUsageFromSseChunk,
  openAiStyleSseChunkHasStreamedToken,
  parseUsageFromSseBuffer,
  pickLmStudioSessionId,
  withFallbackStreamTps,
  consumeSseUtf8ForFirstStreamedToken,
  type SseLineCarry,
} from "../src/sseCompletion.js";

describe("extractUsageFromSseChunk", () => {
  it("accepts snake_case usage", () => {
    expect(
      extractUsageFromSseChunk({
        model: "m1",
        usage: { prompt_tokens: 2, completion_tokens: 5, total_tokens: 7 },
        stats: { tokens_per_second: 10.5 },
      })
    ).toEqual({
        model: "m1",
        prompt_tokens: 2,
        completion_tokens: 5,
        total_tokens: 7,
        tps: 10.5,
      });
  });

  it("derives completion_tokens from total when completion is missing", () => {
    expect(
      extractUsageFromSseChunk({
        usage: { prompt_tokens: 3, total_tokens: 11 },
      })
    ).toMatchObject({
      prompt_tokens: 3,
      completion_tokens: 8,
      total_tokens: 11,
    });
  });

  it("accepts camelCase usage fields", () => {
    expect(
      extractUsageFromSseChunk({
        usage: { promptTokens: 1, completionTokens: 4, totalTokens: 5 },
      })
    ).toMatchObject({
      prompt_tokens: 1,
      completion_tokens: 4,
      total_tokens: 5,
    });
  });

  it("reads Responses API usage from nested response on response.completed", () => {
    expect(
      extractUsageFromSseChunk({
        type: "response.completed",
        response: {
          id: "resp_abc",
          model: "gpt-5.4",
          usage: { input_tokens: 37, output_tokens: 11, total_tokens: 48 },
        },
      })
    ).toEqual({
      model: "gpt-5.4",
      prompt_tokens: 37,
      completion_tokens: 11,
      total_tokens: 48,
      tps: undefined,
      prompt_cached_tokens: undefined,
    });
  });

  it("reads Responses API usage from root usage object", () => {
    expect(
      extractUsageFromSseChunk({
        id: "resp_xyz",
        model: "m",
        usage: { input_tokens: 3, output_tokens: 4, total_tokens: 7 },
      })
    ).toMatchObject({
      model: "m",
      prompt_tokens: 3,
      completion_tokens: 4,
      total_tokens: 7,
    });
  });

  it("reads usage from choices[0] when root usage is absent", () => {
    expect(
      extractUsageFromSseChunk({
        choices: [
          {
            finish_reason: "stop",
            usage: {
              prompt_tokens: 10,
              completion_tokens: 5,
              total_tokens: 15,
            },
          },
        ],
      }),
    ).toMatchObject({
      prompt_tokens: 10,
      completion_tokens: 5,
      total_tokens: 15,
    });
  });
});

describe("extractTpsFromOpenAiStyleChunk", () => {
  it("reads predicted_tokens_per_second from stats", () => {
    expect(
      extractTpsFromOpenAiStyleChunk({
        choices: [{ delta: { content: "x" } }],
        stats: { predicted_tokens_per_second: 88.5 },
      })
    ).toBe(88.5);
  });

  it("reads tokens_per_second from choices[0].stats", () => {
    expect(
      extractTpsFromOpenAiStyleChunk({
        choices: [{ stats: { tokens_per_second: 120 } }],
      }),
    ).toBe(120);
  });
});

describe("withFallbackStreamTps", () => {
  it("fills tps from stream duration when stats are missing", () => {
    expect(
      withFallbackStreamTps(
        { prompt_tokens: 1, completion_tokens: 100, total_tokens: 101 },
        2000
      ).tps
    ).toBeCloseTo(50, 5);
  });

  it("does not override a finite tps from LM", () => {
    expect(
      withFallbackStreamTps(
        { prompt_tokens: 1, completion_tokens: 100, tps: 40, total_tokens: 101 },
        2000
      ).tps
    ).toBe(40);
  });

  it("skips fallback when stream is too short", () => {
    expect(
      withFallbackStreamTps({ prompt_tokens: 1, completion_tokens: 100, total_tokens: 101 }, 20).tps
    ).toBeUndefined();
  });
});

describe("pickLmStudioSessionId", () => {
  it("prefers response_id over id", () => {
    expect(
      pickLmStudioSessionId({
        id: "chatcmpl-aaa",
        response_id: "resp_bbb",
      })
    ).toBe("resp_bbb");
  });

  it("falls back to id", () => {
    expect(pickLmStudioSessionId({ id: "chatcmpl-zzz" })).toBe("chatcmpl-zzz");
  });

  it("reads response.id from nested response (LM server response.completed shape)", () => {
    expect(
      pickLmStudioSessionId({
        type: "response.completed",
        response: { id: "resp_f03ffb2a8aa6bb4be87545fbc71ea52933b4b00f8a0bd8e4" },
      })
    ).toBe("resp_f03ffb2a8aa6bb4be87545fbc71ea52933b4b00f8a0bd8e4");
  });
});

describe("extractLmStudioSessionIdFromSseBuffer", () => {
  it("reads first data line carrying id", () => {
    const sse =
      `data: ${JSON.stringify({ id: "chatcmpl-first", choices: [{ delta: { content: "a" } }] })}\n\n` +
      `data: ${JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } })}\n\n`;
    expect(extractLmStudioSessionIdFromSseBuffer(sse)).toBe("chatcmpl-first");
  });

  it("reads resp_ id from nested response when root id is absent", () => {
    const rid = "resp_f03ffb2a8aa6bb4be87545fbc71ea52933b4b00f8a0bd8e4";
    const sse =
      `data: ${JSON.stringify({ usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 } })}\n\n` +
      `data: ${JSON.stringify({ type: "response.completed", response: { id: rid } })}\n\n`;
    expect(extractLmStudioSessionIdFromSseBuffer(sse)).toBe(rid);
  });
});

describe("openAiStyleSseChunkHasStreamedToken", () => {
  it("detects Responses API output_text.delta", () => {
    expect(
      openAiStyleSseChunkHasStreamedToken({
        type: "response.output_text.delta",
        delta: "Hi",
      })
    ).toBe(true);
    expect(
      openAiStyleSseChunkHasStreamedToken({
        type: "response.output_text.delta",
        delta: "",
      })
    ).toBe(false);
  });
});

describe("consumeSseUtf8ForFirstStreamedToken", () => {
  it("detects first streamed token across chunk boundaries", () => {
    const carry: SseLineCarry = { buf: "" };
    const part1 = `data: ${JSON.stringify({ choices: [{ delta: { role: "assistant" } }] })}\n\nda`;
    expect(consumeSseUtf8ForFirstStreamedToken(carry, part1)).toBe(false);
    const part2 = `ta: ${JSON.stringify({ choices: [{ delta: { content: "hi" } }] })}\n\n`;
    expect(consumeSseUtf8ForFirstStreamedToken(carry, part2)).toBe(true);
    expect(consumeSseUtf8ForFirstStreamedToken(carry, "ignored")).toBe(false);
  });

  it("treats reasoning_content as streamed output", () => {
    const carry: SseLineCarry = { buf: "" };
    const line = `data: ${JSON.stringify({
      choices: [{ delta: { reasoning_content: "think" } }],
    })}\n\n`;
    expect(consumeSseUtf8ForFirstStreamedToken(carry, line)).toBe(true);
  });

  it("detects Responses API output_text.delta", () => {
    const carry: SseLineCarry = { buf: "" };
    const line = `data: ${JSON.stringify({
      type: "response.output_text.delta",
      item_id: "msg_1",
      delta: "Hi",
    })}\n\n`;
    expect(consumeSseUtf8ForFirstStreamedToken(carry, line)).toBe(true);
  });
});

describe("parseUsageFromSseBuffer", () => {
  it("uses the last data line that contains usage (not only the final JSON line)", () => {
    const withUsage = {
      choices: [{ delta: {} }],
      usage: { prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
      stats: { tokens_per_second: 9 },
    };
    const lastNoUsage = { choices: [{ delta: {}, finish_reason: "stop" }] };
    const sse =
      `data: ${JSON.stringify({ choices: [{ delta: { content: "a" } }] })}\n\n` +
      `data: ${JSON.stringify(withUsage)}\n\n` +
      `data: ${JSON.stringify(lastNoUsage)}\n\n` +
      `data: [DONE]\n\n`;
    expect(parseUsageFromSseBuffer(sse)).toMatchObject({
      prompt_tokens: 1,
      completion_tokens: 2,
      tps: 9,
    });
  });

  it("rolls up usage from Responses API response.completed line", () => {
    const delta = { type: "response.output_text.delta", item_id: "msg_1", delta: "x" };
    const completed = {
      type: "response.completed",
      response: {
        id: "resp_1",
        model: "gpt-5.4",
        usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 },
      },
    };
    const sse =
      `data: ${JSON.stringify(delta)}\n\n` +
      `data: ${JSON.stringify(completed)}\n\n` +
      `data: [DONE]\n\n`;
    expect(parseUsageFromSseBuffer(sse)).toMatchObject({
      prompt_tokens: 2,
      completion_tokens: 3,
      total_tokens: 5,
      model: "gpt-5.4",
    });
  });

  it("merges TPS from an earlier delta chunk when the usage chunk has no stats", () => {
    const delta = { choices: [{ delta: { content: "hi" } }], stats: { tokens_per_second: 33.3 } };
    const usageOnly = {
      choices: [{ delta: {}, finish_reason: "stop" }],
      usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
    };
    const sse =
      `data: ${JSON.stringify(delta)}\n\n` +
      `data: ${JSON.stringify(usageOnly)}\n\n` +
      `data: [DONE]\n\n`;
    expect(parseUsageFromSseBuffer(sse)).toMatchObject({
      prompt_tokens: 2,
      completion_tokens: 3,
      tps: 33.3,
    });
  });
});
