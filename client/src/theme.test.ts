import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readStoredPreference,
  resolveEffective,
  writeStoredPreference,
} from "./theme";

(globalThis as unknown as { window: typeof globalThis }).window = globalThis;

function mockMatchMedia(dark: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: query.includes("prefers-color-scheme: dark") ? dark : false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  );
}

describe("resolveEffective", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns fixed light and dark preferences", () => {
    mockMatchMedia(true);
    expect(resolveEffective("light")).toBe("light");
    expect(resolveEffective("dark")).toBe("dark");
  });

  it("follows prefers-color-scheme when preference is system", () => {
    mockMatchMedia(true);
    expect(resolveEffective("system")).toBe("dark");
    mockMatchMedia(false);
    expect(resolveEffective("system")).toBe("light");
  });
});

describe("readStoredPreference / writeStoredPreference", () => {
  const store: Record<string, string> = {};

  beforeEach(() => {
    Object.keys(store).forEach((k) => {
      delete store[k];
    });
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => (k in store ? store[k] : null),
      setItem: (k: string, v: string) => {
        store[k] = v;
      },
      removeItem: (k: string) => {
        delete store[k];
      },
      clear: () => {
        Object.keys(store).forEach((k) => {
          delete store[k];
        });
      },
      key: (i: number) => Object.keys(store)[i] ?? null,
      get length() {
        return Object.keys(store).length;
      },
    } as Storage);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("round-trips valid values", () => {
    writeStoredPreference("dark");
    expect(readStoredPreference()).toBe("dark");
    writeStoredPreference("system");
    expect(readStoredPreference()).toBe("system");
    localStorage.removeItem("lm-dash-theme-pref");
    expect(readStoredPreference()).toBeNull();
  });
});
