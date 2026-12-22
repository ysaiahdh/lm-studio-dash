import { describe, expect, it } from "vitest";
import { isTrustedLocalNetworkPeer, stripIpv4MappedPrefix } from "../src/auth.js";

describe("stripIpv4MappedPrefix", () => {
  it("unwraps ::ffff: IPv4-mapped form", () => {
    expect(stripIpv4MappedPrefix("::ffff:192.168.1.2")).toBe("192.168.1.2");
  });
});

describe("isTrustedLocalNetworkPeer", () => {
  it("accepts loopback", () => {
    expect(isTrustedLocalNetworkPeer("127.0.0.1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("::1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("::ffff:127.0.0.1")).toBe(true);
  });

  it("accepts RFC1918 and IPv4 link-local", () => {
    expect(isTrustedLocalNetworkPeer("10.0.0.1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("172.20.1.1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("192.168.4.9")).toBe(true);
    expect(isTrustedLocalNetworkPeer("169.254.88.1")).toBe(true);
  });

  it("accepts Tailscale CGNAT range 100.64.0.0/10", () => {
    expect(isTrustedLocalNetworkPeer("100.64.0.1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("100.93.96.47")).toBe(true);
    expect(isTrustedLocalNetworkPeer("::ffff:100.127.255.254")).toBe(true);
  });

  it("rejects addresses outside the Tailscale CGNAT range", () => {
    expect(isTrustedLocalNetworkPeer("100.63.255.255")).toBe(false);
    expect(isTrustedLocalNetworkPeer("100.128.0.1")).toBe(false);
  });

  it("rejects public IPv4", () => {
    expect(isTrustedLocalNetworkPeer("8.8.8.8")).toBe(false);
    expect(isTrustedLocalNetworkPeer("203.0.113.1")).toBe(false);
  });

  it("accepts IPv6 link-local and ULA-ish first hextet", () => {
    expect(isTrustedLocalNetworkPeer("fe80::1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("fd12:3456::1")).toBe(true);
    expect(isTrustedLocalNetworkPeer("fc00::1")).toBe(true);
  });
});
