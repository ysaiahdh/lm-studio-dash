import { describe, it, expect } from "vitest";
import { parseIsmcFansJsonMaxRpm } from "../src/ismcFan.js";

describe("parseIsmcFansJsonMaxRpm", () => {
  it("returns null for empty or invalid JSON", () => {
    expect(parseIsmcFansJsonMaxRpm("")).toBeNull();
    expect(parseIsmcFansJsonMaxRpm("not json")).toBeNull();
    expect(parseIsmcFansJsonMaxRpm("[]")).toBeNull();
  });

  it("parses iSMC-style quantity + unit rpm entries", () => {
    const json = JSON.stringify({
      "Fan 0": {
        key: "F0Ac",
        type: "flt",
        value: "2160 rpm",
        quantity: 2160,
        unit: "rpm",
      },
      "Fan 1": {
        key: "F1Ac",
        type: "flt",
        value: "1800 rpm",
        quantity: 1800,
        unit: "rpm",
      },
    });
    expect(parseIsmcFansJsonMaxRpm(json)).toBe(2160);
  });

  it("parses raw value strings when quantity is absent", () => {
    const json = JSON.stringify({
      Left: { key: "F0Tg", value: " 900 rpm ", type: "flt" },
      Right: { key: "F1Tg", value: "1200 rpm", type: "flt" },
    });
    expect(parseIsmcFansJsonMaxRpm(json)).toBe(1200);
  });

  it("ignores non-rpm units", () => {
    const json = JSON.stringify({
      Noise: { quantity: 50, unit: "%", value: "50 %", type: "ui8" },
    });
    expect(parseIsmcFansJsonMaxRpm(json)).toBeNull();
  });
});
