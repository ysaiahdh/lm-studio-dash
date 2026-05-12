import { env } from "./env.js";
import { loadServerPrefs } from "./serverPrefs.js";

export function effectiveProxyEnabled(): boolean {
  const o = loadServerPrefs().runtime?.proxyEnabled;
  if (typeof o === "boolean") return o;
  return env.PROXY_ENABLED;
}

export function effectiveProxyPort(): number {
  const p = loadServerPrefs().runtime?.proxyPort;
  if (typeof p === "number" && Number.isFinite(p) && p >= 1 && p <= 65535) {
    return Math.floor(p);
  }
  return env.PROXY_PORT ?? 8788;
}

export function effectiveLmApiToken(): string | undefined {
  const t = loadServerPrefs().runtime?.lmApiToken;
  if (typeof t === "string" && t.trim().length > 0) return t.trim();
  const e = env.LM_API_TOKEN?.trim();
  return e && e.length > 0 ? e : undefined;
}

export function proxyEnabledOverriddenByPrefs(): boolean {
  return typeof loadServerPrefs().runtime?.proxyEnabled === "boolean";
}

export function lmApiTokenOverriddenByPrefs(): boolean {
  return typeof loadServerPrefs().runtime?.lmApiToken === "string";
}
