import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendFilterPreset,
  readUiPrefs,
  removeFilterPreset,
  writeUiPrefs,
} from "./uiPrefs";

describe("uiPrefs", () => {
  const store: Record<string, string> = {};

  beforeEach(() => {
    Object.keys(store).forEach((k) => {
      delete store[k];
    });
    vi.stubGlobal(
      "localStorage",
      {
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
      } as Storage
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    document.documentElement.removeAttribute("data-density");
  });

  it("defaults cozy density and 24h activity window", () => {
    const p = readUiPrefs();
    expect(p.density).toBe("cozy");
    expect(p.activityDefaultHours).toBe(24);
    expect(p.filterPresets).toEqual([]);
  });

  it("writes and reads density", () => {
    writeUiPrefs({ density: "compact" });
    expect(readUiPrefs().density).toBe("compact");
    expect(document.documentElement.dataset.density).toBe("compact");
  });

  it("round-trips filter preset", () => {
    appendFilterPreset({
      name: "Test",
      hours: 6,
      viaProxy: "any",
      modelsCsv: "a,b",
      pathPrefix: "/v1",
    });
    const p = readUiPrefs();
    expect(p.filterPresets).toHaveLength(1);
    expect(p.filterPresets[0].name).toBe("Test");
    removeFilterPreset(p.filterPresets[0].id);
    expect(readUiPrefs().filterPresets).toHaveLength(0);
  });
});
