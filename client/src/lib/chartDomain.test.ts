import { describe, it, expect } from "vitest";
import { dataExtent } from "./chartDomain";

describe("dataExtent", () => {
  it("returns null when no numeric samples", () => {
    expect(dataExtent([{ a: null }], ["a"])).toBeNull();
    expect(dataExtent([], ["x"])).toBeNull();
  });

  it("pads min/max", () => {
    const rows = [{ x: 10 }, { x: 20 }];
    const e = dataExtent(rows, ["x"], { padRatio: 0.1 });
    expect(e).not.toBeNull();
    expect(e![0]).toBeLessThan(10);
    expect(e![1]).toBeGreaterThan(20);
  });

  it("expands flat series", () => {
    const e = dataExtent([{ x: 5 }, { x: 5 }], ["x"]);
    expect(e).not.toBeNull();
    expect(e![0]).toBeLessThan(5);
    expect(e![1]).toBeGreaterThan(5);
  });
});
