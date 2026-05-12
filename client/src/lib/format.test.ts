import { describe, expect, it } from "vitest";
import { coerceNumber, formatBps, formatBytesGiB, formatSampleAgeMs } from "./format";

describe("coerceNumber", () => {
  it("accepts finite numbers", () => {
    expect(coerceNumber(3.5)).toBe(3.5);
  });
  it("rejects non-numbers", () => {
    expect(coerceNumber("x")).toBeNull();
    expect(coerceNumber(NaN)).toBeNull();
    expect(coerceNumber(Infinity)).toBeNull();
  });
});

describe("formatBytesGiB", () => {
  it("formats bytes to GiB", () => {
    expect(formatBytesGiB(2 * 1024 ** 3)).toBe("2.00 GiB");
  });
  it("returns em dash for nullish", () => {
    expect(formatBytesGiB(null)).toBe("—");
  });
});

describe("formatBps", () => {
  it("scales large bps", () => {
    expect(formatBps(2e6)).toContain("MB/s");
  });
  it("returns em dash for nullish", () => {
    expect(formatBps(undefined)).toBe("—");
  });
});

describe("formatSampleAgeMs", () => {
  it("shows seconds ago", () => {
    const now = 1_000_000;
    expect(formatSampleAgeMs(now - 5000, now)).toBe("5s ago");
  });
  it("returns em dash when no sample", () => {
    expect(formatSampleAgeMs(null)).toBe("—");
  });
});
