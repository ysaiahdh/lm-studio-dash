import { describe, expect, it } from "vitest";
import {
  checkProxyInboundAuth,
  DEFAULT_PROXY_BASIC_PASSWORD,
  DEFAULT_PROXY_BASIC_USER,
  effectiveProxyBasicPassword,
  effectiveProxyBasicUser,
  effectiveProxyInboundKey,
} from "../src/proxyInboundAuth.js";
import type { RuntimePrefs } from "../src/serverPrefs.js";

describe("proxyInboundAuth", () => {
  it("defaults user and password when basic enabled but prefs omit", () => {
    const r: RuntimePrefs = { proxyBasicAuthEnabled: true };
    expect(effectiveProxyBasicUser(r)).toBe(DEFAULT_PROXY_BASIC_USER);
    expect(effectiveProxyBasicPassword(r)).toBe(DEFAULT_PROXY_BASIC_PASSWORD);
  });

  it("accepts matching basic and inbound key", () => {
    const r: RuntimePrefs = {
      proxyBasicAuthEnabled: true,
      proxyBasicUser: "u1",
      proxyBasicPassword: "p1",
      proxyInboundKey: "k1",
    };
    const ok = checkProxyInboundAuth(
      {
        authorization: "Basic " + Buffer.from("u1:p1", "utf8").toString("base64"),
        "x-lm-dash-proxy-key": "k1",
      },
      r
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.stripClientAuthorization).toBe(true);
  });

  it("rejects wrong basic", () => {
    const r: RuntimePrefs = { proxyBasicAuthEnabled: true };
    const bad = checkProxyInboundAuth(
      {
        authorization:
          "Basic " + Buffer.from("root:wrong", "utf8").toString("base64"),
      },
      r
    );
    expect(bad.ok).toBe(false);
  });

  it("rejects missing inbound key when configured", () => {
    const r: RuntimePrefs = { proxyInboundKey: "secret" };
    const bad = checkProxyInboundAuth({}, r);
    expect(bad.ok).toBe(false);
  });

  it("allows only inbound key when basic off", () => {
    const r: RuntimePrefs = { proxyInboundKey: "secret" };
    const ok = checkProxyInboundAuth({ "x-lm-dash-proxy-key": "secret" }, r);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.stripClientAuthorization).toBe(false);
  });

  it("effectiveProxyInboundKey trims and drops empty", () => {
    expect(effectiveProxyInboundKey({ proxyInboundKey: "  x  " })).toBe("x");
    expect(effectiveProxyInboundKey({ proxyInboundKey: "   " })).toBeUndefined();
  });
});
