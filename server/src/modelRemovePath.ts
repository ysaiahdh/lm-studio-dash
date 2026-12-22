import path from "node:path";

/**
 * If `lms ls` (or the UI) sent an absolute path under a known LM models tree, return the
 * catalog-relative suffix so it can be resolved under `LMSTUDIO_MODELS_ROOT` / default root
 * (dashboard server may use a different home or root than the path string implies).
 */
export function catalogSuffixIfUnderKnownModelsTree(p: string): string | null {
  const norm = p.trim().replace(/\\/g, "/");
  if (!norm) return null;
  const lower = norm.toLowerCase();
  const markers = [".lmstudio/models/", "lm studio/models/"];
  for (const m of markers) {
    const idx = lower.indexOf(m);
    if (idx === -1) continue;
    const suffix = norm.slice(idx + m.length).replace(/^\/+/u, "");
    if (suffix.length > 0) return suffix;
  }
  return null;
}

/**
 * Ordered unique filesystem candidates for delete (try in order until `realpath` + guard succeed).
 */
export function enumerateModelRemoveCandidates(modelsRoot: string, userInput: string): string[] {
  const trimmed = userInput.trim();
  const seen = new Set<string>();
  const out: string[] = [];
  const add = (c: string): void => {
    const n = path.normalize(c);
    if (seen.has(n)) return;
    seen.add(n);
    out.push(c);
  };
  add(resolveModelRemoveCandidate(modelsRoot, trimmed));
  const suf = catalogSuffixIfUnderKnownModelsTree(trimmed);
  if (suf) {
    add(resolveModelRemoveCandidate(modelsRoot, suf));
  }
  return out;
}

/**
 * Turn GUI / `lms ls` path into a filesystem candidate before `realpathSync`.
 * Absolute paths: unchanged resolution. Catalog-style keys (`org/repo/.../file.gguf`): under `modelsRoot`.
 */
export function resolveModelRemoveCandidate(modelsRoot: string, absoluteOrCatalogPath: string): string {
  const trimmed = absoluteOrCatalogPath.trim();
  if (!trimmed) {
    throw new Error("empty path");
  }
  // On Windows, "\org\model\file.gguf" is drive-relative but catalog-relative in our input.
  const winRootedRelative = /^\\[^\\]/u.test(trimmed);
  if (path.isAbsolute(trimmed) && !winRootedRelative) {
    return path.resolve(trimmed);
  }
  const rel = trimmed.replace(/^[/\\]+/u, "");
  const segments = rel.split(/[/\\]+/u).filter((s) => s.length > 0);
  if (segments.length === 0) {
    return modelsRoot;
  }
  return path.resolve(modelsRoot, ...segments);
}
