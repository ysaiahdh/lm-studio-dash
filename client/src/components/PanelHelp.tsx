import { useEffect, useId, useRef, useState } from "react";

export type PanelHelpContent = {
  purpose: string;
  dataSource: string;
  underTheHood: string[];
  caveats?: string;
};

export function PanelHelp({ content, label = "About this panel" }: { content: PanelHelpContent; label?: string }) {
  const id = useId();
  const popId = `${id}-pop`;
  const [open, setOpen] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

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

  return (
    <span className="panel-help-wrap">
      <button
        ref={btnRef}
        type="button"
        className="panel-help-btn"
        aria-label={label}
        aria-expanded={open}
        aria-controls={popId}
        onClick={() => setOpen((v) => !v)}
        onMouseEnter={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!popRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
        }}
      >
        ?
      </button>
      {open && (
        <div ref={popRef} id={popId} className="panel-help-pop" role="tooltip">
          <p className="panel-help-purpose">{content.purpose}</p>
          <p className="panel-help-meta">
            <strong>Data:</strong> {content.dataSource}
          </p>
          <div className="panel-help-uth">
            <strong>Under the hood</strong>
            <ul>
              {content.underTheHood.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </div>
          {content.caveats && (
            <p className="panel-help-caveat">
              <strong>Note:</strong> {content.caveats}
            </p>
          )}
        </div>
      )}
    </span>
  );
}
