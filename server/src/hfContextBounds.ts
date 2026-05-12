/** Hugging Face repo id `org/model` (no slashes in segments beyond one). */
const HF_REPO_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\/[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

const CONTEXT_KEYS = [
  "max_position_embeddings",
  "n_ctx",
  "n_positions",
  "model_max_length",
  "max_sequence_length",
  "max_seq_len",
] as const;

function positiveInt(v: unknown, cap = 2_000_000): number | null {
  if (typeof v !== "number" || !Number.isFinite(v)) return null;
  const n = Math.round(v);
  if (n <= 0 || n > cap) return null;
  return n;
}

function collectFromConfig(obj: unknown, out: number[], depth: number): void {
  if (depth > 10 || !obj || typeof obj !== "object") return;
  const o = obj as Record<string, unknown>;
  for (const k of CONTEXT_KEYS) {
    const n = positiveInt(o[k]);
    if (n != null) out.push(n);
  }
  const sw = o.sliding_window;
  if (typeof sw === "number" && sw > 0) {
    const n = positiveInt(sw);
    if (n != null) out.push(n);
  }
  const nest = o.text_config ?? o.decoder_config;
  if (nest && typeof nest === "object") collectFromConfig(nest, out, depth + 1);
}

/**
 * Best-effort max context (tokens) from a `config.json`-shaped object.
 * Returns null when nothing usable is found.
 */
export function extractMaxContextFromConfigJson(config: unknown): number | null {
  const nums: number[] = [];
  collectFromConfig(config, nums, 0);
  if (nums.length === 0) return null;
  return Math.max(...nums);
}

export function isSafeHfRepoId(id: string): boolean {
  return HF_REPO_ID.test(id.trim());
}

const RAW_BRANCHES = ["main", "master"] as const;

/** Fetch `config.json` from the Hub (no auth). */
export async function fetchHfConfigJson(repoId: string): Promise<unknown | null> {
  const id = repoId.trim();
  if (!isSafeHfRepoId(id)) return null;
  for (const br of RAW_BRANCHES) {
    const url = `https://huggingface.co/${id}/raw/${br}/config.json`;
    try {
      const res = await fetch(url);
      if (!res.ok) continue;
      const text = await res.text();
      try {
        return JSON.parse(text) as unknown;
      } catch {
        continue;
      }
    } catch {
      continue;
    }
  }
  return null;
}

/** Min is always 1 unless we later add model-specific floors. */
export async function resolveHfContextBounds(repoId: string): Promise<{ min: number; max: number } | null> {
  const json = await fetchHfConfigJson(repoId);
  const max = extractMaxContextFromConfigJson(json);
  if (max == null) return null;
  return { min: 1, max };
}
