export function SampleTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: { dataKey: string; value: number; name: string }[];
  label?: string;
}) {
  if (!active || !payload?.length) return null;
  return (
    <div className="chart-tooltip">
      <div className="chart-tooltip-title">{label}</div>
      {payload.map((p) => {
        const v = p.value;
        const formatted =
          typeof v === "number" && !Number.isNaN(v)
            ? v.toFixed(2)
            : v == null || (typeof v === "number" && Number.isNaN(v))
              ? "—"
              : String(v);
        return (
          <div key={p.dataKey} className="chart-tooltip-row">
            <span>{p.name}</span>
            <span>{formatted}</span>
          </div>
        );
      })}
    </div>
  );
}
