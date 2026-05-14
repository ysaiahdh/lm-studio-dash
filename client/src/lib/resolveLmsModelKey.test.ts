import { describe, expect, it } from "vitest";
import {
  catalogLoadKey,
  collectLsCatalogLoadKeys,
  dedupeLoadedModelKeys,
  getLsModelRows,
  resolveModelKeyFromLsCatalog,
  variantAugmentsPath,
} from "./resolveLmsModelKey";

const sampleLs = {
  ls: [
    {
      type: "llm",
      modelKey: "quantized-gemma-2b",
      path: "mlx-community/quantized-gemma-2b",
      indexedModelIdentifier: "mlx-community/quantized-gemma-2b",
      publisher: "mlx-community",
      quantization: { name: "4bit", bits: 4 },
    },
    {
      type: "llm",
      modelKey: "deepseek/deepseek-r1-0528-qwen3-8b",
      path: "deepseek/deepseek-r1-0528-qwen3-8b",
      variants: ["deepseek/deepseek-r1-0528-qwen3-8b@4bit"],
      selectedVariant: "deepseek/deepseek-r1-0528-qwen3-8b@4bit",
    },
  ],
};

describe("collectLsCatalogLoadKeys", () => {
  it("does not harvest gguf paths buried in nested metadata", () => {
    const ghost =
      "nomic-ai/nomic-embed-text-v1.5-GGUF/nomic-embed-text-v1.5.Q4_K_M.gguf";
    const ls = {
      ls: [
        {
          type: "llm",
          modelKey: "my-model",
          path: "org/my-model",
          indexedModelIdentifier: "org/my-model",
          publisher: "org",
          extra: { relatedDownload: ghost },
        },
      ],
    };
    const paths = collectLsCatalogLoadKeys(ls);
    expect(paths).not.toContain(ghost);
    expect(paths).toContain("my-model");
  });

  it("returns one load key per catalog row", () => {
    const paths = collectLsCatalogLoadKeys(sampleLs).map((p) => p.toLowerCase());
    expect(paths).toContain("quantized-gemma-2b");
    expect(paths).toContain("deepseek/deepseek-r1-0528-qwen3-8b");
    expect(paths).not.toContain("deepseek/deepseek-r1-0528-qwen3-8b@4bit");
  });
});

describe("getLsModelRows", () => {
  it("reads .ls wrapper", () => {
    expect(getLsModelRows(sampleLs)).toHaveLength(2);
  });

  it("reads bare array", () => {
    expect(getLsModelRows(sampleLs.ls)).toHaveLength(2);
  });
});

describe("resolveModelKeyFromLsCatalog", () => {
  it("uses modelKey when path/id matches but no variant", () => {
    expect(resolveModelKeyFromLsCatalog("mlx-community/quantized-gemma-2b", sampleLs)).toBe(
      "quantized-gemma-2b"
    );
  });

  it("prefers catalog path over HF-style selectedVariant when variant is path@quant", () => {
    expect(resolveModelKeyFromLsCatalog("deepseek/deepseek-r1-0528-qwen3-8b", sampleLs)).toBe(
      "deepseek/deepseek-r1-0528-qwen3-8b"
    );
  });

  it("matches explicit variant but still resolves to catalog path for lms load", () => {
    expect(
      resolveModelKeyFromLsCatalog("deepseek/deepseek-r1-0528-qwen3-8b@4bit", sampleLs)
    ).toBe("deepseek/deepseek-r1-0528-qwen3-8b");
  });
});

describe("dedupeLoadedModelKeys", () => {
  it("merges path and modelKey from ps into one canonical row", () => {
    const raw = ["quantized-gemma-2b", "mlx-community/quantized-gemma-2b"];
    expect(dedupeLoadedModelKeys(raw, sampleLs)).toEqual(["quantized-gemma-2b"]);
  });
});

describe("catalogLoadKey", () => {
  it("prefers selectedVariant when there is no path", () => {
    expect(
      catalogLoadKey({
        modelKey: "a/b",
        selectedVariant: "a/b@4bit",
      })
    ).toBe("a/b@4bit");
  });

  it("prefers absolute path over selectedVariant", () => {
    expect(
      catalogLoadKey({
        path: "/Users/x/.lmstudio/models/qwen/qwen3-vl-8b",
        selectedVariant: "qwen/qwen3-vl-8b@4bit",
        modelKey: "qwen3-vl-8b",
      })
    ).toBe("/Users/x/.lmstudio/models/qwen/qwen3-vl-8b");
  });

  it("prefers relative catalog path when selectedVariant is path@quant", () => {
    expect(
      catalogLoadKey({
        path: "qwen/qwen3-vl-8b",
        selectedVariant: "qwen/qwen3-vl-8b@4bit",
        modelKey: "qwen3-vl-8b",
      })
    ).toBe("qwen/qwen3-vl-8b");
  });
});

describe("variantAugmentsPath", () => {
  it("detects path@quant style variant", () => {
    expect(variantAugmentsPath("qwen/qwen3-vl-8b", "qwen/qwen3-vl-8b@4bit")).toBe(true);
  });

  it("is false when paths diverge", () => {
    expect(variantAugmentsPath("qwen/qwen3-vl-8b", "other/repo@4bit")).toBe(false);
  });
});
