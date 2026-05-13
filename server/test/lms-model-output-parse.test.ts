import { describe, expect, it } from "vitest";
import {
  LMS_DIAGNOSTICS_COMPLETION_PATH,
  mergeOutputCompletionWithInputContext,
  parseModelOutputCompletionFromDiagnosticsLine,
  parsePredictionInputFromDiagnosticsLine,
} from "../src/lmsModelOutputParse.js";

describe("parseModelOutputCompletionFromDiagnosticsLine", () => {
  it("parses LM Studio LLMPredictionStats camelCase and *Sec timing fields", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "typed-model",
        output: "done",
        stats: {
          promptTokensCount: 8,
          predictedTokensCount: 16,
          totalTokensCount: 24,
          tokensPerSecond: 12.5,
          timeToFirstTokenSec: 0.1,
          totalTimeSec: 2.5,
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p).toMatchObject({
      model: "typed-model",
      prompt_tokens: 8,
      completion_tokens: 16,
      total_tokens: 24,
      tps: 12.5,
      stream_elapsed_ms: 2500,
      time_to_first_token_ms: 100,
    });
  });

  it("parses llm.prediction.output with snake_case stats", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "my-model",
        output: "hi",
        stats: {
          prompt_tokens: 3,
          completion_tokens: 7,
          total_tokens: 10,
          tokens_per_second: 42.5,
          total_time_ms: 1200,
          time_to_first_token_ms: 80,
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p).toEqual({
      model: "my-model",
      prompt_tokens: 3,
      completion_tokens: 7,
      total_tokens: 10,
      tps: 42.5,
      stream_elapsed_ms: 1200,
      time_to_first_token_ms: 80,
      lms_timestamp_ms: 1_700_000_000_000,
    });
  });

  it("parses llama.cpp-style n_predict and load_ms", () => {
    const line = JSON.stringify({
      timestamp: 5,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "gguf-model",
        output: "ok",
        stats: {
          n_p_eval: 128,
          n_predict: 32,
          avg_tokens_per_second: 55,
          load_ms: 900,
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.model).toBe("gguf-model");
    expect(p?.prompt_tokens).toBe(128);
    expect(p?.completion_tokens).toBe(32);
    expect(p?.tps).toBe(55);
    expect(p?.stream_elapsed_ms).toBe(900);
  });

  it("coerces numeric stats sent as strings", () => {
    const line = JSON.stringify({
      timestamp: 9,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "str-stats",
        output: "x",
        stats: {
          prompt_tokens: "4",
          completion_tokens: "6",
          tokens_per_second: "88.5",
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.prompt_tokens).toBe(4);
    expect(p?.completion_tokens).toBe(6);
    expect(p?.tps).toBe(88.5);
  });

  it("returns null for server.log", () => {
    const line = JSON.stringify({
      timestamp: 1,
      data: { type: "server.log", content: "Prompt cache: using 1 / 100 tokens from cache" },
    });
    expect(parseModelOutputCompletionFromDiagnosticsLine(line)).toBeNull();
  });

  it("returns null when stats missing", () => {
    const line = JSON.stringify({
      timestamp: 1,
      data: { type: "llm.prediction.output", modelIdentifier: "m", output: "x" },
    });
    expect(parseModelOutputCompletionFromDiagnosticsLine(line)).toBeNull();
  });

  it("exports stable path constant for DB rows", () => {
    expect(LMS_DIAGNOSTICS_COMPLETION_PATH).toBe("lms_diagnostics/llm.prediction.output");
  });

  it("parses flattened root llm.prediction.output with statistics", () => {
    const line = JSON.stringify({
      timestamp: 1_704_000_000,
      type: "llm.prediction.output",
      model: "flat-model",
      statistics: { completion_tokens: 5, tokens_per_second: 10 },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.model).toBe("flat-model");
    expect(p?.completion_tokens).toBe(5);
    expect(p?.tps).toBe(10);
    expect(p?.lms_timestamp_ms).toBe(1_704_000_000_000);
  });

  it("uses modelPath basename when identifier missing", () => {
    const line = JSON.stringify({
      timestamp: 8,
      data: {
        type: "llm.prediction.output",
        modelPath: "/models/zoo/foo.gguf",
        stats: { n_predict: 2 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.model).toBe("foo");
    expect(p?.completion_tokens).toBe(2);
  });

  it("extracts conversation_id and lm_studio_session_id from data", () => {
    const line = JSON.stringify({
      timestamp: 1,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "m",
        conversation_id: "ui-thread-abcdefgh",
        response_id: "resp_test_abcdefgh",
        stats: { completion_tokens: 1 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.conversation_id).toBe("ui-thread-abcdefgh");
    expect(p?.lm_studio_session_id).toBe("resp_test_abcdefgh");
  });

  it("uses envelope id as session and fills conversation when missing", () => {
    const line = JSON.stringify({
      timestamp: 1,
      id: "chatcmpl-envelope123",
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "m",
        stats: { completion_tokens: 2 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.lm_studio_session_id).toBe("chatcmpl-envelope123");
    expect(p?.conversation_id).toBe("chatcmpl-envelope123");
  });

  it("reads thread and response ids from metadata", () => {
    const line = JSON.stringify({
      timestamp: 1,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "m",
        metadata: { threadId: "thread-z-abcdefgh", responseId: "resp_meta_abcdefgh" },
        stats: { completion_tokens: 1 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.conversation_id).toBe("thread-z-abcdefgh");
    expect(p?.lm_studio_session_id).toBe("resp_meta_abcdefgh");
  });

  it("extracts prompt_cached_tokens from diagnostics stats (nested prompt_tokens_details)", () => {
    const line = JSON.stringify({
      timestamp: 1,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "cache-model",
        stats: {
          completion_tokens: 3,
          prompt_tokens: 50,
          prompt_tokens_details: { cached_tokens: 20 },
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.prompt_cached_tokens).toBe(20);
    expect(p?.completion_tokens).toBe(3);
  });

  it("fills prompt_tokens from total_tokens minus completion", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "partial-total",
        stats: {
          completion_tokens: 30,
          total_tokens: 100,
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.completion_tokens).toBe(30);
    expect(p?.prompt_tokens).toBe(70);
    expect(p?.total_tokens).toBe(100);
  });

  it("estimates completion_tokens from tps and wall time when output count is absent", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "tps-only",
        stats: {
          avg_tokens_per_second: 100,
          load_ms: 2000,
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.tps).toBe(100);
    expect(p?.stream_elapsed_ms).toBe(2000);
    expect(p?.completion_tokens).toBe(200);
  });

  it("accepts timing-only LM stats (wall / TTFT) with no token counts", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "timing-only",
        stats: {
          totalTimeSec: 0.2,
          timeToFirstTokenSec: 0.05,
        },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.stream_elapsed_ms).toBe(200);
    expect(p?.time_to_first_token_ms).toBe(50);
    expect(p?.completion_tokens).toBeUndefined();
  });

  it("parses llm.prediction.input for model and optional prompt stats", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.input",
        modelIdentifier: "in-model",
        input: "hello",
        stats: { promptTokensCount: 12 },
      },
    });
    const p = parsePredictionInputFromDiagnosticsLine(line);
    expect(p).toMatchObject({
      model: "in-model",
      lms_timestamp_ms: 1_700_000_000_000,
      prompt_tokens: 12,
    });
  });

  it("merges output with prior input context for session and prompt", () => {
    const out = parseModelOutputCompletionFromDiagnosticsLine(
      JSON.stringify({
        timestamp: 1_700_000_000_200,
        data: {
          type: "llm.prediction.output",
          modelIdentifier: "m1",
          stats: { predictedTokensCount: 3 },
        },
      })
    );
    expect(out).not.toBeNull();
    const input = parsePredictionInputFromDiagnosticsLine(
      JSON.stringify({
        timestamp: 1_700_000_000_100,
        data: {
          type: "llm.prediction.input",
          modelIdentifier: "m1",
          conversation_id: "thread-aaaaaaaa",
          stats: { promptTokensCount: 10 },
        },
      })
    );
    expect(input).not.toBeNull();
    const merged = mergeOutputCompletionWithInputContext(out!, input!);
    expect(merged.conversation_id).toBe("thread-aaaaaaaa");
    expect(merged.prompt_tokens).toBe(10);
    expect(merged.completion_tokens).toBe(3);
    expect(merged.total_tokens).toBe(13);
  });

  it("maps long requestId to lm_studio_session_id when resp-style id missing", () => {
    const rid = "550e8400-e29b-41d4-a716-446655440000";
    const line = JSON.stringify({
      timestamp: 1,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "m",
        requestId: rid,
        stats: { completion_tokens: 1 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.lm_studio_session_id).toBe(rid);
    expect(p?.conversation_id).toBe(rid);
  });

  it("discovers thread id nested one level under prediction payload", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "m",
        client: { threadId: "thread-nested-abcdefghijkl" },
        stats: { completion_tokens: 1 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.conversation_id).toBe("thread-nested-abcdefghijkl");
  });

  it("salvages chatcmpl id nested under non-blob object", () => {
    const line = JSON.stringify({
      timestamp: 1_700_000_000_000,
      data: {
        type: "llm.prediction.output",
        modelIdentifier: "m",
        openai: { completion_id: "chatcmpl-salvage123456789" },
        stats: { completion_tokens: 1 },
      },
    });
    const p = parseModelOutputCompletionFromDiagnosticsLine(line);
    expect(p?.lm_studio_session_id).toContain("chatcmpl-salvage");
  });
});
