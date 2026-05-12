import { describe, expect, it } from "vitest";
import { parseActiveModelsJson } from "./activeModels";

describe("parseActiveModelsJson", () => {
  it("parses JSON array of strings", () => {
    expect(parseActiveModelsJson('["a","b"]')).toEqual(["a", "b"]);
  });

  it("returns empty for invalid input", () => {
    expect(parseActiveModelsJson(null)).toEqual([]);
    expect(parseActiveModelsJson("{")).toEqual([]);
  });
});
