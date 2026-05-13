import { afterEach, describe, expect, it } from "vitest";
import {
  patchServerPrefs,
  invalidateServerPrefsMemoryCache,
  clearAdvancedPrefs,
} from "../src/serverPrefs.js";
import { effectiveProxySseDataJsonMaxBytes } from "../src/effectiveAdvanced.js";

describe("effectiveProxySseDataJsonMaxBytes", () => {
  afterEach(() => {
    clearAdvancedPrefs();
    invalidateServerPrefsMemoryCache();
  });

  it("uses advanced prefs override when set", () => {
    patchServerPrefs({ advanced: { proxySseDataJsonMaxBytes: 99_999 } });
    expect(effectiveProxySseDataJsonMaxBytes()).toBe(99_999);
  });
});
