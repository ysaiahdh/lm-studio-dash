import type { ReactNode } from "react";
import type { PanelHelpContent } from "../PanelHelp";
import { PanelHelp } from "../PanelHelp";
import { cn } from "@/lib/utils";

type Props = {
  id?: string;
  title: string;
  kicker?: string;
  description?: ReactNode;
  helpContent?: PanelHelpContent;
  helpLabel?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Accent underline + bottom rule for primary sections */
  emphasis?: boolean;
  heading?: "h2" | "h3";
};

export function PageSection({
  id,
  title,
  kicker,
  description,
  helpContent,
  helpLabel,
  actions,
  children,
  className,
  emphasis = false,
  heading = "h2",
}: Props) {
  const titleClass = cn(
    "font-display font-semibold tracking-tight text-foreground",
    heading === "h2" && "text-lg sm:text-[1.35rem]",
    heading === "h3" && "text-base sm:text-lg",
  );

  const titleBlock = (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {heading === "h2" ? (
        <h2 className={titleClass}>{title}</h2>
      ) : (
        <h3 className={titleClass}>{title}</h3>
      )}
      {helpContent && helpLabel ? <PanelHelp content={helpContent} label={helpLabel} /> : null}
    </div>
  );

  return (
    <section id={id} className={cn("min-w-0 scroll-mt-4", className)}>
      <header
        className={cn(
          "mb-4 flex flex-col gap-1 sm:flex-row sm:items-start sm:justify-between sm:gap-4",
          emphasis && "border-b border-border/55 pb-4",
        )}
      >
        <div className="min-w-0 flex-1 space-y-2">
          {kicker ? (
            <p className="text-[0.65rem] font-semibold uppercase tracking-[0.12em] text-muted-foreground/95">
              {kicker}
            </p>
          ) : null}
          {emphasis ? (
            <div className="space-y-2">
              {titleBlock}
              <span className="block h-0.5 w-12 max-w-full rounded-full bg-primary/75 sm:w-16" aria-hidden />
            </div>
          ) : (
            titleBlock
          )}
          {description ? (
            <div className="w-full min-w-0 max-w-full text-sm leading-relaxed text-foreground/72">
              {description}
            </div>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </header>
      {children}
    </section>
  );
}
