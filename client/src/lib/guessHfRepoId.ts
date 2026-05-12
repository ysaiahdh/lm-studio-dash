const REPO_PAIR = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i;

const ORG_BLOCK = new Set(
  ["models", "hub", "cache", "users", "weights", "downloads", "gguf", ".lmstudio", ".cache"].map((s) =>
    s.toLowerCase()
  )
);

function isBlockedOrg(org: string): boolean {
  return ORG_BLOCK.has(org.toLowerCase());
}

function hasModelFileName(seg: string): boolean {
  return /\.(gguf|safetensors|bin|json)$/i.test(seg);
}

/** Strip common GGUF / quant suffixes from a filename stem. */
function stripQuantSuffix(stem: string): string {
  return stem
    .replace(/\.(gguf|safetensors|bin|json)$/i, "")
    .replace(/[-_](Q\d+[A-Z_]*|IQ\d+[A-Z_]*|fp16|fp32|bf16|8bit|4bit)$/i, "")
    .replace(/@[^/]+$/i, "");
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
  if (REPO_PAIR.test(t) && !isBlockedOrg(t.split("/")[0] ?? "")) return t;
  return null;
}
