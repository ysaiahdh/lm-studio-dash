import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Subtle container for filters, toolbars, and secondary controls. */
export function TonedPanel({
  children,
  className,
  padding = "md",
}: {
  children: ReactNode;
  className?: string;
  /** `sm`: compact rows; `md`: default; `none`: no padding */
  padding?: "none" | "sm" | "md";
}) {
  const pad =
    padding === "none"
      ? ""
      : padding === "sm"
        ? "px-3 py-2.5 sm:px-3.5"
        : "px-3 py-3 sm:px-4 sm:py-3.5";
  return (
    <div
      className={cn(
        "rounded-xl border border-border/35 bg-muted/[0.04] shadow-none backdrop-blur-[1px]",
        pad,
        className,
      )}
    >
      {children}
    </div>
  );
}
