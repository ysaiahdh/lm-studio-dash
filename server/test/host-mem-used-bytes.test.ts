import { describe, it, expect } from "vitest";
import { pickHostMemUsedBytes } from "../src/hostMemUsedBytes.js";

describe("pickHostMemUsedBytes", () => {
  it("prefers total − free when both are present", () => {
    expect(
      pickHostMemUsedBytes({
        total: 48 * 1024 ** 3,
        free: 20 * 1024 ** 3,
        used: 4 * 1024 ** 3,
        active: 4 * 1024 ** 3,
      })
    ).toBe(28 * 1024 ** 3);
  });

  it("falls back to used when total/free missing", () => {
    expect(pickHostMemUsedBytes({ used: 12e9 })).toBe(12_000_000_000);
  });

  it("falls back to active when nothing else", () => {
    expect(pickHostMemUsedBytes({ active: 3e9 })).toBe(3_000_000_000);
  });

  it("returns null when no signal", () => {
    expect(pickHostMemUsedBytes({})).toBeNull();
  });
});
