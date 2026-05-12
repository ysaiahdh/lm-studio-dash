export type ErrorDigestItem = { id: number; ts: number; type: string };

export function ErrorDigest({ items }: { items: ErrorDigestItem[] }) {
  if (!items.length) {
    return <p className="text-sm text-muted-foreground">None in the last 24h.</p>;
  }
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {items.map((e) => (
        <li
          key={e.id}
          className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-muted/30 px-2.5 py-2"
        >
          <time className="text-xs tabular-nums text-muted-foreground" dateTime={new Date(e.ts).toISOString()}>
            {new Date(e.ts).toLocaleString()}
          </time>
          <span className="rounded-md border border-destructive/30 bg-destructive/10 px-2 py-0.5 text-xs font-semibold text-destructive">
            {e.type}
          </span>
        </li>
      ))}
    </ul>
  );
}
