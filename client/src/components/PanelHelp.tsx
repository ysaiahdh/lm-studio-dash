import type { CSSProperties } from "react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleHelp } from "lucide-react";

export type PanelHelpContent = {
  purpose: string;
  dataSource: string;
  underTheHood: string[];
  caveats?: string;
};

const LEAVE_MS = 140;
const POP_Z = 400;

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function PanelHelp({ content, label = "About this panel" }: { content: PanelHelpContent; label?: string }) {
  const id = useId();
  const popId = `${id}-pop`;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [popStyle, setPopStyle] = useState<CSSProperties>({});

  const clearLeaveTimer = useCallback(() => {
    if (leaveTimer.current != null) {
      clearTimeout(leaveTimer.current);
      leaveTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    clearLeaveTimer();
    leaveTimer.current = setTimeout(() => setOpen(false), LEAVE_MS);
  }, [clearLeaveTimer]);

  const updatePopPosition = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = typeof window !== "undefined" ? window.innerWidth : 800;
    const w = Math.min(340, vw * 0.86);
    const left = clamp(r.right - w, 8, vw - w - 8);
    setPopStyle({
      position: "fixed",
      left,
      top: r.top - 8,
      width: w,
      transform: "translateY(-100%)",
      zIndex: POP_Z,
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePopPosition();
    const onScroll = () => updatePopPosition();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, updatePopPosition]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (
        popRef.current?.contains(e.target as Node) ||
        btnRef.current?.contains(e.target as Node)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  const pop = open && (
    <div
      ref={popRef}
      id={popId}
      className="panel-help-pop panel-help-pop-portal"
      role="tooltip"
      style={popStyle}
      onMouseEnter={clearLeaveTimer}
      onMouseLeave={scheduleClose}
    >
      <p className="panel-help-purpose">{content.purpose}</p>
      <p className="panel-help-meta">
        <strong>Source:</strong> {content.dataSource}
      </p>
      {content.underTheHood.length > 0 ? (
        <div className="panel-help-uth">
          <strong>Details</strong>
          <ul>
            {content.underTheHood.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {content.caveats && (
        <p className="panel-help-caveat">
          <strong>Heads-up:</strong> {content.caveats}
        </p>
      )}
    </div>
  );

  return (
    <span className="panel-help-wrap">
      <button
        ref={btnRef}
        type="button"
        className="panel-help-btn inline-flex items-center justify-center"
        aria-label={label}
        aria-expanded={open}
        aria-controls={popId}
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => {
          clearLeaveTimer();
          setOpen(true);
        }}
        onMouseLeave={scheduleClose}
        onFocus={() => {
          clearLeaveTimer();
          setOpen(true);
        }}
        onBlur={(e) => {
          if (!popRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
      >
        <CircleHelp className="size-3.5" strokeWidth={2.25} aria-hidden />
      </button>
      {typeof document !== "undefined" && pop ? createPortal(pop, document.body) : null}
    </span>
  );
}
