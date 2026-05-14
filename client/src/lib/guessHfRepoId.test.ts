import { describe, expect, it } from "vitest";
import {
  guessHfRepoIdFromLsCatalog,
  guessHfRepoIdFromModelKey,
  guessHfRepoIdFromPath,
  hfHubModelUrl,
  hfHubSearchUrl,
  hfRepoLineRedundantWithModelId,
} from "./guessHfRepoId";

describe("hfRepoLineRedundantWithModelId", () => {
  it("detects identical org/repo", () => {
    expect(hfRepoLineRedundantWithModelId("google/gemma-3-4b", "google/gemma-3-4b")).toBe(true);
  });

  it("detects quant variant vs bare repo id", () => {
    expect(
      hfRepoLineRedundantWithModelId("google/gemma-4-e4b@q4_k_m", "google/gemma-4-e4b"),
    ).toBe(true);
  });

  it("is false for different repos", () => {
    expect(hfRepoLineRedundantWithModelId("org/a", "org/b")).toBe(false);
  });
});

describe("guessHfRepoIdFromLsCatalog", () => {
  it("maps bare modelKey to publisher path repo", () => {
    const ls = {
      ls: [
        {
          modelKey: "quantized-gemma-2b",
          path: "mlx-community/quantized-gemma-2b",
          publisher: "mlx-community",
        },
      ],
    };
    expect(guessHfRepoIdFromLsCatalog("quantized-gemma-2b", ls)).toBe(
      "mlx-community/quantized-gemma-2b",
    );
  });
});

describe("guessHfRepoIdFromPath", () => {
  it("parses org/model from last two path segments", () => {
    expect(
      guessHfRepoIdFromPath("/Users/x/.lmstudio/models/TheBloke/Llama-2-7B-GGUF/llama-2-7b.Q4_K_M.gguf")
    ).toBe("TheBloke/Llama-2-7B-GGUF");
  });

  it("returns null when segments do not look like a repo pair", () => {
    expect(guessHfRepoIdFromPath("C:\\models\\foo.gguf")).toBeNull();
  });

  it("extracts from huggingface.co URL fragment", () => {
    expect(guessHfRepoIdFromPath("https://huggingface.co/microsoft/phi-2/tree/main")).toBe("microsoft/phi-2");
  });

  it("decodes Hugging Face hub cache folder models--org--repo", () => {
    expect(
      guessHfRepoIdFromPath(
        "/Users/x/.cache/huggingface/hub/models--TheBloke--Llama-2-7B-GGUF/snapshots/abc123/model.gguf",
      ),
    ).toBe("TheBloke/Llama-2-7B-GGUF");
  });
});

describe("guessHfRepoIdFromModelKey", () => {
  it("delegates to path rules for filesystem paths", () => {
    expect(
      guessHfRepoIdFromModelKey("/Users/x/.lmstudio/models/TheBloke/Llama-2-7B-GGUF/llama-2-7b.Q4_K_M.gguf")
    ).toBe("TheBloke/Llama-2-7B-GGUF");
  });

  it("accepts bare org/model keys", () => {
    expect(guessHfRepoIdFromModelKey("microsoft/phi-2")).toBe("microsoft/phi-2");
  });

  it("strips trailing @quant from bare keys", () => {
    expect(guessHfRepoIdFromModelKey("microsoft/phi-2@q4")).toBe("microsoft/phi-2");
  });

  it("does not strip -4bit from MLX-style folder names when inferring repo", () => {
    expect(
      guessHfRepoIdFromPath(
        "/Users/x/.lmstudio/models/lmstudio-community/Qwen3-Coder-30B-A3B-Instruct-MLX-4bit/model.safetensors",
      ),
    ).toBe("lmstudio-community/Qwen3-Coder-30B-A3B-Instruct-MLX-4bit");
  });

  it("accepts bare org/model keys with uppercase", () => {
    expect(
      guessHfRepoIdFromModelKey(
        "lmstudio-community/Qwen3-Coder-30B-A3B-Instruct-MLX-4bit",
      ),
    ).toBe("lmstudio-community/Qwen3-Coder-30B-A3B-Instruct-MLX-4bit");
  });

  it("returns null for blocked org", () => {
    expect(guessHfRepoIdFromModelKey("models/foo")).toBeNull();
  });
});

describe("hfHubModelUrl", () => {
  it("encodes namespace and repo separately", () => {
    expect(hfHubModelUrl("microsoft/phi-2")).toBe("https://huggingface.co/microsoft/phi-2");
  });

  it("encodes non-ascii and reserved characters in segments", () => {
    expect(hfHubModelUrl("caf\u00e9/demo")).toBe(
      "https://huggingface.co/caf%C3%A9/demo",
    );
  });
});

describe("hfHubSearchUrl", () => {
  it("builds full-text search URL", () => {
    expect(hfHubSearchUrl("google/gemma-3-4b")).toBe(
      "https://huggingface.co/search/full-text?q=google%2Fgemma-3-4b",
    );
  });

  it("handles empty query", () => {
    expect(hfHubSearchUrl("  ")).toBe("https://huggingface.co/search/full-text");
  });
});
