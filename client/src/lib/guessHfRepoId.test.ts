import { describe, expect, it } from "vitest";
import { guessHfRepoIdFromModelKey, guessHfRepoIdFromPath, hfHubModelUrl } from "./guessHfRepoId";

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
  it("encodes repo id for URL path (keeps slash)", () => {
    expect(hfHubModelUrl("microsoft/phi-2")).toBe("https://huggingface.co/microsoft/phi-2");
  });
});
