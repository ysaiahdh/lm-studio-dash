import { timingSafeEqual } from "node:crypto";
import type http from "node:http";
import type { RuntimePrefs } from "./serverPrefs.js";

export const DEFAULT_PROXY_BASIC_USER = "root";
export const DEFAULT_PROXY_BASIC_PASSWORD = "password";

/** Header clients send for optional shared-secret gate (never forwarded upstream). */
export const PROXY_INBOUND_KEY_HEADER = "x-lm-dash-proxy-key";

function timingSafeEqualUtf8(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

function parseBasicAuth(
  authorization: string | undefined
): { user: string; pass: string } | null {
  if (!authorization?.startsWith("Basic ")) return null;
  let decoded: string;
  try {
    decoded = Buffer.from(authorization.slice(6).trim(), "base64").toString("utf8");
  } catch {
    return null;
  }
  const i = decoded.indexOf(":");
  if (i === -1) return { user: decoded, pass: "" };
  return { user: decoded.slice(0, i), pass: decoded.slice(i + 1) };
}

export function effectiveProxyBasicUser(runtime: RuntimePrefs | undefined): string {
  const u = runtime?.proxyBasicUser;
  if (typeof u === "string" && u.length > 0) return u;
  return DEFAULT_PROXY_BASIC_USER;
}

export function effectiveProxyBasicPassword(runtime: RuntimePrefs | undefined): string {
  const p = runtime?.proxyBasicPassword;
  if (typeof p === "string" && p.length > 0) return p;
  return DEFAULT_PROXY_BASIC_PASSWORD;
}

export function effectiveProxyInboundKey(runtime: RuntimePrefs | undefined): string | undefined {
  const k = runtime?.proxyInboundKey;
  if (typeof k !== "string") return undefined;
  const t = k.trim();
  return t.length > 0 ? t : undefined;
}

export type ProxyInboundAuthOk = {
  ok: true;
  /** Strip client Authorization before upstream (consumed by proxy Basic gate). */
  stripClientAuthorization: boolean;
};

export type ProxyInboundAuthFail = {
  ok: false;
  status: number;
  headers: http.OutgoingHttpHeaders;
  body: string;
};

/**
 * Validates optional LM proxy inbound auth. Caller strips `PROXY_INBOUND_KEY_HEADER` from upstream headers always.
 */
export function checkProxyInboundAuth(
  headers: http.IncomingHttpHeaders,
  runtime: RuntimePrefs | undefined
): ProxyInboundAuthOk | ProxyInboundAuthFail {
  const basicOn = runtime?.proxyBasicAuthEnabled === true;
  const inboundKey = effectiveProxyInboundKey(runtime);

  if (inboundKey) {
    const sent = headers[PROXY_INBOUND_KEY_HEADER];
    const v = Array.isArray(sent) ? sent[0] : sent;
    const raw = typeof v === "string" ? v.trim() : "";
    if (!raw || !timingSafeEqualUtf8(raw, inboundKey)) {
      return {
        ok: false,
        status: 401,
        headers: { "content-type": "text/plain; charset=utf-8" },
        body: "Unauthorized (proxy key)\n",
      };
    }
  }

  if (basicOn) {
    const auth = headers.authorization;
    const authStr = Array.isArray(auth) ? auth[0] : auth;
    const parsed = parseBasicAuth(
      typeof authStr === "string" && authStr.length > 0 ? authStr : undefined
    );
    const wantUser = effectiveProxyBasicUser(runtime);
    const wantPass = effectiveProxyBasicPassword(runtime);
    if (
      !parsed ||
      !timingSafeEqualUtf8(parsed.user, wantUser) ||
      !timingSafeEqualUtf8(parsed.pass, wantPass)
    ) {
      return {
        ok: false,
        status: 401,
        headers: {
          "content-type": "text/plain; charset=utf-8",
          "www-authenticate": 'Basic realm="LM Studio dash proxy"',
        },
        body: "Unauthorized\n",
      };
    }
    return { ok: true, stripClientAuthorization: true };
  }

  return { ok: true, stripClientAuthorization: false };
}
