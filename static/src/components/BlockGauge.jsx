export function BlockGauge({ value, min = 0, max = 100, segments = 10, getColor }) {
  const hasVal = typeof value === "number" && Number.isFinite(value);
  const rawPct = hasVal && max > min ? (value - min) / (max - min) : 0;
  const pct = Math.max(0, Math.min(1, rawPct));
  const activeCount = hasVal ? Math.round(pct * segments) : 0;
  const activeColor = hasVal ? (getColor ? getColor(pct, value) : "bg-sky-400") : "";
  return (
    <div className="flex items-center gap-1 mt-1.5" aria-hidden="true">
      {Array.from({ length: segments }, (_, idx) => (
        <span
          key={idx}
          className={`h-2 rounded-[2px] flex-1 transition-colors duration-150 ${
            idx < activeCount ? activeColor : "bg-slate-200 dark:bg-slate-800/80"
          }`}
        />
      ))}
    </div>
  );
}
