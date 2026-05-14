import { env } from "./env.js";
import { toErrMessage } from "./errorMessage.js";
import { effectiveLmApiToken } from "./runtimeSettings.js";

/** Proxied LM Studio OpenAI-compatible catalog (`GET /api/v0/models`). */
export async function fetchLmStudioV0ModelsRaw(): Promise<{
  ok: boolean;
  text: string;
}> {
  const url = new URL("/api/v0/models", env.LM_BASE_URL).toString();
  const headers: Record<string, string> = {};
  const token = effectiveLmApiToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(url, { headers });
    const text = await res.text();
    if (!res.ok) return { ok: false, text };
    return { ok: true, text };
  } catch (e) {
    return { ok: false, text: toErrMessage(e) };
  }
}

/**
 * Extract model `id` strings from LM Studio `/api/v0/models` JSON (OpenAI list + occasional tree rows).
 */
export function extractLmStudioOpenAiModelIds(payload: unknown): string[] {
  const ids = new Set<string>();

  const consider = (row: unknown) => {
    if (!row || typeof row !== "object") return;
    const o = row as Record<string, unknown>;
    const id = o.id;
    if (typeof id === "string" && id.trim()) ids.add(id.trim());
  };

  const walkRows = (rows: unknown[], depth: number) => {
    if (depth > 12) return;
    for (const row of rows) {
      consider(row);
      if (!row || typeof row !== "object") continue;
      const o = row as Record<string, unknown>;
      for (const key of ["children", "variants", "models", "items", "data"]) {
        const ch = o[key];
        if (Array.isArray(ch)) walkRows(ch, depth + 1);
      }
    }
  };

  if (payload && typeof payload === "object") {
    const root = payload as Record<string, unknown>;
    for (const key of ["data", "models"]) {
      const v = root[key];
      if (Array.isArray(v)) walkRows(v, 0);
    }
  }

  return [...ids].sort((a, b) => a.localeCompare(b));
}
