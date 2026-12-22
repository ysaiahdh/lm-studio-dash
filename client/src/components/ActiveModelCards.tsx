import type { CSSProperties } from "react";
import type { ActiveModelInfo } from "../lib/activeModels";
import { formatTps, formatMs, formatBytesShort } from "../lib/format";
import { modelAccent } from "../lib/gpu";
import { cn } from "@/lib/utils";

function Metric({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="amc-metric" title={title}>
      <span className="amc-metric-label">{label}</span>
      <span className="amc-metric-value tabular-nums">{value}</span>
    </div>
  );
}

/**
 * Color-coded cards for all simultaneously loaded models (active + idle),
 * showing quantization, size, context, GPU, throughput and recent requests.
 */
export function ActiveModelCards({
  models,
  className,
  compact,
}: {
  models: ActiveModelInfo[];
  className?: string;
  compact?: boolean;
}) {
  if (!models.length) return null;
  return (
    <div className={cn("amc-grid", compact && "amc-grid--compact", className)}>
      {models.map((m) => {
        const accent = modelAccent(m.model);
        const ctx = m.contextLength ?? m.maxContextLength;
        return (
          <article
            key={m.model}
            className={cn("amc-card", m.active && "amc-card--active")}
            style={{ "--model-accent": accent } as CSSProperties}
          >
            <header className="amc-head">
              <span className="amc-dot" style={{ background: accent }} aria-hidden />
              <span
                className={cn(
                  "amc-status",
                  m.active ? "amc-status--active" : "amc-status--idle",
                )}
              >
                {m.active ? "Active" : "Idle"}
              </span>
              {m.quantization ? (
                <span className="amc-quant">{m.quantization}</span>
              ) : null}
              {m.gpu ? <span className="amc-gpu">GPU {m.gpu}</span> : null}
            </header>
            <code className="amc-model" title={m.model}>
              {m.model}
            </code>
            <div className="amc-chips">
              {m.sizeBytes != null ? <span>Size {formatBytesShort(m.sizeBytes)}</span> : null}
              {ctx != null ? (
                <span>
                  Context {ctx.toLocaleString()}
                  {m.maxContextLength != null && m.maxContextLength !== ctx
                    ? ` / ${m.maxContextLength.toLocaleString()}`
                    : ""}
                </span>
              ) : null}
              {m.architecture ? <span>{m.architecture}</span> : null}
              {m.publisher ? <span>{m.publisher}</span> : null}
            </div>
            <div className="amc-metrics">
              <Metric label="tok/s" value={formatTps(m.tokensPerSecond)} />
              <Metric label="Recent req" value={m.recentRequests.toLocaleString()} title="Last 15 min" />
              <Metric label="24h req" value={m.requests24h.toLocaleString()} />
              <Metric label="TTFT" value={formatMs(m.avgTtftMs)} />
              <Metric label="Latency" value={formatMs(m.avgLatencyMs)} />
              <Metric
                label="Last request"
                value={
                  m.lastRequestTs != null
                    ? new Date(m.lastRequestTs).toLocaleTimeString(undefined, {
                        hour: "2-digit",
                        minute: "2-digit",
                        second: "2-digit",
                      })
                    : "—"
                }
              />
            </div>
            {!compact ? (
              <div className="amc-foot tabular-nums">
                <span>{m.recentCompletionTokens.toLocaleString()} out tokens (recent)</span>
                <span>{m.completionTokens24h.toLocaleString()} out (24h)</span>
              </div>
            ) : null}
          </article>
        );
      })}
    </div>
  );
}
