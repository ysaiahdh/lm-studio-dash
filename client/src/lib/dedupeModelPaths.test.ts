import { describe, expect, it } from "vitest";
import {
  dedupeQuantVariantPaths,
  normalizePathSlashes,
  resolveBareModelKeyToQuantDiskPath,
  stripLastSegmentQuantSuffix,
} from "./dedupeModelPaths";

describe("dedupeQuantVariantPaths", () => {
  it("drops bare path when @quant sibling exists (lms prefers @ path)", () => {
    expect(dedupeQuantVariantPaths(["a/deepseek-r1-8b", "a/deepseek-r1-8b@4bit"])).toEqual(["a/deepseek-r1-8b@4bit"]);
  });

  it("keeps only @quant when base missing", () => {
    expect(dedupeQuantVariantPaths(["x/model@4bit"])).toEqual(["x/model@4bit"]);
  });

  it("handles Windows slashes", () => {
    const a = "C:\\m\\org\\model";
    const b = "C:\\m\\org\\model@8bit";
    expect(dedupeQuantVariantPaths([a, b])).toEqual([b]);
  });

  it("does not drop unrelated @ in middle of segment", () => {
    expect(dedupeQuantVariantPaths(["a/b@c/d"])).toEqual(["a/b@c/d"]);
  });
});

describe("resolveBareModelKeyToQuantDiskPath", () => {
  it("resolves bare id to unique quant disk path", () => {
    const paths = ["/.lmstudio/models/mlx-community/quantized-gemma-2b@4bit"];
    expect(resolveBareModelKeyToQuantDiskPath("mlx-community/quantized-gemma-2b", paths)).toBe(paths[0]);
  });

  it("returns null when multiple quant variants", () => {
    const paths = ["/m/foo@4bit", "/m/foo@8bit"];
    expect(resolveBareModelKeyToQuantDiskPath("foo", paths)).toBeNull();
  });

  it("returns null for absolute model key path", () => {
    expect(resolveBareModelKeyToQuantDiskPath("/m/x", ["/m/x@4bit"])).toBeNull();
  });
});

describe("stripLastSegmentQuantSuffix", () => {
  it("strips trailing quant on leaf only", () => {
    expect(stripLastSegmentQuantSuffix("deepseek/deepseek-r1-0528-qwen3-8b@4bit")).toBe(
      "deepseek/deepseek-r1-0528-qwen3-8b"
    );
  });
});

describe("normalizePathSlashes", () => {
  it("normalizes backslashes", () => {
    expect(normalizePathSlashes("a\\b\\c")).toBe("a/b/c");
  });
});
