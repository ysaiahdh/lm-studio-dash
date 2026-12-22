import type { FastifyRequest } from "fastify";
import { env } from "./env.js";

function isLoopbackTcpPeer(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

/** Strip IPv4-mapped IPv6 prefix (::ffff:x.x.x.x). */
export function stripIpv4MappedPrefix(addr: string): string {
  return addr.startsWith("::ffff:") ? addr.slice(7) : addr;
}

function parseIpv4Octets(addr: string): [number, number, number, number] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(addr);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) return null;
  return [parts[0]!, parts[1]!, parts[2]!, parts[3]!];
}

function isRfc1918OrIpv4LinkLocal(octets: [number, number, number, number]): boolean {
  const [b0, b1] = octets;
  if (b0 === 10) return true;
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true;
  if (b0 === 192 && b1 === 168) return true;
  if (b0 === 169 && b1 === 254) return true;
  return false;
}

/** Tailscale / CGNAT range 100.64.0.0/10 (100.64.0.0 – 100.127.255.255). */
function isTailscaleCgnat(octets: [number, number, number, number]): boolean {
  return octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127;
}

/**
 * True when the TCP peer is loopback, RFC1918, IPv4 link-local, Tailscale/CNAT (100.64.0.0/10),
 * IPv6 link-local (fe80::/10), or IPv6 ULA (fc00::/7) — typical LAN or tailnet peer.
 * Used only when `X-Forwarded-For` is absent.
 */
export function isTrustedLocalNetworkPeer(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = stripIpv4MappedPrefix(addr);
  if (isLoopbackTcpPeer(a)) return true;

  const v4 = parseIpv4Octets(a);
  if (v4) return isRfc1918OrIpv4LinkLocal(v4) || isTailscaleCgnat(v4);

  const lower = a.toLowerCase();
  if (lower.startsWith("fe80:")) return true;
  const first = lower.split(":")[0] ?? "";
  if (/^f[c-d][0-9a-f]{0,3}$/i.test(first)) return true;
  return false;
}

function extractKey(req: FastifyRequest): string | undefined {
  const header = req.headers["x-api-key"];
  if (typeof header === "string" && header.length > 0) return header;
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice("Bearer ".length).trim();
  return undefined;
}

/**
 * Browser often omits X-API-Key. On a trusted local TCP hop (loopback, or private LAN when enabled),
 * inject the server API_KEY so the dashboard works from other machines on the LAN without pasting a key.
 * Skips when X-Forwarded-For is set so reverse-proxy + WAN is not accidentally opened.
 */
export function maybeInjectTrustedLocalApiKey(req: FastifyRequest): void {
  if (!env.API_KEY || env.API_KEY.length === 0) return;
  if (extractKey(req)) return;
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim().length > 0) return;
  const peer = req.socket.remoteAddress;
  const trusted = env.LM_DASH_TRUST_PRIVATE_NETWORK_FOR_API_KEY
    ? isTrustedLocalNetworkPeer(peer)
    : isLoopbackTcpPeer(peer);
  if (!trusted) return;
  req.headers["x-api-key"] = env.API_KEY;
}

export function assertReadAuth(req: FastifyRequest): void {
  if (!env.REQUIRE_API_KEY_FOR_READS) return;
  assertApiKey(req);
}

/** When `API_KEY` is unset, mutations are allowed (trust your network). When set, require a matching key. */
export function assertWriteAuth(req: FastifyRequest): void {
  if (!env.API_KEY || env.API_KEY.length === 0) return;
  assertApiKey(req);
}

export function assertApiKey(req: FastifyRequest): void {
  const key = extractKey(req);
  if (!key || key !== env.API_KEY) {
    const err = new Error("Unauthorized");
    (err as { statusCode?: number }).statusCode = 401;
    throw err;
  }
}
