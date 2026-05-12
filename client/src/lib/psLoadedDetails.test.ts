import { describe, expect, it } from "vitest";
import { getLoadedModelContextFromPs, getLoadedModelRunningConfigFromPs } from "./psLoadedDetails";

describe("getLoadedModelContextFromPs", () => {
  it("reads contextLength on a matching modelKey", () => {
    const ps = {
      models: [{ modelKey: "quantized-gemma-2b", contextLength: 8192 }],
    };
    expect(getLoadedModelContextFromPs(ps, "quantized-gemma-2b")).toBe(8192);
  });

  it("reads nested loadOptions", () => {
    const ps = {
      data: [
        {
          path: "mlx-community/foo",
          loadOptions: { max_context_length: 4096 },
        },
      ],
    };
    expect(getLoadedModelContextFromPs(ps, "mlx-community/foo")).toBe(4096);
  });

  it("returns null when unknown", () => {
    expect(getLoadedModelContextFromPs({ x: 1 }, "nope")).toBeNull();
  });
});

describe("getLoadedModelRunningConfigFromPs", () => {
  it("returns matching ps row as JSON-safe object", () => {
    const ps = {
      models: [{ modelKey: "quantized-gemma-2b", contextLength: 8192, gpu: "max" }],
    };
    const cfg = getLoadedModelRunningConfigFromPs(ps, "quantized-gemma-2b");
    expect(cfg).toEqual({ modelKey: "quantized-gemma-2b", contextLength: 8192, gpu: "max" });
  });

  it("returns null when unknown", () => {
    expect(getLoadedModelRunningConfigFromPs({ models: [] }, "nope")).toBeNull();
  });
});
