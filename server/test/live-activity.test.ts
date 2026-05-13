import { afterEach, describe, expect, it } from "vitest";
import {
  patchServerPrefs,
  invalidateServerPrefsMemoryCache,
} from "../src/serverPrefs.js";
import {
  getLiveActivitySnapshot,
  noteSseDataLineFromChunk,
} from "../src/liveActivity.js";

describe("live activity", () => {
  afterEach(() => {
    invalidateServerPrefsMemoryCache();
  });

  it("does not upsert when live preview mode is off", () => {
    patchServerPrefs({ livePreviewMode: "off" });
    noteSseDataLineFromChunk(
      "/v1/chat/completions",
      {
        model: "no-upsert-when-off",
        choices: [{ delta: { content: "secret" } }],
      },
      0
    );
    expect(getLiveActivitySnapshot().some((e) => e.model === "no-upsert-when-off")).toBe(
      false
    );
  });

  it("upserts metadata when mode is metadata", () => {
    patchServerPrefs({ livePreviewMode: "metadata" });
    noteSseDataLineFromChunk(
      "/v1/chat/completions",
      { model: "meta-only", choices: [{ delta: { content: "x" } }] },
      0
    );
    const row = getLiveActivitySnapshot().find((e) => e.model === "meta-only");
    expect(row).toBeDefined();
    expect(row?.chunks).toBe(1);
  });

  it("instruments OpenAI Responses path with nested model", () => {
    patchServerPrefs({ livePreviewMode: "metadata" });
    noteSseDataLineFromChunk(
      "/v1/responses",
      {
        type: "response.in_progress",
        response: { id: "resp_1", model: "gpt-5.4" },
      },
      0
    );
    const row = getLiveActivitySnapshot().find((e) => e.model === "gpt-5.4");
    expect(row).toBeDefined();
    expect(row?.chunks).toBe(1);
  });
});
