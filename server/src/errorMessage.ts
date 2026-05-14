export function toErrMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Wraps low-level Node/`undici` fetch errors when calling LM Studio from the server
 * so the UI shows actionable text instead of bare "fetch failed".
 */
export function upstreamLmConnectionHint(baseUrl: string, err: unknown): string {
  const m = toErrMessage(err);
  const mc = m.toLowerCase();
  const looksNet =
    mc.includes("fetch failed") ||
    mc.includes("failed to fetch") ||
    mc.includes("econnrefused") ||
    mc.includes("enotfound") ||
    mc.includes("econnreset") ||
    mc.includes("etimedout") ||
    mc.includes("socket hang up") ||
    mc.includes("network error");
  const detail = looksNet
    ? "could not open an HTTP connection (LM Studio not reachable from the dashboard process). Start LM Studio, enable the local API server on the port shown in LM Studio, and set LM_BASE_URL in the dashboard .env to that URL (default http://127.0.0.1:1234). If LM Studio requires an API key, set LM_API_TOKEN or the LM API token in Settings."
    : m;
  return `LM Studio at ${baseUrl}: ${detail}`;
}
