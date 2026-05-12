/** Lowercase trim, forward slashes — for comparing model identifiers. */
export function normModelKey(s: string): string {
  return s.trim().toLowerCase().replace(/\\/g, "/");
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

function pathLeaf(normPath: string): string {
  const i = normPath.lastIndexOf("/");
  return i >= 0 ? normPath.slice(i + 1) : normPath;
}

/** Strip trailing `@quant` from last path segment (e.g. `org/model@4bit` → `org/model`). */
export function stripLastSegmentQuantSuffix(normPath: string): string {
  const i = normPath.lastIndexOf("/");
  const parent = i >= 0 ? normPath.slice(0, i + 1) : "";
  const leaf = i >= 0 ? normPath.slice(i + 1) : normPath;
  const bare = leaf.replace(/@[a-zA-Z0-9._+-]+$/, "");
  return parent + bare;
}

export function variantAugmentsPath(path: string, variant: string): boolean {
  const p = normModelKey(path);
  const v = normModelKey(variant);
  if (!p || !v) return false;
  return v === p || v.startsWith(`${p}@`);
}

function samePhysicalModel(a: string, b: string): boolean {
  const na = normModelKey(a);
  const nb = normModelKey(b);
  if (na === nb) return true;
  if (variantAugmentsPath(a, b) || variantAugmentsPath(b, a)) return true;

  const la = stripLastSegmentQuantSuffix(pathLeaf(na));
  const lb = stripLastSegmentQuantSuffix(pathLeaf(nb));
  if (la && lb && la === lb) {
    const bothFs = looksLikeFilesystemPath(a) && looksLikeFilesystemPath(b);
    if (bothFs && na !== nb) return false;
    return true;
  }

  for (const [fsPath, shortId] of [
    [a, b],
    [b, a],
  ] as const) {
    if (!looksLikeFilesystemPath(fsPath) || looksLikeFilesystemPath(shortId)) continue;
    const px = normModelKey(fsPath);
    const py = normModelKey(shortId);
    if (!py) continue;
    const lx = stripLastSegmentQuantSuffix(pathLeaf(px));
    const ly = stripLastSegmentQuantSuffix(pathLeaf(py));
    if (lx === ly) return true;
    if (px.endsWith("/" + py) || px.endsWith(py)) return true;
  }

  return false;
}

function pickRepresentative(group: string[]): string {
  const nonFs = group.filter((k) => !looksLikeFilesystemPath(k));
  const candidates = nonFs.length ? nonFs : group;
  return [...candidates].sort((a, b) => a.length - b.length || a.localeCompare(b))[0]!;
}

/**
 * Collapse aliases from one `lms ps` row (e.g. `modelKey` + disk `path`) into one loaded model entry.
 */
export function dedupePsLoadedKeys(raw: string[]): string[] {
  const uniq = [...new Set(raw.map((s) => s.trim()).filter(Boolean))];
  if (uniq.length <= 1) return uniq;

  const groups: string[][] = [];
  for (const k of uniq) {
    let target: string[] | undefined;
    for (const g of groups) {
      if (g.some((x) => samePhysicalModel(x, k))) {
        target = g;
        break;
      }
    }
    if (target) target.push(k);
    else groups.push([k]);
  }

  const reps = groups.map(pickRepresentative);
  reps.sort((a, b) => normModelKey(a).localeCompare(normModelKey(b)));
  return reps;
}
