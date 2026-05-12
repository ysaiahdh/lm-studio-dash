import { describe, expect, it } from "vitest";
import { extractLoadedModelKeys } from "./psKeys";

describe("extractLoadedModelKeys", () => {
  it("returns empty array for nullish input", () => {
    expect(extractLoadedModelKeys(null)).toEqual([]);
    expect(extractLoadedModelKeys(undefined)).toEqual([]);
  });

  it("collects modelKey path and model from objects", () => {
    expect(
      extractLoadedModelKeys({
        modelKey: "org/model-a",
        path: "/tmp/x.gguf",
        model: "alias",
      }),
    ).toEqual(["org/model-a", "/tmp/x.gguf", "alias"]);
  });

  it("walks nested models arrays and dedupes", () => {
    const ps = {
      models: [{ modelKey: "a" }, { modelKey: "a" }, { path: "p" }],
    };
    expect(extractLoadedModelKeys(ps)).toEqual(["a", "p"]);
  });

  it("walks data and instances", () => {
    expect(
      extractLoadedModelKeys({
        data: { instances: [{ modelKey: "in-1" }] },
      }),
    ).toEqual(["in-1"]);
  });

  it("collects plain strings in arrays", () => {
    expect(extractLoadedModelKeys(["  one  ", "two"])).toEqual(["one", "two"]);
  });

  it("caps at 64 unique keys", () => {
    const models = Array.from({ length: 70 }, (_, i) => ({ modelKey: `m-${i}` }));
    const keys = extractLoadedModelKeys({ models });
    expect(keys).toHaveLength(64);
    expect(keys[0]).toBe("m-0");
    expect(keys[63]).toBe("m-63");
  });

  it("stops walking past depth 12 on chained data", () => {
    const nest = (n: number): unknown =>
      n <= 0 ? { modelKey: "too-deep" } : { data: nest(n - 1) };
    expect(extractLoadedModelKeys(nest(20))).toEqual([]);
    expect(extractLoadedModelKeys(nest(10))).toContain("too-deep");
  });
});
