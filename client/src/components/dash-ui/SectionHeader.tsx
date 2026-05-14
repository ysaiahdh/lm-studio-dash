import type { ReactNode } from "react";
import type { PanelHelpContent } from "../PanelHelp";
import { PanelHelp } from "../PanelHelp";
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  helpContent?: PanelHelpContent;
  helpLabel?: string;
  /** Extra controls on the right (e.g. dialog trigger). */
  actions?: ReactNode;
  className?: string;
};

export function SectionHeader({ title, helpContent, helpLabel, actions, className }: Props) {
  return (
    <div className={cn("mb-3 flex items-start justify-between gap-3", className)}>
      <h3 className="font-display text-base font-semibold tracking-tight text-foreground sm:text-lg">
        {title}
      </h3>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        {helpContent && helpLabel ? <PanelHelp content={helpContent} label={helpLabel} /> : null}
      </div>
    </div>
  );
}
