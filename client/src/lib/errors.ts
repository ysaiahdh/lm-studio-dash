export function isAbortError(e: unknown): boolean {
  return e instanceof DOMException
    ? e.name === "AbortError"
    : e instanceof Error && e.name === "AbortError";
}

export function toErrMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
