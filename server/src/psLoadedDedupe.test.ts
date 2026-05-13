import { describe, expect, it } from "vitest";
import { dedupePsLoadedKeys } from "./psLoadedDedupe.js";
import { extractLoadedModelsFromPs } from "./metricsSampler.js";

describe("dedupePsLoadedKeys", () => {
  it("merges modelKey with matching disk path", () => {
    expect(
      dedupePsLoadedKeys(["quantized-gemma-2b", "/Users/x/LMStudio/models/quantized-gemma-2b"]),
    ).toEqual(["quantized-gemma-2b"]);
  });

  it("merges path and path@quant variant", () => {
    expect(
      dedupePsLoadedKeys(["/models/foo.gguf", "/models/foo.gguf@4bit"]),
    ).toEqual(["/models/foo.gguf"]);
  });

  it("does not merge two different absolute paths with same filename", () => {
    const out = dedupePsLoadedKeys(["/a/gemma.gguf", "/b/gemma.gguf"]);
    expect(out).toHaveLength(2);
  });

  it("keeps two unrelated repo-style ids", () => {
    expect(dedupePsLoadedKeys(["org/a", "org/b"])).toEqual(["org/a", "org/b"]);
  });
});

describe("extractLoadedModelsFromPs", () => {
  it("counts one loaded row with modelKey and path as one model", () => {
    const ps = {
      loaded: [
        {
          modelKey: "quantized-gemma-2b",
          path: "/Users/test/Library/Application Support/LM Studio/models/quantized-gemma-2b",
        },
      ],
    };
    const r = extractLoadedModelsFromPs(ps);
    expect(r.loaded_model_count).toBe(1);
    expect(r.primary_loaded_model).toBe("quantized-gemma-2b");
  });

  it("merges HF-style modelKey with unrelated disk leaf when lms ls ties them (matches Models page)", () => {
    const ps = {
      loaded: [
        {
          modelKey: "mlx-community/quantized-gemma-2b",
          path: "/disk/custom-name.gguf",
        },
      ],
    };
    const ls = [
      {
        path: "/disk/custom-name.gguf",
        modelKey: "quantized-gemma-2b",
        publisher: "mlx-community",
      },
    ];
    const withoutLs = extractLoadedModelsFromPs(ps, null);
    expect(withoutLs.loaded_model_count).toBe(2);

    const withLs = extractLoadedModelsFromPs(ps, ls);
    expect(withLs.loaded_model_count).toBe(1);
    expect(withLs.primary_loaded_model).toBe("/disk/custom-name.gguf");
  });
});
