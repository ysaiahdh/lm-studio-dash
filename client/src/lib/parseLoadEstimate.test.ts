import { describe, expect, it } from "vitest";
import { parseLoadEstimateText } from "./parseLoadEstimate";

describe("parseLoadEstimateText", () => {
  it("parses max context style lines", () => {
    const r = parseLoadEstimateText("Maximum context length: 131072 tokens");
    expect(r.contextLength).toBe("131072");
  });

  it("prefers n_ctx over brochure maximum when both appear", () => {
    const raw =
      "Maximum context length: 131072 tokens\nn_ctx: 8192 (compiled)\n";
    expect(parseLoadEstimateText(raw).contextLength).toBe("8192");
  });

  it("parses n_ctx", () => {
    expect(parseLoadEstimateText("n_ctx: 8192").contextLength).toBe("8192");
  });

  it("parses --context-length", () => {
    expect(parseLoadEstimateText('Would run: lms load --context-length 4096 "x"').contextLength).toBe("4096");
  });

  it("suggests gpu max when offload wording present", () => {
    expect(parseLoadEstimateText("GPU offload: max VRAM usage").gpu).toBe("max");
  });

  it("parses parallel", () => {
    expect(parseLoadEstimateText("parallel predictions 8").parallel).toBe("8");
  });

  it("strips ansi", () => {
    const raw = "\u001b[32mcontext length: 2048\u001b[0m";
    expect(parseLoadEstimateText(raw).contextLength).toBe("2048");
  });
});
