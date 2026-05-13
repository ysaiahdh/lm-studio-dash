import type http from "node:http";
import { isLmStudioChatCompletionPath } from "./lmCompletionPath.js";

/** Max JSON body buffered for `stream_options` injection (OpenAI-style clients omit `include_usage`). */
export const PROXY_COMPLETION_JSON_BODY_MAX_BYTES = 4 * 1024 * 1024;

/** Incoming only — stripped before upstream so LM Studio never sees it. */
export const LM_DASH_PROXY_CONVERSATION_HEADER = "x-lm-dash-conversation-id";

const CID_LEN_MIN = 8;
const CID_LEN_MAX = 128;

/** Aligns with dashboard `POST /api/lm/chat-stream` `conversation_id` zod rule. */
export function normalizeDashProxyConversationId(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const t = raw.trim();
  if (t.length < CID_LEN_MIN || t.length > CID_LEN_MAX) return null;
  return t;
}

/**
 * Removes dashboard-only conversation header from the copy forwarded upstream.
 * Node lowercases HTTP/1 header keys on `IncomingMessage`.
 */
export function stripProxyConversationIdHeader(
  headers: http.OutgoingHttpHeaders
): { headers: http.OutgoingHttpHeaders; conversationId: string | null } {
  const out: http.OutgoingHttpHeaders = { ...headers };
  const v = out[LM_DASH_PROXY_CONVERSATION_HEADER];
  delete out[LM_DASH_PROXY_CONVERSATION_HEADER];
  const s = Array.isArray(v) ? v[0] : v;
  const conversationId = typeof s === "string" ? normalizeDashProxyConversationId(s) : null;
  return { headers: out, conversationId };
}

export function shouldInjectStreamUsageForProxyRequest(
  method: string | undefined,
  pathWithQuery: string,
  contentType: string | undefined
): boolean {
  const m = (method || "GET").toUpperCase();
  if (m !== "POST" && m !== "PUT" && m !== "PATCH") return false;
  if (!isLmStudioChatCompletionPath(pathWithQuery)) return false;
  const ct = (contentType || "").toLowerCase();
  return ct.includes("application/json");
}

export type PreparedProxyCompletionBody = {
  upstreamBodyUtf8: string;
  /** From JSON only; caller merges with header (header wins). */
  bodyConversationId: string | null;
};

/**
 * Single parse/stringify for proxied completion JSON:
 * - Ensures `stream_options.include_usage` when `stream === true`
 * - Reads optional `dash_conversation_id` or `_lmDashConversationId`, validates length, strips from upstream payload
 */
export function prepareProxyCompletionJsonBody(bodyUtf8: string): PreparedProxyCompletionBody {
  const trimmed = bodyUtf8.trim();
  if (!trimmed) {
    return { upstreamBodyUtf8: bodyUtf8, bodyConversationId: null };
  }
  try {
    const obj = JSON.parse(trimmed) as unknown;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { upstreamBodyUtf8: bodyUtf8, bodyConversationId: null };
    }
    const root = obj as Record<string, unknown>;
    let bodyConversationId: string | null = null;
    const dashKey = "dash_conversation_id";
    const legacyKey = "_lmDashConversationId";
    if (typeof root[dashKey] === "string") {
      bodyConversationId = normalizeDashProxyConversationId(root[dashKey] as string);
      delete root[dashKey];
    }
    if (typeof root[legacyKey] === "string") {
      const c = normalizeDashProxyConversationId(root[legacyKey] as string);
      if (!bodyConversationId && c) bodyConversationId = c;
      delete root[legacyKey];
    }
    if (root.stream === true) {
      const existing = root.stream_options;
      const so: Record<string, unknown> =
        existing && typeof existing === "object" && !Array.isArray(existing)
          ? { ...(existing as Record<string, unknown>) }
          : {};
      so.include_usage = true;
      root.stream_options = so;
    }
    return { upstreamBodyUtf8: JSON.stringify(obj), bodyConversationId };
  } catch {
    return { upstreamBodyUtf8: bodyUtf8, bodyConversationId: null };
  }
}

/**
 * @deprecated Use {@link prepareProxyCompletionJsonBody} (single parse). Kept for narrow call sites / tests.
 */
export function injectStreamIncludeUsageIntoJsonBody(bodyUtf8: string): string {
  return prepareProxyCompletionJsonBody(bodyUtf8).upstreamBodyUtf8;
}

/**
 * Final `conversation_id` for DB: explicit client value, else for proxy-only rows LM session id when present.
 */
export function effectiveProxyConversationIdForInsert(
  viaProxy: boolean,
  explicit: string | null | undefined,
  lmStudioSessionId: string | null | undefined
): string | undefined {
  const e = typeof explicit === "string" ? explicit.trim() : "";
  if (e.length > 0) return e;
  if (viaProxy) {
    const s = typeof lmStudioSessionId === "string" ? lmStudioSessionId.trim() : "";
    if (s.length > 0) return s;
  }
  return undefined;
}
