import * as React from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type Align = "left" | "right" | "center";

/**
 * Dotted underline label inside `<th>` or `<TableHead>`; hover shows how the column is defined.
 */
export function TableColumnHint({
  hint,
  children,
  className,
  align = "left",
}: {
  hint: string;
  children: React.ReactNode;
  className?: string;
  align?: Align;
}) {
  const alignCls =
    align === "right"
      ? "block w-full text-end"
      : align === "center"
        ? "block w-full text-center"
        : "inline-block max-w-full text-start";

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className={cn(
            "cursor-help border-b border-dotted border-muted-foreground/50",
            alignCls,
            className,
          )}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent
        side="top"
        sideOffset={6}
        className={cn(
          "max-w-[min(28rem,92vw)] px-3 py-2 text-xs font-normal normal-case leading-relaxed",
          "bg-popover text-popover-foreground border border-border shadow-md",
        )}
      >
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}
