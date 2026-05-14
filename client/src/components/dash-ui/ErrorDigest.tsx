export type ErrorDigestItem = { id: number; ts: number; type: string; payload?: unknown };

function pickStr(v: unknown): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.trim();
  return t.length ? t : undefined;
}

function pickNum(v: unknown): number | undefined {
  return typeof v === "number" && Number.isFinite(v) ? v : undefined;
}

function parseErrorPayload(raw: unknown): Record<string, unknown> | null {
  if (raw == null) return null;
  if (typeof raw === "object" && !Array.isArray(raw)) return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const o = JSON.parse(raw) as unknown;
      if (typeof o === "object" && o !== null && !Array.isArray(o)) return o as Record<string, unknown>;
    } catch {
      return null;
    }
  }
  return null;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return `${s.slice(0, max)}…`;
}

function typeShortLabel(type: string): string {
  if (type === "lms_error") return "LM";
  if (type === "http_error") return "HTTP";
  return type;
}

function formatWhere(type: string, p: Record<string, unknown> | null): string {
  if (!p) return typeShortLabel(type);
  const route = pickStr(p.route) ?? pickStr(p.step);
  const path = pickStr(p.path);
  const url = pickStr(p.url);
  const status = pickNum(p.status);
  const viaProxy = p.proxy === true;

  const bits: string[] = [];
  if (type === "lms_error") {
    bits.push(route ?? "LM Studio");
  } else {
    if (path) bits.push(path);
    else if (url) bits.push(truncate(url, 72));
    else bits.push("request");
    if (status != null) bits.push(String(status));
  }
  if (viaProxy) bits.push("proxy");
  return bits.join(" · ");
}

function formatDetail(p: Record<string, unknown> | null): string {
  if (!p) return "";
  const raw =
    pickStr(p.message) ??
    pickStr(p.text) ??
    pickStr(p.body) ??
    pickStr(p.snippet) ??
    "";
  return truncate(raw.replace(/\s+/g, " "), 360);
}

export function ErrorDigest({ items }: { items: ErrorDigestItem[] }) {
  if (!items.length) {
    return <p className="text-sm text-muted-foreground">No errors in the last 24h.</p>;
  }
  return (
    <div className="mt-2 max-h-[min(38vh,15rem)] overflow-y-auto overscroll-y-contain pr-1">
      <ul className="divide-y divide-border/40">
        {items.map((e) => {
          const payload = parseErrorPayload(e.payload);
          const where = formatWhere(e.type, payload);
          const detail = formatDetail(payload);
          return (
            <li key={e.id} className="flex gap-3 py-2.5 first:pt-0">
              <time
                className="w-[10.5rem] shrink-0 text-xs tabular-nums text-muted-foreground"
                dateTime={new Date(e.ts).toISOString()}
              >
                {new Date(e.ts).toLocaleString()}
              </time>
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="text-xs text-muted-foreground">{typeShortLabel(e.type)}</span>
                  <span className="min-w-0 text-xs font-medium leading-snug text-foreground/90">{where}</span>
                </div>
                {detail ? (
                  <p className="text-xs leading-snug text-muted-foreground line-clamp-3" title={detail}>
                    {detail}
                  </p>
                ) : (
                  <p className="text-xs italic text-muted-foreground/80">No extra detail on this event.</p>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
