import { apiFetch } from "./api";
import { toErrMessage } from "./errors";
import { extractLoadedModelKeys } from "./psKeys";
import { dedupeLoadedModelKeys } from "./resolveLmsModelKey";

async function fetchLmsEndpoint(
  path: "/api/lms/ls" | "/api/lms/ps",
  signal?: AbortSignal,
): Promise<{ data?: unknown; error?: string }> {
  try {
    const r = await apiFetch<{ data?: unknown }>(path, { signal });
    return { data: r.data ?? r };
  } catch (e) {
    return { error: toErrMessage(e) };
  }
}

/** Parallel LMS catalog + process snapshot (same shape as `/api/lms/*` JSON bodies). */
export async function fetchLmsCatalogAndPs(signal?: AbortSignal): Promise<{
  ls: unknown;
  ps: unknown;
  lsError?: string;
  psError?: string;
}> {
  const [lsRes, psRes] = await Promise.all([
    fetchLmsEndpoint("/api/lms/ls", signal),
    fetchLmsEndpoint("/api/lms/ps", signal),
  ]);
  return {
    ls: lsRes.data ?? null,
    ps: psRes.data ?? null,
    lsError: lsRes.error,
    psError: psRes.error,
  };
}

export function loadedKeysFromLsPs(ls: unknown, ps: unknown): string[] {
  return dedupeLoadedModelKeys(extractLoadedModelKeys(ps), ls);
}
