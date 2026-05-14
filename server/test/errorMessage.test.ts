import { describe, expect, it } from "vitest";
import { upstreamLmConnectionHint } from "../src/errorMessage.js";

describe("upstreamLmConnectionHint", () => {
  it("expands generic fetch failures with LM Studio guidance", () => {
    const s = upstreamLmConnectionHint("http://127.0.0.1:1234", new Error("fetch failed"));
    expect(s).toContain("http://127.0.0.1:1234");
    expect(s).toContain("LM_BASE_URL");
    expect(s).toContain("LM_API_TOKEN");
  });

  it("passes through unrelated errors without the long network hint", () => {
    const s = upstreamLmConnectionHint("http://127.0.0.1:1234", new Error("model not found"));
    expect(s).toBe("LM Studio at http://127.0.0.1:1234: model not found");
  });
});
