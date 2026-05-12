import { describe, expect, it } from "vitest";
import { parseHfModelIdQuery } from "./DownloadModelsPanel";

describe("parseHfModelIdQuery", () => {
  it("returns first org/model token", () => {
    expect(parseHfModelIdQuery("  microsoft/phi-2  ")).toBe("microsoft/phi-2");
    expect(parseHfModelIdQuery("chcaa/da_dacy_large_trf")).toBe("chcaa/da_dacy_large_trf");
  });

  it("returns null for invalid ids", () => {
    expect(parseHfModelIdQuery("")).toBeNull();
    expect(parseHfModelIdQuery("phi-2")).toBeNull();
    expect(parseHfModelIdQuery("models/foo")).toBeNull();
  });
});
