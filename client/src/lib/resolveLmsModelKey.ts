import { looksLikeFilesystemPath } from "./dedupeModelPaths";

/** Lowercase trim, forward slashes — for comparing model identifiers. */
export function normModelKey(s: string): string {
  return s.trim().toLowerCase().replace(/\\/g, "/");
}

/** True when `variant` is the same id as `path` or `path` + `@quant` (LM JSON often uses both). */
export function variantAugmentsPath(path: string, variant: string): boolean {
  const p = normModelKey(path);
  const v = normModelKey(variant);
  if (!p || !v) return false;
  return v === p || v.startsWith(`${p}@`);
}

/** Extract model rows from `lms ls --json` (shape varies by LM Studio version). */
export function getLsModelRows(ls: unknown): Record<string, unknown>[] {
  if (Array.isArray(ls)) {
    return ls.filter((x): x is Record<string, unknown> => x != null && typeof x === "object");
  }
  if (ls && typeof ls === "object") {
    const o = ls as Record<string, unknown>;
    for (const key of ["ls", "models", "data"]) {
      const v = o[key];
      if (Array.isArray(v)) {
        return v.filter((x): x is Record<string, unknown> => x != null && typeof x === "object");
      }
    }
  }
  return [];
}

function pushId(out: Set<string>, v: unknown): void {
  if (typeof v === "string" && v.trim()) out.add(v.trim());
}

/** Strings that may refer to the same catalog row (for matching user input). */
export function catalogMatchIds(entry: Record<string, unknown>): string[] {
  const s = new Set<string>();
  pushId(s, entry.indexedModelIdentifier);
  pushId(s, entry.path);
  pushId(s, entry.modelKey);
  const pub = entry.publisher;
  const mk = entry.modelKey;
  if (typeof pub === "string" && typeof mk === "string" && mk.trim()) {
    pushId(s, `${pub.trim()}/${mk.trim()}`);
  }
  const vars = entry.variants;
  if (Array.isArray(vars)) {
    for (const v of vars) pushId(s, v);
  }
  pushId(s, entry.selectedVariant);
  return [...s];
}

/**
 * One load/unload identifier per structured `lms ls` row (no alias explosion).
 */
export function collectLsCatalogLoadKeys(ls: unknown): string[] {
  const s = new Set<string>();
  for (const row of getLsModelRows(ls)) {
    const k = catalogLoadKey(row);
    if (k) s.add(k);
  }
  return [...s];
}

/** What to pass to `lms load` for this row. */
export function catalogLoadKey(entry: Record<string, unknown>): string {
  const rawPath = typeof entry.path === "string" ? entry.path.trim() : "";
  const sv =
    typeof entry.selectedVariant === "string" && entry.selectedVariant.trim()
      ? entry.selectedVariant.trim()
      : "";

  if (rawPath && looksLikeFilesystemPath(rawPath)) return rawPath;

  // `selectedVariant` is often `publisher/repo@quant`; `lms load` may reject it while accepting `path`.
  if (rawPath && sv && variantAugmentsPath(rawPath, sv)) return rawPath;

  if (sv) return sv;

  const vars = entry.variants;
  if (Array.isArray(vars) && vars.length === 1 && typeof vars[0] === "string" && vars[0].trim()) {
    return vars[0].trim();
  }
  const modelKey = entry.modelKey;
  if (typeof modelKey === "string" && modelKey.trim()) return modelKey.trim();
  const idx = entry.indexedModelIdentifier;
  if (typeof idx === "string" && idx.trim()) return idx.trim();
  if (rawPath) return rawPath;
  return "";
}

function userMatchesEntry(userNorm: string, entry: Record<string, unknown>): boolean {
  const mk = typeof entry.modelKey === "string" ? normModelKey(entry.modelKey) : "";
  for (const id of catalogMatchIds(entry)) {
    const n = normModelKey(id);
    if (n === userNorm) return true;
  }
  if (mk && (userNorm === mk || userNorm.endsWith("/" + mk))) return true;
  const vars = entry.variants;
  if (Array.isArray(vars) && vars.some((v) => typeof v === "string" && normModelKey(v) === userNorm)) {
    return true;
  }
  return false;
}

/**
 * Map a user-typed id (path, HF-style id, or `modelKey`) to the string `lms load` expects,
 * using structured `lms ls --json` rows (`modelKey`, `selectedVariant`, `variants`, etc.).
 */
export function resolveModelKeyFromLsCatalog(userKey: string, ls: unknown): string | null {
  const u = normModelKey(userKey);
  if (!u) return null;
  for (const row of getLsModelRows(ls)) {
    if (!userMatchesEntry(u, row)) continue;
    const key = catalogLoadKey(row);
    return key || null;
  }
  return null;
}

/**
 * Collapse aliases (e.g. `mlx-community/quantized-gemma-2b` vs `quantized-gemma-2b`) to the
 * same string `lms unload` / `lms load` expect, using `lms ls` catalog when available.
 */
export function canonicalLoadedKey(key: string, ls: unknown): string {
  const t = key.trim();
  if (!t) return t;
  return resolveModelKeyFromLsCatalog(t, ls) ?? t;
}

/** One entry per loaded model after merging path/modelKey duplicates from `lms ps`. */
export function dedupeLoadedModelKeys(raw: string[], ls: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const k of raw) {
    const c = canonicalLoadedKey(k, ls);
    if (!c) continue;
    if (seen.has(c)) continue;
    seen.add(c);
    out.push(c);
  }
  return out;
}
