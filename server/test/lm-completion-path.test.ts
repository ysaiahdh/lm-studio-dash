import { describe, expect, it } from "vitest";
import {
  isLmCompletionPath,
  isLmStudioChatCompletionPath,
  isOpenAiResponsesApiPath,
} from "../src/lmCompletionPath.js";

describe("isLmStudioChatCompletionPath", () => {
  it("matches chat completions", () => {
    expect(isLmStudioChatCompletionPath("/v1/chat/completions")).toBe(true);
  });

  it("does not match Responses API", () => {
    expect(isLmStudioChatCompletionPath("/v1/responses")).toBe(false);
  });
});

describe("isOpenAiResponsesApiPath", () => {
  it("matches POST path with query", () => {
    expect(isOpenAiResponsesApiPath("/v1/responses?foo=1")).toBe(true);
  });

  it("matches bare responses segment before query", () => {
    expect(isOpenAiResponsesApiPath("/responses")).toBe(true);
  });

  it("rejects models list", () => {
    expect(isOpenAiResponsesApiPath("/v1/models")).toBe(false);
  });
});

describe("isLmCompletionPath", () => {
  it("includes chat and responses routes", () => {
    expect(isLmCompletionPath("/v1/chat/completions")).toBe(true);
    expect(isLmCompletionPath("/v1/responses")).toBe(true);
  });
});
