import type { CSSProperties } from "react";
import {
  computeGpuTotals,
  formatGiB,
  formatGpuPower,
  formatPct,
  formatTemp,
  fractionOf,
  gpuAccent,
  type GpuMetric,
  type GpuTotals,
} from "../lib/gpu";
import { cn } from "@/lib/utils";

function Gauge({
  fraction,
  accent,
  thin,
}: {
  fraction: number;
  accent: string;
  thin?: boolean;
}) {
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  return (
    <div className={cn("gpu-gauge", thin && "gpu-gauge--thin")} aria-hidden>
      <div
        className="gpu-gauge-fill"
        style={{ width: `${100 * f}%`, background: accent } as CSSProperties}
      />
    </div>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="gpu-stat">
      <span className="gpu-stat-label">{label}</span>
      <span className="gpu-stat-value tabular-nums">{value}</span>
      {sub ? <span className="gpu-stat-sub tabular-nums">{sub}</span> : null}
    </div>
  );
}

/**
 * Per-GPU telemetry cards + combined Dual-GPU / multi-GPU aggregate.
 * Works with one GPU or an arbitrary array; color-coded per index.
 */
export function GpuCards({
  gpus,
  totals,
  className,
  showAggregate = true,
}: {
  gpus: GpuMetric[];
  totals?: GpuTotals;
  className?: string;
  showAggregate?: boolean;
}) {
  if (!gpus.length) return null;
  const t = totals ?? computeGpuTotals(gpus);
  const vramFrac = fractionOf(t.totalVramUsedBytes, t.totalVramTotalBytes);
  const powerFrac = fractionOf(t.totalPowerWatts, t.powerLimitWatts);

  return (
    <section className={cn("gpu-fleet", className)} aria-label="GPU telemetry">
      {showAggregate ? (
        <div className="gpu-fleet-head">
          <div className="gpu-fleet-title-wrap">
            <span className="gpu-fleet-kicker">
              {gpus.length > 1 ? `${gpus.length} GPUs · combined` : "GPU telemetry"}
            </span>
            <div className="gpu-fleet-totals">
              <div className="gpu-fleet-total gpu-fleet-total--wide">
                <span className="gpu-stat-label">Total VRAM</span>
                <span className="gpu-fleet-total-value tabular-nums">
                  {formatGiB(t.totalVramUsedBytes, 2)}
                  <span className="gpu-fleet-total-unit"> / {formatGiB(t.totalVramTotalBytes, 1)}</span>
                </span>
                <Gauge fraction={vramFrac} accent="linear-gradient(90deg,#2dd4bf,#a78bfa)" />
              </div>
              <div className="gpu-fleet-total">
                <span className="gpu-stat-label">GPU power</span>
                <span className="gpu-fleet-total-value tabular-nums">
                  {t.totalPowerWatts != null ? `${t.totalPowerWatts.toFixed(1)} W` : "—"}
                  {t.powerLimitWatts != null ? (
                    <span className="gpu-fleet-total-unit"> / {t.powerLimitWatts.toFixed(0)} W</span>
                  ) : null}
                </span>
                <Gauge fraction={powerFrac} accent="linear-gradient(90deg,#fbbf24,#f472b6)" />
              </div>
              <div className="gpu-fleet-mini">
                <span className="gpu-stat-label">Avg load</span>
                <span className="gpu-fleet-mini-value tabular-nums">{formatPct(t.avgUtilizationGpu)}</span>
              </div>
              <div className="gpu-fleet-mini">
                <span className="gpu-stat-label">Avg temp</span>
                <span className="gpu-fleet-mini-value tabular-nums">{formatTemp(t.avgGpuTempC)}</span>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <div className="gpu-grid" style={{ "--gpu-count": gpus.length } as CSSProperties}>
        {gpus.map((g, i) => {
          const accent = gpuAccent(g.index >= 0 ? g.index : i);
          const memFrac = fractionOf(g.memoryUsedBytes, g.memoryTotalBytes);
          const utilFrac = fractionOf(g.utilizationGpu, 100);
          const pwrFrac = fractionOf(g.powerWatts, g.powerLimitWatts);
          return (
            <article
              key={`${g.index}-${g.uuid ?? g.name}`}
              className="gpu-card"
              style={{ "--gpu-accent": accent } as CSSProperties}
            >
              <header className="gpu-card-head">
                <span className="gpu-index-badge">GPU {g.index}</span>
                <span className="gpu-source-chip">{g.source === "nvidia-smi" ? "nvidia-smi" : g.source ?? "probe"}</span>
              </header>
              <p className="gpu-name" title={g.name}>
                {g.name}
              </p>

              <div className="gpu-card-block">
                <div className="gpu-card-row">
                  <span className="gpu-stat-label">VRAM</span>
                  <span className="gpu-card-value tabular-nums">
                    {formatGiB(g.memoryUsedBytes, 2)}
                    <span className="gpu-fleet-total-unit"> / {formatGiB(g.memoryTotalBytes, 1)}</span>
                  </span>
                </div>
                <Gauge fraction={memFrac} accent={accent} />
                <div className="gpu-card-row gpu-card-row--muted">
                  <span className="gpu-stat-label">Utilization</span>
                  <span className="gpu-card-value tabular-nums">{formatPct(g.utilizationGpu)}</span>
                </div>
                <Gauge fraction={utilFrac} accent={accent} thin />
              </div>

              <div className="gpu-stats-grid">
                <Stat label="Temp" value={formatTemp(g.temperatureC)} />
                <Stat
                  label="Power"
                  value={g.powerWatts != null ? `${g.powerWatts.toFixed(0)} W` : "—"}
                  sub={g.powerLimitWatts != null ? `limit ${g.powerLimitWatts.toFixed(0)} W` : undefined}
                />
                <Stat
                  label="SM clock"
                  value={g.clocksSmMhz != null ? `${g.clocksSmMhz.toFixed(0)} MHz` : "—"}
                />
                <Stat
                  label="Mem clock"
                  value={g.clocksMemMhz != null ? `${g.clocksMemMhz.toFixed(0)} MHz` : "—"}
                />
                <Stat
                  label="Fan"
                  value={g.fanPercent != null ? `${g.fanPercent.toFixed(0)}%` : "—"}
                />
                <Stat
                  label="Load"
                  value={g.utilizationGpu != null ? formatPct(g.utilizationGpu) : "—"}
                  sub={g.powerWatts != null && g.powerLimitWatts != null ? formatGpuPower(g.powerWatts, g.powerLimitWatts) : undefined}
                />
              </div>
              {pwrFrac > 0 ? (
                <div className="gpu-power-track" title="Power draw vs limit">
                  <Gauge fraction={pwrFrac} accent={accent} thin />
                </div>
              ) : null}
            </article>
          );
        })}
      </div>
    </section>
  );
}
