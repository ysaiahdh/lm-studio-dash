const cache = new Map<string, { at: number; body: unknown }>();
const TTL_MS = 24 * 60 * 60 * 1000;

export function clearHfModelCache(): void {
  cache.clear();
}

async function fetchOne(id: string): Promise<unknown> {
  const url = `https://huggingface.co/api/models/${encodeURIComponent(id)}`;
  const res = await fetch(url);
  const text = await res.text();
  if (!res.ok) {
    return { error: text.slice(0, 2000), status: res.status };
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return { error: "invalid JSON from Hugging Face", status: res.status };
  }
}

/** In-memory TTL cache; dedupes ids. Max 32 ids per call (enforced by route). */
export async function resolveHfModelIds(ids: string[]): Promise<Record<string, unknown>> {
  const now = Date.now();
  const out: Record<string, unknown> = {};
  const uniq = [...new Set(ids.map((x) => x.trim()).filter(Boolean))].slice(0, 32);

  const need: string[] = [];
  for (const id of uniq) {
    const hit = cache.get(id);
    if (hit && now - hit.at < TTL_MS) {
      out[id] = hit.body;
    } else {
      need.push(id);
    }
  }

  for (const id of need) {
    const body = await fetchOne(id);
    cache.set(id, { at: now, body });
    out[id] = body;
  }
  return out;
}
