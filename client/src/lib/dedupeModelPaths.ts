/** Normalize path separators for comparisons only. */
export function normalizePathSlashes(p: string): string {
  return p.replace(/\\/g, "/");
}

/**
 * Strip trailing `@quant` from last path segment (e.g. `org/model@4bit` → `org/model`).
 * Does not treat `@` in the middle of a segment as quant (only suffix).
 */
export function stripLastSegmentQuantSuffix(normPath: string): string {
  const i = normPath.lastIndexOf("/");
  const parent = i >= 0 ? normPath.slice(0, i + 1) : "";
  const leaf = i >= 0 ? normPath.slice(i + 1) : normPath;
  const bare = leaf.replace(/@[a-zA-Z0-9._+-]+$/, "");
  return parent + bare;
}

/**
 * LM Studio / `lms ls` often lists both `…/repo` and `…/repo@4bit`. `lms load` usually needs the `@quant`
 * path when both exist — keep quant, drop the bare duplicate.
 */
export function dedupeQuantVariantPaths(paths: string[]): string[] {
  const normed = paths.map(normalizePathSlashes);
  const set = new Set(normed);
  const drop = new Set<string>();
  for (const p of normed) {
    const base = stripLastSegmentQuantSuffix(p);
    if (base !== p && set.has(base)) drop.add(base);
  }
  return paths.filter((p, idx) => !drop.has(normed[idx]!));
}

function pathLeaf(normPath: string): string {
  const i = normPath.lastIndexOf("/");
  return i >= 0 ? normPath.slice(i + 1) : normPath;
}

/** Last segment already has trailing `@quant` suffix. */
function leafHasQuantSuffix(leaf: string): boolean {
  return leaf !== stripLastSegmentQuantSuffix(leaf);
}

export function looksLikeFilesystemPath(key: string): boolean {
  const t = key.trim();
  return (
    t.startsWith("/") ||
    t.startsWith("~") ||
    /^[a-zA-Z]:[\\/]/.test(t) ||
    t.includes("\\")
  );
}

/**
 * If `modelKey` is a bare repo-style id (no `@quant` on the last segment) but exactly one disk path
 * matches that id with a `@…` suffix on the last segment, return that full path for `lms load` / estimate.
 */
export function resolveBareModelKeyToQuantDiskPath(
  modelKey: string,
  diskPaths: string[]
): string | null {
  const mk = modelKey.trim();
  if (!mk || looksLikeFilesystemPath(mk)) return null;
  const mkNorm = normalizePathSlashes(mk);
  const mkLeaf = pathLeaf(mkNorm);
  if (!mkLeaf || leafHasQuantSuffix(mkLeaf)) return null;

  const candidates: string[] = [];
  for (const p of diskPaths) {
    const n = normalizePathSlashes(p);
    const leaf = pathLeaf(n);
    if (!leafHasQuantSuffix(leaf)) continue;
    if (stripLastSegmentQuantSuffix(leaf) === mkLeaf) candidates.push(p);
  }
  const uniq = [...new Set(candidates)];
  return uniq.length === 1 ? uniq[0]! : null;
}
