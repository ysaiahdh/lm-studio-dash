import { normalizePathSlashes, stripLastSegmentQuantSuffix } from "./dedupeModelPaths";
import {
  catalogMatchIds,
  getLsModelRows,
  normModelKey,
} from "./resolveLmsModelKey";

const REPO_PAIR = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

/** One path segment after splitting a `models--…--…` Hub cache folder name on `--`. */
const HF_CACHE_SEG = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

const ORG_BLOCK = new Set(
  [
    "models",
    "hub",
    "cache",
    "users",
    "weights",
    "downloads",
    "gguf",
    ".lmstudio",
    ".cache",
    "snapshots",
    "blobs",
    "refs",
  ].map((s) => s.toLowerCase()),
);

function isBlockedOrg(org: string): boolean {
  return ORG_BLOCK.has(org.toLowerCase());
}

function hasModelFileName(seg: string): boolean {
  return /\.(gguf|safetensors|bin|json)$/i.test(seg);
}

/** Strip common GGUF / quant suffixes from a filename stem (not product names like …-MLX-4bit). */
function stripQuantSuffix(stem: string): string {
  return stem
    .replace(/\.(gguf|safetensors|bin|json)$/i, "")
    .replace(/[-_](Q\d+[A-Z_]*|IQ\d+[A-Z_]*|fp16|fp32|bf16)$/i, "")
    .replace(/@[^/]+$/i, "");
}

/**
 * `models--org--repo` on disk encodes repo id `org/repo` (slashes in id become extra `--`).
 * See https://huggingface.co/docs/huggingface_hub/guides/manage-cache
 */
function repoIdFromHubModelsCacheFolderSegment(seg: string): string | null {
  const m = /^models--/i.exec(seg);
  if (!m) return null;
  const rest = seg.slice(m[0].length);
  const parts = rest.split("--").filter(Boolean);
  if (parts.length < 2) return null;
  if (!parts.every((p) => HF_CACHE_SEG.test(p))) return null;
  if (isBlockedOrg(parts[0]!)) return null;
  return parts.join("/");
}

/** Model page on the Hub (`namespace` / `repo` each passed through `encodeURIComponent`). */
export function hfHubModelUrl(repoId: string): string {
  const raw = repoId.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!raw) return "https://huggingface.co/";
  const slash = raw.indexOf("/");
  if (slash <= 0 || slash >= raw.length - 1) {
    return `https://huggingface.co/${encodeURIComponent(raw)}`;
  }
  const ns = raw.slice(0, slash);
  const name = raw.slice(slash + 1);
  return `https://huggingface.co/${encodeURIComponent(ns)}/${encodeURIComponent(name)}`;
}

/** Full-text search when we do not have a confirmed repo id (HF API error or unknown layout). */
export function hfHubSearchUrl(query: string): string {
  const q = query.trim();
  if (!q) return "https://huggingface.co/search/full-text";
  return `https://huggingface.co/search/full-text?q=${encodeURIComponent(q)}`;
}

/**
 * Best-effort Hugging Face repo id (org/model) from a local filesystem path.
 * Many installs use .../Publisher/model-name/file.gguf — we take the last two segments when they look like HF ids.
 */
export function guessHfRepoIdFromPath(input: string): string | null {
  const norm = input.replace(/\\/g, "/").trim();
  if (!norm) return null;

  const lower = norm.toLowerCase();
  const hfIdx = lower.indexOf("huggingface.co/");
  if (hfIdx >= 0) {
    const tail = norm.slice(hfIdx + "huggingface.co/".length);
    const m = tail.match(/([^/]+\/[^/]+)/);
    if (m && REPO_PAIR.test(m[1])) return m[1];
  }

  const segs = norm.split("/").filter(Boolean);
  for (const seg of segs) {
    const fromHub = repoIdFromHubModelsCacheFolderSegment(seg);
    if (fromHub) return fromHub;
  }

  if (segs.length >= 3 && hasModelFileName(segs[segs.length - 1]!)) {
    const a = stripQuantSuffix(segs[segs.length - 3]!);
    const b = stripQuantSuffix(segs[segs.length - 2]!);
    const pair = `${a}/${b}`;
    if (!isBlockedOrg(a) && REPO_PAIR.test(pair)) return pair;
  }

  if (segs.length >= 2) {
    const a = stripQuantSuffix(segs[segs.length - 2]!);
    const b = stripQuantSuffix(segs[segs.length - 1]!);
    const pair = `${a}/${b}`;
    if (!isBlockedOrg(a) && REPO_PAIR.test(pair)) return pair;
  }

  const last = stripQuantSuffix(segs[segs.length - 1] ?? "");
  if (REPO_PAIR.test(last) && !isBlockedOrg(last.split("/")[0] ?? "")) return last;

  return null;
}

/** Repo id from a local path, URL, or bare `org/model` key (for HF metadata). */
export function guessHfRepoIdFromModelKey(mk: string): string | null {
  const t = mk.trim().replace(/\\/g, "/");
  if (!t) return null;
  const fromPath = guessHfRepoIdFromPath(t);
  if (fromPath) return fromPath;
  const bare = t.replace(/@[a-zA-Z0-9._+-]+$/, "");
  if (REPO_PAIR.test(bare) && !isBlockedOrg(bare.split("/")[0] ?? "")) return bare;
  return null;
}

/**
 * True when the Hub repo line would repeat the model id (same org/repo after dropping `@quant`).
 */
export function hfRepoLineRedundantWithModelId(
  modelId: string,
  hubRepoId: string,
): boolean {
  const a = normModelKey(
    stripLastSegmentQuantSuffix(normalizePathSlashes(modelId.trim())),
  );
  const b = normModelKey(
    stripLastSegmentQuantSuffix(normalizePathSlashes(hubRepoId.trim())),
  );
  return a === b;
}

/**
 * Resolve HF repo id for bare `lms` keys (e.g. `quantized-gemma-2b`) using structured `lms ls` rows.
 */
export function guessHfRepoIdFromLsCatalog(modelId: string, ls: unknown): string | null {
  const u = normModelKey(modelId);
  if (!u) return null;
  for (const row of getLsModelRows(ls)) {
    const hit = catalogMatchIds(row).some((id) => normModelKey(id) === u);
    if (!hit) continue;
    const path = typeof row.path === "string" ? row.path.trim() : "";
    if (path) {
      const fromPath = guessHfRepoIdFromPath(path);
      if (fromPath) return fromPath;
    }
    const pub = typeof row.publisher === "string" ? row.publisher.trim() : "";
    const mk = typeof row.modelKey === "string" ? row.modelKey.trim() : "";
    if (pub && mk) {
      const c = guessHfRepoIdFromModelKey(`${pub}/${mk}`);
      if (c) return c;
    }
    if (mk) {
      const c = guessHfRepoIdFromModelKey(mk);
      if (c) return c;
    }
  }
  return null;
}
