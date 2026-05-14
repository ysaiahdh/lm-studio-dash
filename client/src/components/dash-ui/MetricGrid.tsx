import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export function MetricTile({
  label,
  value,
  hint,
  sub,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: string;
  sub?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border border-border/55 bg-muted/[0.12] px-3 py-2.5 shadow-none transition-colors duration-200 hover:border-primary/25 hover:bg-muted/[0.18]",
        className,
      )}
      title={hint}
    >
      <div className="text-[0.65rem] font-semibold uppercase tracking-[0.08em] text-muted-foreground/95">
        {label}
      </div>
      <div className="relative mt-0.5 font-[family-name:var(--font-display)] text-lg font-semibold tabular-nums tracking-tight text-foreground">
        {value}
      </div>
      {sub ? (
        <div className="relative mt-0.5 text-[0.68rem] leading-snug text-foreground/65">
          {sub}
        </div>
      ) : null}
    </div>
  );
}

export function MetricGrid({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "mt-2 grid grid-cols-[repeat(auto-fit,minmax(5.5rem,1fr))] gap-2 sm:gap-3",
        className,
      )}
    >
      {children}
    </div>
  );
}
