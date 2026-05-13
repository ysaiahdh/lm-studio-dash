import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  clearAdvancedPrefs,
  invalidateServerPrefsMemoryCache,
  patchServerPrefs,
} from "../src/serverPrefs.js";
import { effectiveChatStreamSseLineCarryMaxChars } from "../src/effectiveAdvanced.js";

describe("effectiveChatStreamSseLineCarryMaxChars", () => {
  beforeEach(() => {
    invalidateServerPrefsMemoryCache();
    clearAdvancedPrefs();
  });

  afterEach(() => {
    invalidateServerPrefsMemoryCache();
    clearAdvancedPrefs();
  });

  it("uses prefs override over environment default", () => {
    patchServerPrefs({ advanced: { chatStreamSseLineCarryMaxChars: 99_999 } });
    expect(effectiveChatStreamSseLineCarryMaxChars()).toBe(99_999);
  });
});
