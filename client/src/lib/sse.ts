import { getApiKey } from "./api";

async function consumeSseReader(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  onEvent: (event: string, data: unknown) => void
): Promise<void> {
  const dec = new TextDecoder();
  let buffer = "";
  let eventName = "message";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n\n")) >= 0) {
      const raw = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 2);
      for (const line of raw.split("\n")) {
        if (line.startsWith("event:")) {
          eventName = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          const payload = line.slice(5).trim();
          try {
            onEvent(eventName, JSON.parse(payload));
          } catch {
            onEvent(eventName, payload);
          }
        }
      }
      eventName = "message";
    }
  }
}

async function openSse(
  url: string,
  opts?: { signal?: AbortSignal }
): Promise<ReadableStreamDefaultReader<Uint8Array>> {
  const headers: Record<string, string> = {};
  const key = getApiKey();
  if (key) headers["X-API-Key"] = key;
  const res = await fetch(url, { headers, signal: opts?.signal });
  if (!res.ok) {
    const t = await res.text();
    throw new Error(t || `HTTP ${res.status}`);
  }
  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body");
  return reader;
}

export async function streamAuthSse(
  pathWithQuery: string,
  onEvent: (event: string, data: unknown) => void,
  opts?: { signal?: AbortSignal }
): Promise<void> {
  const reader = await openSse(pathWithQuery, opts);
  await consumeSseReader(reader, onEvent);
}

export async function streamDownloadSse(
  query: string,
  onEvent: (event: string, data: unknown) => void
): Promise<void> {
  const reader = await openSse(`/api/downloads/stream?${query}`);
  await consumeSseReader(reader, onEvent);
}
