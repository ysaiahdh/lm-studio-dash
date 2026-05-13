import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  catalogSuffixIfUnderKnownModelsTree,
  enumerateModelRemoveCandidates,
  resolveModelRemoveCandidate,
} from "../src/modelRemovePath.js";

describe("resolveModelRemoveCandidate", () => {
  const root = path.join(os.tmpdir(), "lm-dash-models-root-test");

  it("joins catalog-style keys under models root", () => {
    const rel = "nomic-ai/nomic-embed-text-v1.5-GGUF/nomic-embed-text-v1.5.Q4_K_M.gguf";
    expect(resolveModelRemoveCandidate(root, rel)).toBe(
      path.resolve(root, "nomic-ai", "nomic-embed-text-v1.5-GGUF", "nomic-embed-text-v1.5.Q4_K_M.gguf")
    );
  });

  it("does not treat a single leading slash as catalog-relative on POSIX (absolute path)", () => {
    const got = resolveModelRemoveCandidate(root, "/org/model/file.gguf");
    expect(got).toBe(path.resolve("/org/model/file.gguf"));
  });

  it("joins backslash-prefixed relative segments under root (non-absolute)", () => {
    const got = resolveModelRemoveCandidate(root, "\\org\\model\\file.gguf");
    expect(got).toBe(path.join(root, "org", "model", "file.gguf"));
  });

  it("passes through absolute paths", () => {
    const abs = path.resolve("/tmp", "x", "y.gguf");
    expect(resolveModelRemoveCandidate(root, abs)).toBe(abs);
  });
});

describe("catalogSuffixIfUnderKnownModelsTree", () => {
  it("extracts suffix after .lmstudio/models", () => {
    const abs = `/Users/x/.lmstudio/models/nomic-ai/foo/file.gguf`;
    expect(catalogSuffixIfUnderKnownModelsTree(abs)).toBe("nomic-ai/foo/file.gguf");
  });

  it("handles Windows-style separators in input", () => {
    const abs = `C:\\Users\\x\\.lmstudio\\models\\org\\m.gguf`;
    expect(catalogSuffixIfUnderKnownModelsTree(abs)).toBe("org/m.gguf");
  });

  it("extracts suffix under LM Studio Application Support style path", () => {
    const abs = `/Users/x/Library/Application Support/LM Studio/models/foo/bar.gguf`;
    expect(catalogSuffixIfUnderKnownModelsTree(abs)).toBe("foo/bar.gguf");
  });

  it("returns null for plain catalog keys", () => {
    expect(catalogSuffixIfUnderKnownModelsTree("nomic-ai/foo.gguf")).toBeNull();
  });
});

describe("enumerateModelRemoveCandidates", () => {
  const root = path.join(os.tmpdir(), "lm-dash-models-root-test");

  it("returns single entry for catalog key", () => {
    const rel = "a/b.gguf";
    expect(enumerateModelRemoveCandidates(root, rel)).toEqual([
      resolveModelRemoveCandidate(root, rel),
    ]);
  });

  it("adds catalog-resolved path when absolute carries known prefix", () => {
    const fakeAbs = `/Other/home/.lmstudio/models/x/y.gguf`;
    const list = enumerateModelRemoveCandidates(root, fakeAbs);
    expect(list.length).toBe(2);
    expect(list[0]).toBe(path.resolve(fakeAbs));
    expect(list[1]).toBe(resolveModelRemoveCandidate(root, "x/y.gguf"));
  });
});
