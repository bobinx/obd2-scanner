import { SEVERITY_STYLES, normalizeSeverity } from "../domain/constants.js";
import { BlockGauge } from "./BlockGauge.jsx";
import { LiveChartsPanel } from "./LiveChartsPanel.jsx";
import { MechanicWorkbench } from "./MechanicWorkbench.jsx";

export function LiveView({
  isMobileLandscape,
  mobileTab,
  liveSubTab,
  onSelectLiveSubTab,
  onExitLandscapeToGarage,
  onExitLandscapeToCharts,
  onToggleTheme,
  status,
  activeProfile,
  metrics,
  stats,
  confirmedPetrolPrice,
  driveScore,
  perfTimer,
  redFlags,
  anomalies,
  history,
  chartPaused,
  onToggleChartPaused,
  customOpen,
  onToggleCustomOpen,
  customKeys,
  onToggleCustomKey,
  customNorm,
  onToggleCustomNorm,
  pidCatalog,
  theme,
  rightTab,
  onSelectRightTab,
  visiblePids,
  showUnsupported,
  onToggleShowUnsupported,
  severityMap,
  rawCmd,
  rawLog,
  onRawCmdChange,
  onSendRaw,
  onResetTrip,
  onResetPeaks,
  onResetPerfRun,
}) {
  const coolantMax = activeProfile.specs?.coolant_max || 103;
  const kpiCards = [
    {
      key: "rpm", label: "Engine RPM", unit: "rpm", fmt: (v) => Math.round(v),
      min: 0, max: activeProfile.redline_rpm || 6500,
      getColor: (pct) => (pct > 0.9 ? "bg-rose-500" : pct > 0.78 ? "bg-amber-400" : "bg-sky-400"),
      getValueColor: (pct) => (pct > 0.9 ? "text-rose-400" : pct > 0.78 ? "text-amber-400" : "text-slate-100"),
    },
    {
      key: "speed", label: "Speed", unit: "km/h", fmt: (v) => Math.round(v),
      min: 0, max: 160,
      getColor: () => "bg-emerald-400",
      getValueColor: () => "text-slate-100",
    },
    ...(activeProfile.has_turbo
      ? [{
          key: "boost_psi", label: "Boost", unit: "psi", fmt: (v) => v.toFixed(1),
          min: -10, max: activeProfile.specs?.max_boost_psi || 18,
          getColor: (pct) => (pct > 0.85 ? "bg-rose-500" : pct > 0.65 ? "bg-amber-400" : "bg-sky-400"),
          getValueColor: (pct) => (pct > 0.85 ? "text-rose-400" : pct > 0.65 ? "text-amber-400" : "text-slate-100"),
        }]
      : [{
          key: "engine_load", label: "Load", unit: "%", fmt: (v) => Math.round(v),
          min: 0, max: 100,
          getColor: (pct) => (pct > 0.85 ? "bg-rose-500" : pct > 0.65 ? "bg-amber-400" : "bg-sky-400"),
          getValueColor: (pct) => (pct > 0.85 ? "text-rose-400" : pct > 0.65 ? "text-amber-400" : "text-slate-100"),
        }]),
    {
      key: "coolant_temp", label: "Coolant", unit: "°C", fmt: (v) => Math.round(v),
      min: 40, max: 115,
      getColor: (_, v) => (v >= coolantMax ? "bg-rose-500" : v < 70 ? "bg-sky-400" : "bg-emerald-400"),
      getValueColor: (_, v) => (v >= coolantMax ? "text-rose-400" : v >= coolantMax - 5 ? "text-amber-400" : "text-slate-100"),
    },
    {
      key: "battery_v", label: "Battery", unit: "V", fmt: (v) => v.toFixed(1),
      min: 11.5, max: 15.0,
      getColor: (_, v) => (v < 12.1 ? "bg-rose-500" : v > 14.7 ? "bg-amber-400" : v >= 13.0 && v <= 14.6 ? "bg-emerald-400" : "bg-sky-400"),
      getValueColor: (_, v) => (v < 12.1 ? "text-rose-400" : v > 14.7 ? "text-amber-400" : "text-slate-100"),
    },
    {
      key: "fuel_lph", label: "Burn rate", unit: "L/h", fmt: (v) => v.toFixed(2),
      min: 0, max: 12,
      getColor: (pct) => (pct > 0.8 ? "bg-rose-500" : pct > 0.5 ? "bg-amber-400" : "bg-cyan-400"),
      getValueColor: (pct) => (pct > 0.8 ? "text-rose-400" : pct > 0.5 ? "text-amber-400" : "text-slate-100"),
    },
  ];

  return (
    <>
      <div className={`${isMobileLandscape || mobileTab === "live" ? "block" : "hidden"} space-y-3 md:space-y-4`}>
        {!status.connected && (
          <div className="bg-sky-950/50 border border-sky-700/60 rounded-xl p-2.5 md:p-3 flex items-center justify-between gap-2">
            <div className="text-xs text-sky-100 min-w-0">
              <span className="font-semibold text-white">{activeProfile.name}</span>
              <span className="text-sky-200"> · Connect adapter from Garage</span>
            </div>
          </div>
        )}

        <div role="tablist" aria-label="Live views" className={`${isMobileLandscape ? "hidden" : "lg:hidden"} grid grid-cols-3 gap-1 bg-panel border border-borderc rounded-xl p-1`}>
          {[
            { id: "overview", label: "Overview" },
            { id: "charts", label: "Charts" },
            { id: "mechanic", label: redFlags.length + anomalies.length > 0 ? `Mechanic·${redFlags.length + anomalies.length}` : "Mechanic" },
          ].map((st) => (
            <button
              key={st.id}
              role="tab"
              aria-selected={liveSubTab === st.id}
              onClick={() => onSelectLiveSubTab(st.id)}
              className={`py-1 text-[11px] rounded-lg font-semibold transition ${
                liveSubTab === st.id ? "bg-sky-800 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {st.label}
            </button>
          ))}
        </div>

        <div className={`${isMobileLandscape || liveSubTab === "overview" ? "block" : "hidden"} lg:block space-y-3 md:space-y-4`}>
          <div className={`grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 ${isMobileLandscape ? "gap-2" : "gap-2.5"} md:gap-3`}>
            {kpiCards.map((k) => {
              const val = metrics[k.key];
              const st = stats[k.key];
              const pct = val != null ? Math.max(0, Math.min(1, (val - k.min) / (k.max - k.min))) : 0;
              const valColor = val != null ? k.getValueColor(pct, val) : "text-slate-100";
              return (
                <div key={k.key} className={`bg-panel border border-borderc rounded-xl ${isMobileLandscape ? "p-2" : "p-3"}`}>
                  <div className="text-[11px] text-slate-400">{k.label}</div>
                  <div className={`text-xl md:text-2xl font-bold font-mono mt-0.5 ${valColor}`}>
                    {val != null ? k.fmt(val) : "--"} <span className="text-[11px] font-normal text-slate-400">{k.unit}</span>
                  </div>
                  <BlockGauge value={val} min={k.min} max={k.max} segments={10} getColor={k.getColor} />
                  <div className="text-[10px] font-mono text-slate-400 mt-1">
                    {st ? `min ${k.fmt(st.min)} / max ${k.fmt(st.max)}` : "min -- / max --"}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="bg-panel border border-borderc rounded-xl p-3.5 space-y-3">
            <div className={`grid gap-3 items-center ${metrics.fuel_level_pct != null ? "grid-cols-2 md:grid-cols-4" : "grid-cols-2 md:grid-cols-3"}`}>
              <div>
                <div className="text-[11px] text-slate-400">Fuel economy</div>
                <div className="text-lg md:text-xl font-bold font-mono text-emerald-400">
                  {metrics.inst_kml != null ? metrics.inst_kml.toFixed(1) : "--"} <span className="text-xs font-normal text-slate-400">km/L</span>
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  avg {metrics.trip_avg_kml != null ? metrics.trip_avg_kml.toFixed(1) : "--"} km/L
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Distance</div>
                <div className="text-lg md:text-xl font-bold font-mono text-sky-400">
                  {metrics.trip_km != null ? metrics.trip_km.toFixed(2) : "0.00"} <span className="text-xs font-normal text-slate-400">km</span>
                </div>
                <div className="text-[11px] font-mono text-slate-400">
                  used {metrics.trip_fuel_l != null ? metrics.trip_fuel_l.toFixed(3) : "0.000"} L
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-400">Fuel cost</div>
                <div className="text-lg md:text-xl font-bold font-mono text-rose-400">
                  ₹ {metrics.trip_cost_inr != null ? metrics.trip_cost_inr.toFixed(2) : "0.00"}
                </div>
                <div className="text-[11px] font-mono text-slate-400">at ₹{confirmedPetrolPrice}/L</div>
              </div>
              {metrics.fuel_level_pct != null && (
                <div className="min-w-[110px]">
                  <div className="text-[11px] text-slate-400">Fuel level</div>
                  <div className={`text-lg md:text-xl font-bold font-mono ${
                    metrics.fuel_level_pct < 15
                      ? "text-rose-400"
                      : metrics.fuel_level_pct < 25
                        ? "text-amber-400"
                        : "text-emerald-400"
                  }`}>
                    {Math.round(metrics.fuel_level_pct)}
                    <span className="text-xs font-normal text-slate-400"> %</span>
                  </div>
                  <BlockGauge
                    value={metrics.fuel_level_pct}
                    min={0}
                    max={100}
                    segments={10}
                    getColor={(_, v) => (v < 15 ? "bg-rose-500" : v < 25 ? "bg-amber-400" : "bg-emerald-400")}
                  />
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-borderc flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] text-slate-400">Driving score</div>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-xl font-bold font-mono text-white">{driveScore.score}</span>
                  <span className="text-xs text-slate-400">/ 100</span>
                  <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${
                    driveScore.score >= 90
                      ? "bg-amber-950/70 border-amber-500 text-amber-300"
                      : driveScore.score >= 75
                        ? "bg-slate-800 border-slate-400 text-slate-200"
                        : driveScore.score >= 60
                          ? "bg-orange-950/70 border-orange-600 text-orange-300"
                          : "bg-rose-950/70 border-rose-700 text-rose-300"
                  }`}>
                    {driveScore.score >= 90 ? "Gold" : driveScore.score >= 75 ? "Silver" : driveScore.score >= 60 ? "Bronze" : "Needs work"}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                  Smoothness {driveScore.smoothness} · Eco {driveScore.eco}
                </div>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400">
                <div>Harsh accel: <span className="text-slate-200">{driveScore.harshAccel}</span></div>
                <div>Hard brake: <span className="text-slate-200">{driveScore.hardBrake}</span></div>
                <div>High RPM: <span className="text-slate-200">{driveScore.highRpm}</span></div>
              </div>
            </div>

            <div className="pt-2 border-t border-borderc flex flex-wrap justify-end gap-2">
              <button
                onClick={onResetPeaks}
                className="flex-1 sm:flex-none bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-xs text-slate-200 min-h-[38px]"
              >
                Reset min/max
              </button>
              <button
                onClick={onResetTrip}
                className="flex-1 sm:flex-none bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-4 py-2 text-xs text-slate-200 min-h-[38px]"
              >
                Reset trip
              </button>
            </div>
          </div>

          <div className="bg-panel border border-borderc rounded-xl p-3.5 space-y-3">
            <div>
              <div className="text-xs text-slate-400">Acceleration timer</div>
              <div className="flex gap-6 mt-1 font-mono">
                <div>
                  <div className="text-[11px] text-slate-400">0–60 km/h</div>
                  <div className="text-xl font-bold text-sky-400">
                    {(perfTimer.t60 ?? (perfTimer.state === "running" ? null : perfTimer.lastT60)) != null
                      ? `${(perfTimer.t60 ?? perfTimer.lastT60).toFixed(2)}s`
                      : "--"}
                  </div>
                  {perfTimer.best60 != null && <div className="text-[10px] text-slate-400">Best {perfTimer.best60.toFixed(2)}s</div>}
                </div>
                <div>
                  <div className="text-[11px] text-slate-400">0–100 km/h</div>
                  <div className="text-xl font-bold text-emerald-400">
                    {(perfTimer.t100 ?? (perfTimer.state === "running" ? null : perfTimer.lastT100)) != null
                      ? `${(perfTimer.t100 ?? perfTimer.lastT100).toFixed(2)}s`
                      : "--"}
                  </div>
                  {perfTimer.best100 != null && <div className="text-[10px] text-slate-400">Best {perfTimer.best100.toFixed(2)}s</div>}
                </div>
              </div>
              <div className="text-[11px] font-mono text-slate-400 mt-1">
                State: {perfTimer.state} (arms at 0 km/h)
              </div>
            </div>
            <div className="pt-2 border-t border-borderc flex justify-end">
              <button
                onClick={onResetPerfRun}
                className="w-full lg:w-auto bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-4 py-2 text-xs text-slate-200 min-h-[38px]"
              >
                Reset run
              </button>
            </div>
          </div>

          {redFlags.length > 0 && (
            <div className={`bg-panel border rounded-xl p-3.5 space-y-2 ${redFlags.some((f) => normalizeSeverity(f.severity) === "error") ? "border-rose-700/70" : "border-amber-700/60"}`}>
              <div className="flex items-center justify-between">
                <span className={`text-xs font-semibold ${redFlags.some((f) => normalizeSeverity(f.severity) === "error") ? "text-rose-300" : "text-amber-300"}`}>
                  Out-of-normal readings detected ({redFlags.length})
                </span>
              </div>
              <div className="space-y-2">
                {redFlags.map((f, idx) => (
                  <div
                    key={idx}
                    className={`rounded-lg p-2.5 border text-xs flex items-start justify-between gap-2 ${SEVERITY_STYLES[normalizeSeverity(f.severity)] || SEVERITY_STYLES.warn}`}
                  >
                    <div className="min-w-0">
                      <div className="font-semibold">{f.title}</div>
                      <div className="text-[11px] opacity-90 mt-0.5">{f.description}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className={`${!isMobileLandscape && mobileTab === "live" ? "grid" : "hidden"} grid-cols-1 lg:grid-cols-12 gap-4 items-start`}>
        <LiveChartsPanel
          liveSubTab={liveSubTab}
          history={history}
          chartPaused={chartPaused}
          onToggleChartPaused={onToggleChartPaused}
          customOpen={customOpen}
          onToggleCustomOpen={onToggleCustomOpen}
          customKeys={customKeys}
          onToggleCustomKey={onToggleCustomKey}
          customNorm={customNorm}
          onToggleCustomNorm={onToggleCustomNorm}
          pidCatalog={pidCatalog}
          activeProfile={activeProfile}
          theme={theme}
        />

        <MechanicWorkbench
          connected={Boolean(status.connected)}
          liveSubTab={liveSubTab}
          rightTab={rightTab}
          onSelectRightTab={onSelectRightTab}
          visiblePids={visiblePids}
          showUnsupported={showUnsupported}
          onToggleShowUnsupported={onToggleShowUnsupported}
          metrics={metrics}
          stats={stats}
          severityMap={severityMap}
          activeProfile={activeProfile}
          redFlags={redFlags}
          anomalies={anomalies}
          rawCmd={rawCmd}
          rawLog={rawLog}
          onRawCmdChange={onRawCmdChange}
          onSendRaw={onSendRaw}
        />
      </div>

      {isMobileLandscape && (
        <div
          role="region"
          aria-label="Landscape quick actions"
          className="fixed bottom-[max(0.5rem,env(safe-area-inset-bottom))] right-[max(0.5rem,env(safe-area-inset-right))] z-40 flex items-center gap-1 rounded-full bg-panel border border-borderc px-2 py-1 shadow-lg"
        >
          <button
            onClick={onExitLandscapeToGarage}
            className="landscape-compact-tab px-2.5 py-1 rounded-full text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            Garage
          </button>
          <button
            onClick={onExitLandscapeToCharts}
            className="landscape-compact-tab px-2.5 py-1 rounded-full text-[11px] font-semibold bg-sky-700 hover:bg-sky-600 text-white border border-sky-500"
          >
            Charts
          </button>
          <button
            onClick={onToggleTheme}
            title={theme === "light" ? "Switch to AMOLED dark theme" : "Switch to light theme"}
            aria-label={theme === "light" ? "Switch to AMOLED dark theme" : "Switch to light theme"}
            className="landscape-compact-tab px-2 py-1 rounded-full text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
          >
            {theme === "light" ? "Dark" : "Light"}
          </button>
        </div>
      )}
    </>
  );
}
