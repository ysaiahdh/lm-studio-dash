import { describe, expect, it } from "vitest";
import { coerceNumber, formatBps, formatBytesGiB, formatBytesShort, formatRelativeShort, formatSampleAgeMs } from "./format";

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

describe("formatBytesShort", () => {
  it("formats small byte counts", () => {
    expect(formatBytesShort(0)).toBe("0 B");
    expect(formatBytesShort(500)).toBe("500 B");
  });
  it("steps through KiB and MiB", () => {
    expect(formatBytesShort(1536)).toBe("1.50 KiB");
    expect(formatBytesShort(5 * 1024 ** 2)).toBe("5.00 MiB");
  });
  it("returns em dash for nullish", () => {
    expect(formatBytesShort(null)).toBe("—");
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

describe("formatRelativeShort", () => {
  it("shows seconds ago", () => {
    const now = 100_000;
    expect(formatRelativeShort(now - 12_000, now)).toBe("12s ago");
  });
  it("shows minutes ago", () => {
    const now = 100_000;
    expect(formatRelativeShort(now - 5 * 60_000, now)).toBe("5m ago");
  });
  it("shows hours ago", () => {
    const now = 100_000_000;
    expect(formatRelativeShort(now - 3 * 3600_000, now)).toBe("3h ago");
  });
});
