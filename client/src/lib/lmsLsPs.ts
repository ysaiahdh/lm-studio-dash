import { apiFetch } from "./api";
import { extractLoadedModelKeys } from "./psKeys";
import { dedupeLoadedModelKeys } from "./resolveLmsModelKey";

/** Parallel LMS catalog + process snapshot (same shape as `/api/lms/*` JSON bodies). */
export async function fetchLmsCatalogAndPs(signal?: AbortSignal): Promise<{
  ls: unknown;
  ps: unknown;
}> {
  const [lsRes, psRes] = await Promise.all([
    apiFetch<{ data?: unknown }>("/api/lms/ls", { signal }),
    apiFetch<{ data?: unknown }>("/api/lms/ps", { signal }),
  ]);
  return {
    ls: lsRes.data ?? lsRes,
    ps: psRes.data ?? psRes,
  };
}

export function loadedKeysFromLsPs(ls: unknown, ps: unknown): string[] {
  return dedupeLoadedModelKeys(extractLoadedModelKeys(ps), ls);
}
