import { describe, expect, it } from "vitest";
import {
  effectiveProxyConversationIdForInsert,
  injectStreamIncludeUsageIntoJsonBody,
  LM_DASH_PROXY_CONVERSATION_HEADER,
  normalizeDashProxyConversationId,
  prepareProxyCompletionJsonBody,
  shouldInjectStreamUsageForProxyRequest,
  stripProxyConversationIdHeader,
} from "../src/proxyCompletionBody.js";

describe("shouldInjectStreamUsageForProxyRequest", () => {
  it("matches POST /v1/chat/completions with JSON", () => {
    expect(
      shouldInjectStreamUsageForProxyRequest(
        "POST",
        "/v1/chat/completions",
        "application/json"
      )
    ).toBe(true);
  });

  it("skips GET", () => {
    expect(
      shouldInjectStreamUsageForProxyRequest("GET", "/v1/chat/completions", "application/json")
    ).toBe(false);
  });

  it("skips non-completion paths", () => {
    expect(
      shouldInjectStreamUsageForProxyRequest("POST", "/v1/models", "application/json")
    ).toBe(false);
  });

  it("skips Responses API path (no chat stream_options rewrite)", () => {
    expect(
      shouldInjectStreamUsageForProxyRequest("POST", "/v1/responses", "application/json")
    ).toBe(false);
  });
});

describe("normalizeDashProxyConversationId", () => {
  it("rejects short strings", () => {
    expect(normalizeDashProxyConversationId("short")).toBeNull();
  });

  it("accepts 8-char id", () => {
    expect(normalizeDashProxyConversationId("12345678")).toBe("12345678");
  });
});

describe("stripProxyConversationIdHeader", () => {
  it("removes header and returns validated id", () => {
    const { headers, conversationId } = stripProxyConversationIdHeader({
      [LM_DASH_PROXY_CONVERSATION_HEADER]: "codex-thread-abcdefgh",
      "content-type": "application/json",
    });
    expect(conversationId).toBe("codex-thread-abcdefgh");
    expect(headers[LM_DASH_PROXY_CONVERSATION_HEADER]).toBeUndefined();
    expect(headers["content-type"]).toBe("application/json");
  });

  it("returns null for invalid length", () => {
    const { headers, conversationId } = stripProxyConversationIdHeader({
      [LM_DASH_PROXY_CONVERSATION_HEADER]: "1234567",
    });
    expect(conversationId).toBeNull();
    expect(headers[LM_DASH_PROXY_CONVERSATION_HEADER]).toBeUndefined();
  });
});

describe("prepareProxyCompletionJsonBody", () => {
  it("adds stream_options.include_usage when stream is true", () => {
    const raw = JSON.stringify({
      model: "gpt-4",
      messages: [{ role: "user", content: "hi" }],
      stream: true,
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    const out = JSON.parse(prep.upstreamBodyUtf8) as Record<string, unknown>;
    expect(out.stream).toBe(true);
    expect(out.stream_options).toEqual({ include_usage: true });
    expect(prep.bodyConversationId).toBeNull();
  });

  it("strips dash_conversation_id and does not forward it", () => {
    const raw = JSON.stringify({
      stream: true,
      dash_conversation_id: "my-thread-abcdefgh",
      messages: [],
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    const out = JSON.parse(prep.upstreamBodyUtf8) as Record<string, unknown>;
    expect(prep.bodyConversationId).toBe("my-thread-abcdefgh");
    expect(out.dash_conversation_id).toBeUndefined();
    expect(out.stream_options).toEqual({ include_usage: true });
  });

  it("strips _lmDashConversationId when dash_conversation_id absent", () => {
    const raw = JSON.stringify({
      stream: true,
      _lmDashConversationId: "legacy-id-abcdefgh",
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    const out = JSON.parse(prep.upstreamBodyUtf8) as Record<string, unknown>;
    expect(prep.bodyConversationId).toBe("legacy-id-abcdefgh");
    expect(out._lmDashConversationId).toBeUndefined();
  });

  it("prefers dash_conversation_id over legacy when both set", () => {
    const raw = JSON.stringify({
      stream: true,
      dash_conversation_id: "primary-abcdefgh",
      _lmDashConversationId: "secondary-abcdefgh",
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    expect(prep.bodyConversationId).toBe("primary-abcdefgh");
    const out = JSON.parse(prep.upstreamBodyUtf8) as Record<string, unknown>;
    expect(out.dash_conversation_id).toBeUndefined();
    expect(out._lmDashConversationId).toBeUndefined();
  });

  it("merges existing stream_options", () => {
    const raw = JSON.stringify({
      stream: true,
      stream_options: { foo: 1 },
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    const out = JSON.parse(prep.upstreamBodyUtf8) as Record<string, unknown>;
    expect(out.stream_options).toEqual({ foo: 1, include_usage: true });
  });

  it("forces include_usage true when client sent false", () => {
    const raw = JSON.stringify({
      stream: true,
      stream_options: { include_usage: false },
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    const out = JSON.parse(prep.upstreamBodyUtf8) as Record<string, unknown>;
    expect(out.stream_options).toEqual({ include_usage: true });
  });

  it("leaves non-stream bodies unchanged except strip of dash fields", () => {
    const raw = JSON.stringify({
      stream: false,
      model: "x",
      dash_conversation_id: "thr-abcdefgh",
    });
    const prep = prepareProxyCompletionJsonBody(raw);
    expect(JSON.parse(prep.upstreamBodyUtf8)).toEqual({ stream: false, model: "x" });
    expect(prep.bodyConversationId).toBe("thr-abcdefgh");
  });

  it("returns original on invalid JSON", () => {
    const raw = "{not json";
    const prep = prepareProxyCompletionJsonBody(raw);
    expect(prep.upstreamBodyUtf8).toBe(raw);
    expect(prep.bodyConversationId).toBeNull();
  });
});

describe("injectStreamIncludeUsageIntoJsonBody", () => {
  it("delegates to prepare upstream body", () => {
    const raw = JSON.stringify({ stream: true, messages: [] });
    expect(injectStreamIncludeUsageIntoJsonBody(raw)).toBe(
      prepareProxyCompletionJsonBody(raw).upstreamBodyUtf8
    );
  });
});

describe("effectiveProxyConversationIdForInsert", () => {
  it("uses explicit when set", () => {
    expect(
      effectiveProxyConversationIdForInsert(true, "explicit-abcdefgh", "chatcmpl-zzz")
    ).toBe("explicit-abcdefgh");
  });

  it("falls back to lm session id only when via_proxy", () => {
    expect(effectiveProxyConversationIdForInsert(true, null, "resp_abc")).toBe("resp_abc");
    expect(effectiveProxyConversationIdForInsert(true, "", "resp_abc")).toBe("resp_abc");
  });

  it("does not fall back when not via_proxy", () => {
    expect(effectiveProxyConversationIdForInsert(false, null, "resp_abc")).toBeUndefined();
  });

  it("returns undefined when via_proxy and no ids", () => {
    expect(effectiveProxyConversationIdForInsert(true, null, null)).toBeUndefined();
  });
});
