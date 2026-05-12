import { useCallback, useState } from "react";
import { apiFetch } from "../lib/api";
import { useReportError } from "../context/ErrorToastContext";
import { toErrMessage } from "../lib/errors";

type Props = {
  summaryLabel?: string;
  className?: string;
  panelClassName?: string;
  /** When true, summary inherits sizing from parent (e.g. `text-xs` on `details`). */
  inheritSummarySize?: boolean;
};

/**
 * Lazy-loads `GET /api/lms/server/status` when the details panel opens.
 */
export function LmsStatusPanel({
  summaryLabel = "LMS",
  className = "",
  panelClassName = "",
  inheritSummarySize = false,
}: Props) {
  const reportError = useReportError();
  const [text, setText] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await apiFetch<{ text?: string; error?: string }>(
        "/api/lms/server/status",
      );
      if (r.error) {
        reportError(r.error, { title: "LMS server status" });
        setText(null);
      } else setText(r.text ?? "");
    } catch (e) {
      reportError(toErrMessage(e), { title: "LMS server status" });
      setText(null);
    } finally {
      setLoading(false);
    }
  }, [reportError]);

  return (
    <details
      className={className}
      onToggle={(e) => {
        const el = e.currentTarget;
        if (!el.open || text != null) return;
        void load();
      }}
    >
      <summary
        className={`cursor-pointer list-none font-semibold text-primary hover:text-primary/90 group-open:text-muted-foreground [&::-webkit-details-marker]:hidden${inheritSummarySize ? " text-inherit" : " text-sm"}`}
      >
        {summaryLabel}
      </summary>
      <div className={panelClassName || "mt-2"}>
        {loading && <span className="text-muted-foreground">Loading…</span>}
        {!loading && text != null && (
          <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-all font-mono text-[0.7rem] leading-relaxed">
            {text}
          </pre>
        )}
      </div>
    </details>
  );
}
