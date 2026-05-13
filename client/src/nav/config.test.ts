import { describe, expect, it } from "vitest";
import { APP_ROUTE_PATHS, getPageTitle, PRIMARY_NAV, PRIMARY_NAV_TABS } from "./config";

describe("nav config", () => {
  it("primary nav paths are unique", () => {
    const paths = PRIMARY_NAV.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
  });

  it("tab nav skips home (brand link covers)", () => {
    expect(PRIMARY_NAV_TABS.every((p) => p.path !== "/")).toBe(true);
    expect(PRIMARY_NAV_TABS.length).toBe(PRIMARY_NAV.length - 1);
  });

  it("every App route path resolves to a non-default title", () => {
    for (const path of APP_ROUTE_PATHS) {
      expect(getPageTitle(path)).not.toBe("LM Studio Dash");
    }
  });

  it("getPageTitle falls back to app name for unknown paths", () => {
    expect(getPageTitle("/does-not-exist")).toBe("LM Studio Dash");
  });

  it("maps legacy /settings URL to Settings title", () => {
    expect(getPageTitle("/settings")).toBe("Settings");
  });

  it("maps metrics redirect path to Hardware", () => {
    expect(getPageTitle("/metrics")).toBe("Hardware");
  });
});
