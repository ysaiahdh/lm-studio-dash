import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appendFilterPreset,
  readUiPrefs,
  removeFilterPreset,
  writeUiPrefs,
  applyAllUiPrefsToDocument,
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
    document.documentElement.removeAttribute("data-shell-strip");
    document.documentElement.removeAttribute("data-ui-scale");
    document.documentElement.removeAttribute("data-reduce-motion");
  });

  it("defaults cozy density, 24h activity, full strip, standard scale, motion on", () => {
    const p = readUiPrefs();
    expect(p.density).toBe("cozy");
    expect(p.activityDefaultHours).toBe(24);
    expect(p.filterPresets).toEqual([]);
    expect(p.shellStripMode).toBe("full");
    expect(p.uiScale).toBe("standard");
    expect(p.reduceMotion).toBe(false);
  });

  it("writes and reads density", () => {
    writeUiPrefs({ density: "compact" });
    expect(readUiPrefs().density).toBe("compact");
    expect(document.documentElement.dataset.density).toBe("compact");
  });

  it("writes shell strip mode and applies to document", () => {
    writeUiPrefs({ shellStripMode: "hidden" });
    expect(readUiPrefs().shellStripMode).toBe("hidden");
    expect(document.documentElement.dataset.shellStrip).toBe("hidden");
  });

  it("applyAll sets scale and reduce motion flags", () => {
    applyAllUiPrefsToDocument({
      density: "cozy",
      activityDefaultHours: 24,
      filterPresets: [],
      shellStripMode: "full",
      uiScale: "large",
      reduceMotion: true,
    });
    expect(document.documentElement.dataset.uiScale).toBe("large");
    expect(document.documentElement.dataset.reduceMotion).toBe("1");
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
