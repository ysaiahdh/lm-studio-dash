import { describe, expect, it } from "vitest";

import { extractLmStudioOpenAiModelIds } from "../src/lmStudioV0Models.js";

describe("extractLmStudioOpenAiModelIds", () => {
  it("reads OpenAI-style data[]", () => {
    const ids = extractLmStudioOpenAiModelIds({
      object: "list",
      data: [
        { id: "zai-org/glm", object: "model" },
        { id: "zai-org/glm@6bit", object: "model" },
      ],
    });
    expect(ids).toEqual(["zai-org/glm", "zai-org/glm@6bit"]);
  });

  it("reads root models[]", () => {
    expect(
      extractLmStudioOpenAiModelIds({
        models: [{ id: "mlx-community/foo" }],
      }),
    ).toEqual(["mlx-community/foo"]);
  });

  it("walks nested children arrays", () => {
    const ids = extractLmStudioOpenAiModelIds({
      data: [{ id: "parent", children: [{ id: "child@8bit" }] }],
    });
    expect(ids).toEqual(["child@8bit", "parent"]);
  });
});
