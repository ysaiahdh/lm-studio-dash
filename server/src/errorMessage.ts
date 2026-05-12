export function toErrMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
