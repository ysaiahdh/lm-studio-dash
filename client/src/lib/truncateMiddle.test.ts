import { describe, expect, it } from "vitest";
import { truncateMiddle } from "./truncateMiddle";

describe("truncateMiddle", () => {
  it("returns short strings unchanged", () => {
    expect(truncateMiddle("abc", 10)).toBe("abc");
  });

  it("inserts ellipsis for long strings", () => {
    const s = "http://127.0.0.1:1234/v0/models/extra";
    const out = truncateMiddle(s, 20);
    expect(out.length).toBeLessThanOrEqual(20);
    expect(out).toContain("…");
    expect(out.startsWith("http")).toBe(true);
  });
});
