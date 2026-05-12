const KEY = "lm-dash-api-key";

export function getApiKey(): string {
  return localStorage.getItem(KEY) ?? "";
}

export function setApiKey(value: string): void {
  if (value) localStorage.setItem(KEY, value);
  else localStorage.removeItem(KEY);
}

/** Merge optional headers with stored API key (if any). */
export function authHeaders(
  base?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...(base ?? {}) };
  const key = getApiKey();
  if (key) headers["X-API-Key"] = key;
  return headers;
}

export async function apiFetch<T>(
  path: string,
  init?: RequestInit & { json?: unknown }
): Promise<T> {
  const headers = authHeaders(init?.headers as Record<string, string> | undefined);
  let body = init?.body;
  if (init?.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(init.json);
  }
  const res = await fetch(path, { ...init, headers, body });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    let msg =
      typeof data === "object" && data && "error" in data
        ? String((data as { error: unknown }).error)
        : text;
    if (
      res.status === 401 &&
      (msg === "Unauthorized" || msg.includes("Unauthorized"))
    ) {
      msg +=
        " Set the API key in Settings (same value as server API_KEY in .env), or open the app via Vite dev (npm run dev) or http://127.0.0.1 on the host so the key can be applied automatically.";
    }
    throw new Error(msg || `HTTP ${res.status}`);
  }
  return data as T;
}
