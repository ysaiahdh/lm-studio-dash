import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

type ToastItem = { id: string; title: string; message: string; created: number };

type ReportOptions = {
  title?: string;
  /** Suppress repeat of same body within this window (ms). Default 4500. */
  dedupeMs?: number;
};

type ErrorToastContextValue = {
  reportError: (message: string, options?: ReportOptions) => void;
  dismiss: (id: string) => void;
};

const ErrorToastContext = createContext<ErrorToastContextValue | null>(null);

const DEFAULT_DEDUPE_MS = 4500;
const AUTO_DISMISS_MS = 14_000;
const MAX_VISIBLE = 5;

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function ErrorToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const lastRef = useRef<{ message: string; t: number } | null>(null);
  const timersRef = useRef<Map<string, number>>(new Map());

  const dismiss = useCallback((id: string) => {
    const t = timersRef.current.get(id);
    if (t != null) window.clearTimeout(t);
    timersRef.current.delete(id);
    setItems((prev) => prev.filter((x) => x.id !== id));
  }, []);

  const reportError = useCallback(
    (message: string, options?: ReportOptions) => {
      const trimmed = message.trim() || "Unknown error";
      const dedupeMs = options?.dedupeMs ?? DEFAULT_DEDUPE_MS;
      const now = Date.now();
      const prev = lastRef.current;
      if (prev && prev.message === trimmed && now - prev.t < dedupeMs) return;
      lastRef.current = { message: trimmed, t: now };

      const id = makeId();
      const title = options?.title?.trim() || "Something went wrong";

      setItems((prev) => {
        const next = [{ id, title, message: trimmed, created: now }, ...prev];
        return next.slice(0, MAX_VISIBLE);
      });

      const tid = window.setTimeout(() => dismiss(id), AUTO_DISMISS_MS);
      timersRef.current.set(id, tid);
    },
    [dismiss]
  );

  const value = useMemo(() => ({ reportError, dismiss }), [reportError, dismiss]);

  const portal =
    typeof document !== "undefined" && items.length > 0
      ? createPortal(
          <div
            className="pointer-events-none fixed bottom-0 right-0 z-[200] flex max-h-[min(92vh,640px)] w-full max-w-[min(100vw,26rem)] flex-col gap-2 overflow-y-auto p-3 sm:p-4"
            role="region"
            aria-label="Errors"
          >
            {items.map((item) => (
              <article
                key={item.id}
                className={cn(
                  "pointer-events-auto animate-in slide-in-from-right-4 fade-in duration-300",
                  "relative overflow-hidden rounded-lg border border-amber-500/35 bg-zinc-950/95 text-zinc-100 shadow-[0_12px_40px_-8px_rgba(0,0,0,0.55)] backdrop-blur-md",
                  "ring-1 ring-white/5"
                )}
              >
                <div className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-amber-400 to-orange-600" />
                <div className="px-4 py-3 pl-5">
                  <div className="flex items-start justify-between gap-2">
                    <h2 className="font-mono text-[0.65rem] font-bold uppercase tracking-[0.2em] text-amber-400/95">
                      {item.title}
                    </h2>
                    <button
                      type="button"
                      className="shrink-0 rounded border border-white/10 bg-white/5 px-2 py-0.5 font-mono text-[0.65rem] text-zinc-300 transition hover:bg-white/10 hover:text-white"
                      onClick={() => dismiss(item.id)}
                    >
                      Close
                    </button>
                  </div>
                  <p className="mt-2 max-h-[min(40vh,14rem)] overflow-y-auto whitespace-pre-wrap break-words font-mono text-[0.78rem] leading-relaxed text-zinc-200">
                    {item.message}
                  </p>
                </div>
              </article>
            ))}
          </div>,
          document.body
        )
      : null;

  return (
    <ErrorToastContext.Provider value={value}>
      {children}
      {portal}
    </ErrorToastContext.Provider>
  );
}

export function useReportError(): ErrorToastContextValue["reportError"] {
  const ctx = useContext(ErrorToastContext);
  if (!ctx) {
    throw new Error("useReportError must be used within ErrorToastProvider");
  }
  return ctx.reportError;
}
