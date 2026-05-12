import { describe, expect, it } from "vitest";
import { guessHfRepoIdFromModelKey, guessHfRepoIdFromPath } from "./guessHfRepoId";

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

  it("returns null for blocked org", () => {
    expect(guessHfRepoIdFromModelKey("models/foo")).toBeNull();
  });
});
