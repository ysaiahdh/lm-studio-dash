import { describe, expect, it } from "vitest";
import { clampContextTokens } from "./contextClamp";

describe("clampContextTokens", () => {
  it("returns undefined for empty target", () => {
    expect(clampContextTokens("", "1", "2")).toBeUndefined();
  });

  it("returns target when no bounds", () => {
    expect(clampContextTokens("8192", "", "")).toBe(8192);
  });

  it("clamps to floor and ceiling", () => {
    expect(clampContextTokens("1000", "4096", "8192")).toBe(4096);
    expect(clampContextTokens("9000", "4096", "8192")).toBe(8192);
    expect(clampContextTokens("6000", "4096", "8192")).toBe(6000);
  });
});
