import { LineChartCanvas, filterActiveSeries } from "../charts/LineChartCanvas.jsx";
import { CHART_GROUPS } from "../domain/constants.js";

export function LiveChartsPanel({
  liveSubTab,
  history,
  chartWindowLabel = "5m",
  chartPaused,
  onToggleChartPaused,
  customOpen,
  onToggleCustomOpen,
  customKeys,
  onToggleCustomKey,
  customNorm,
  onToggleCustomNorm,
  pidCatalog,
  activeProfile,
  theme,
}) {
  const availKeys = Object.keys(history).filter(
    (k) => k !== "labels" && k !== "timestamps" && Array.isArray(history[k]) && history[k].some((v) => typeof v === "number" && Number.isFinite(v))
  );
  const selectedActive = customKeys.filter((k) => availKeys.includes(k));
  const distinctUnits = new Set(selectedActive.map((k) => pidCatalog.find((p) => p.key === k)?.unit || ""));
  const visibleGroups = Object.entries(CHART_GROUPS).filter(
    ([, g]) => filterActiveSeries(g.series, history, activeProfile.has_turbo).length > 0
  );

  return (
    <div className={`${liveSubTab === "charts" ? "block" : "hidden"} lg:block lg:col-span-7 space-y-3`}>
      <div className="bg-panel border border-borderc rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
          <span className="text-xs font-semibold text-slate-200">Live charts</span>
          <span className="text-[11px] text-slate-400">Last {chartWindowLabel} · Pause freezes display only</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            aria-expanded={customOpen}
            onClick={onToggleCustomOpen}
            className={`px-3 py-1.5 rounded-lg text-xs border min-h-[40px] ${
              customOpen
                ? "bg-sky-900/60 border-sky-500 text-sky-200"
                : "border-slate-700 bg-slatebg text-slate-300"
            }`}
          >
            Custom compare
          </button>
          <button
            aria-pressed={chartPaused}
            onClick={onToggleChartPaused}
            className={`px-3 py-1.5 rounded-lg text-xs border min-h-[40px] ${
              chartPaused
                ? "bg-amber-950/60 border-amber-600 text-amber-200"
                : "border-slate-700 bg-slatebg text-slate-300"
            }`}
          >
            {chartPaused ? "Resume" : "Pause"}
          </button>
        </div>
      </div>

      {customOpen && (
        <div className="bg-panel border border-sky-800/70 rounded-xl p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-sky-200">Custom compare</span>
              {chartPaused && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border bg-amber-950/70 border-amber-600/70 text-amber-200">
                  PAUSED
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              {distinctUnits.size > 2 && !customNorm && (
                <span className="text-[11px] text-amber-300">3+ units: normalize recommended</span>
              )}
              <button
                aria-pressed={customNorm}
                onClick={onToggleCustomNorm}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border min-h-[36px] ${
                  customNorm
                    ? "bg-sky-900/60 border-sky-500 text-sky-200"
                    : "bg-slatebg border-slate-700 text-slate-300"
                }`}
              >
                Normalize 0–100%
              </button>
            </div>
          </div>
          {availKeys.length === 0 ? (
            <div className="text-xs text-slate-400">Connect and poll to pick active metrics.</div>
          ) : (
            <>
              <div className={`flex flex-wrap gap-1.5 ${availKeys.length > 12 ? "max-h-28 overflow-y-auto" : ""}`}>
                {availKeys.map((k) => {
                  const p = pidCatalog.find((x) => x.key === k);
                  const active = customKeys.includes(k);
                  return (
                    <button
                      key={k}
                      aria-pressed={active}
                      onClick={() => onToggleCustomKey(k)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-mono border min-h-[36px] ${
                        active
                          ? "bg-sky-800/70 border-sky-500 text-sky-100"
                          : "bg-slatebg border-slate-700 text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      {p ? p.label : k}
                    </button>
                  );
                })}
              </div>
              {selectedActive.length === 0 ? (
                <div className="text-xs text-slate-400">Select one or more metrics above to plot.</div>
              ) : (
                <LineChartCanvas
                  mode="custom"
                  history={history}
                  selectedKeys={selectedActive}
                  normalize={customNorm}
                  paused={chartPaused}
                  pidCatalog={pidCatalog}
                  theme={theme}
                />
              )}
            </>
          )}
        </div>
      )}

      {visibleGroups.length === 0 ? (
        <div className="bg-panel border border-borderc rounded-xl p-4 text-xs text-slate-400">
          No chart data yet. Connect and start polling to plot active metrics.
        </div>
      ) : (
        visibleGroups.map(([key, g]) => {
          let b1s2Note = null;
          if (key === "o2_cat") {
            const b1s2Arr = (history.o2_b1s2 || []).filter((v) => typeof v === "number" && Number.isFinite(v));
            if (b1s2Arr.length === 0) {
              b1s2Note = "O2 B1S2 (0115): not reported by ECU";
            } else if (b1s2Arr.every((v) => v >= 1.26)) {
              const last = b1s2Arr[b1s2Arr.length - 1];
              b1s2Note = `O2 B1S2 (0115) hidden: ${last.toFixed(3)} V (0xFF no signal / single-O2 calibration)`;
            }
          }
          return (
            <div key={key} className="bg-panel border border-borderc rounded-xl p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200">{g.label}</span>
                {chartPaused && (
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border bg-amber-950/70 border-amber-600/70 text-amber-200">
                    PAUSED
                  </span>
                )}
              </div>
              {b1s2Note && (
                <div className="text-[11px] font-mono text-amber-300 bg-amber-950/40 border border-amber-800/50 rounded-md px-2.5 py-1">
                  {b1s2Note}
                </div>
              )}
              <LineChartCanvas
                mode="group"
                history={history}
                chartGroup={key}
                paused={chartPaused}
                label={g.label}
                hasTurbo={activeProfile.has_turbo}
                theme={theme}
              />
              {g.subtitle && <div className="text-[11px] text-slate-400 pt-1">{g.subtitle}</div>}
            </div>
          );
        })
      )}
    </div>
  );
}
