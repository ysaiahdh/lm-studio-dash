import { formatRelativeShort } from "../../lib/format";

export type ActivityFeedEntry = {
  model: string;
  lastTs: number;
  chunks: number;
  snippet?: string;
};

export function ActivityFeed({ entries }: { entries: ActivityFeedEntry[] }) {
  if (!entries.length) {
    return (
      <p className="py-4 text-center text-sm text-muted-foreground">No recent streaming completions observed.</p>
    );
  }
  return (
    <ul className="mt-2 flex flex-col gap-2">
      {entries.map((e, i) => (
        <li
          key={`${e.model}:${e.lastTs}:${i}`}
          className="rounded-xl border border-border bg-gradient-to-br from-muted/40 to-transparent px-3 py-2.5"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="font-mono text-xs font-medium text-foreground">
              <code>{e.model}</code>
            </span>
            <span className="text-xs tabular-nums text-muted-foreground">
              {e.chunks} chunks · {formatRelativeShort(e.lastTs)}
            </span>
          </div>
          {e.snippet ? (
            <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{e.snippet}</p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
