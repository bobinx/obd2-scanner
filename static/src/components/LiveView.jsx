import { SEVERITY_STYLES, normalizeSeverity } from "../domain/constants.js";
import { BlockGauge } from "./BlockGauge.jsx";
import { LiveChartsPanel } from "./LiveChartsPanel.jsx";
import { MechanicWorkbench } from "./MechanicWorkbench.jsx";

const { useState, useEffect } = React;

const PERF_STATE_LABEL = {
  idle: "Stop at 0 km/h to arm",
  armed: "Ready to launch",
  running: "Timing...",
  done: "Run complete · Stop at 0 km/h to re-arm",
};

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
  consoleError,
  onRawCmdChange,
  onSendRaw,
  onClearAnomalies,
  onClearRawLog,
  onResetTrip,
  onResetPeaks,
  onResetPerfRun,
}) {
  const [confirmAction, setConfirmAction] = useState(null);
  useEffect(() => {
    setConfirmAction(null);
  }, [status.connected, mobileTab, liveSubTab, isMobileLandscape]);
  const isDemo = status.mode === "sim" || status.mode === "demo";
  const activeAlertCount = redFlags.length;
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
      min: 0, max: 16,
      getColor: (pct) => (pct > 0.8 ? "bg-rose-500" : pct > 0.5 ? "bg-amber-400" : "bg-cyan-400"),
      getValueColor: (pct) => (pct > 0.8 ? "text-rose-400" : pct > 0.5 ? "text-amber-400" : "text-slate-100"),
    },
  ];

  const handleConfirmReset = () => {
    if (confirmAction === "peaks") onResetPeaks();
    if (confirmAction === "trip") onResetTrip();
    setConfirmAction(null);
  };

  return (
    <>
      <div className={`${isMobileLandscape || mobileTab === "live" ? "block" : "hidden"} ${isMobileLandscape ? "space-y-2" : "space-y-3 md:space-y-4"}`}>
        {isMobileLandscape && (
          <div
            role="region"
            aria-label="Landscape status and quick actions"
            className="flex items-center justify-between gap-2 bg-panel border border-borderc rounded-xl px-2.5 py-1"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="relative inline-flex w-2.5 h-2.5 flex-shrink-0">
                {status.connected && (
                  <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-50 animate-ping" />
                )}
                <span className={`relative inline-flex w-2.5 h-2.5 rounded-full ${status.connected ? "bg-emerald-500" : "bg-rose-500"}`} />
              </span>
              {status.connected ? (
                <>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border flex-shrink-0 ${
                      isDemo
                        ? "bg-amber-950/70 border-amber-600/70 text-amber-200"
                        : "bg-emerald-950/70 border-emerald-700/60 text-emerald-300"
                    }`}
                  >
                    {isDemo ? "Demo" : status.mode.toUpperCase()}
                  </span>
                  <span className="px-1.5 py-0.5 rounded text-[10px] font-mono tabular-nums bg-sky-950/70 border border-sky-700/50 text-sky-300 whitespace-nowrap">
                    {metrics.hz != null ? `${Math.round(metrics.hz)}Hz` : "--Hz"}
                  </span>
                </>
              ) : (
                <span className="text-[11px] text-slate-300 truncate">
                  {activeProfile.name} · Disconnected
                </span>
              )}
              {activeAlertCount > 0 && (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                  {activeAlertCount}
                  <span className="sr-only"> alerts</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={onExitLandscapeToGarage}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 min-h-[28px]"
              >
                Garage
              </button>
              <button
                type="button"
                onClick={onExitLandscapeToCharts}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 min-h-[28px]"
              >
                Charts
              </button>
              <button
                type="button"
                onClick={onToggleTheme}
                title="Toggle theme"
                aria-label="Toggle theme"
                className="inline-flex items-center justify-center w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
              >
                {theme === "light" ? (
                  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>
                  </svg>
                ) : (
                  <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3.5 h-3.5">
                    <circle cx="12" cy="12" r="4"/>
                    <path d="M12 2v2"/><path d="M12 20v2"/>
                    <path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>
                    <path d="M2 12h2"/><path d="M20 12h2"/>
                    <path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>
                  </svg>
                )}
              </button>
            </div>
          </div>
        )}

        {!status.connected && !isMobileLandscape && (
          <div className="bg-sky-950/50 border border-sky-700/60 rounded-xl p-2.5 md:p-3 flex items-center justify-between gap-2">
            <div className="text-xs text-sky-100 min-w-0">
              <span className="font-semibold text-white">{activeProfile.name}</span>
              <span className="text-sky-200"> · Connect adapter from Garage</span>
            </div>
          </div>
        )}

        <div role="tablist" aria-label="Live views" className={`${isMobileLandscape ? "hidden" : "lg:hidden"} grid grid-cols-3 gap-1 bg-panel border border-borderc rounded-xl p-1`}>
          {[
            { id: "overview", label: "Overview", badge: 0 },
            { id: "charts", label: "Charts", badge: 0 },
            { id: "mechanic", label: "Mechanic", badge: activeAlertCount },
          ].map((st) => (
            <button
              key={st.id}
              role="tab"
              aria-selected={liveSubTab === st.id}
              onClick={() => onSelectLiveSubTab(st.id)}
              className={`min-h-[40px] px-2 py-1.5 text-xs rounded-lg font-semibold transition inline-flex items-center justify-center gap-1.5 ${
                liveSubTab === st.id ? "bg-sky-800 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <span>{st.label}</span>
              {st.badge > 0 && (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                  {st.badge}
                  <span className="sr-only"> alerts</span>
                </span>
              )}
            </button>
          ))}
        </div>

        <div className={`${isMobileLandscape || liveSubTab === "overview" ? "block" : "hidden"} lg:block ${isMobileLandscape ? "space-y-2" : "space-y-3 md:space-y-4"}`}>
          <div className={`grid ${isMobileLandscape ? "grid-cols-3 gap-2" : "grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 md:gap-3"}`}>
            {kpiCards.map((k) => {
              const val = metrics[k.key];
              const st = stats[k.key];
              const pct = val != null ? Math.max(0, Math.min(1, (val - k.min) / (k.max - k.min))) : 0;
              const valColor = val != null ? k.getValueColor(pct, val) : "text-slate-100";
              return (
                <div key={k.key} className={`bg-panel border border-borderc rounded-xl ${isMobileLandscape ? "p-2" : "p-3"}`}>
                  <div className={`${isMobileLandscape ? "text-[10px] leading-tight" : "text-[11px]"} text-slate-400`}>{k.label}</div>
                  <div className={`${isMobileLandscape ? "text-lg leading-tight" : "text-xl md:text-2xl"} font-bold font-mono tabular-nums mt-0.5 ${valColor}`}>
                    {val != null ? k.fmt(val) : "--"}
                    <span className="text-[11px] font-normal text-slate-400 ml-0.5">{k.unit}</span>
                  </div>
                  <BlockGauge value={val} min={k.min} max={k.max} segments={10} getColor={k.getColor} />
                  <div className={`text-[10px] font-mono tabular-nums text-slate-400 ${isMobileLandscape ? "mt-0.5 leading-tight" : "mt-1"}`}>
                    {st ? `${k.fmt(st.min)} / ${k.fmt(st.max)}` : "-- / --"}
                  </div>
                </div>
              );
            })}
          </div>

          {isMobileLandscape ? (
            <div className="bg-panel border border-borderc rounded-xl px-3 py-1.5 flex items-center justify-between gap-3 text-xs font-mono tabular-nums overflow-hidden">
              <div className="flex items-baseline gap-1 whitespace-nowrap">
                <span className="font-bold text-emerald-400">
                  {metrics.inst_kml != null ? metrics.inst_kml.toFixed(1) : "--"}
                </span>
                <span className="text-[10px] text-slate-400">km/L</span>
              </div>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <div className="flex items-baseline gap-1 whitespace-nowrap">
                <span className="font-bold text-sky-400">
                  {metrics.trip_km != null ? metrics.trip_km.toFixed(2) : "0.00"}
                </span>
                <span className="text-[10px] text-slate-400">km</span>
              </div>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <div className="flex items-baseline gap-1 whitespace-nowrap">
                <span className="text-[10px] text-slate-400">₹</span>
                <span className="font-bold text-slate-100">
                  {metrics.trip_cost_inr != null ? metrics.trip_cost_inr.toFixed(2) : "0.00"}
                </span>
              </div>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <div className="flex items-baseline gap-1 whitespace-nowrap">
                <span className="text-[10px] text-slate-400">Fuel</span>
                <span className={`font-bold ${
                  metrics.fuel_level_pct == null
                    ? "text-slate-400"
                    : metrics.fuel_level_pct < 15
                      ? "text-rose-400"
                      : metrics.fuel_level_pct < 25
                        ? "text-amber-400"
                        : "text-emerald-400"
                }`}>
                  {metrics.fuel_level_pct != null ? `${Math.round(metrics.fuel_level_pct)}%` : "--"}
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="bg-panel border border-borderc rounded-xl p-3.5 space-y-3">
                <div className={`grid gap-3 items-center ${metrics.fuel_level_pct != null ? "grid-cols-2 md:grid-cols-4" : "grid-cols-2 md:grid-cols-3"}`}>
                  <div>
                    <div className="text-[11px] text-slate-400">Fuel economy</div>
                    <div className="text-lg md:text-xl font-bold font-mono tabular-nums text-emerald-400">
                      {metrics.inst_kml != null ? metrics.inst_kml.toFixed(1) : "--"}
                      <span className="text-xs font-normal text-slate-400 ml-0.5">km/L</span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">
                      avg {metrics.trip_avg_kml != null ? metrics.trip_avg_kml.toFixed(1) : "--"} km/L
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Distance</div>
                    <div className="text-lg md:text-xl font-bold font-mono tabular-nums text-sky-400">
                      {metrics.trip_km != null ? metrics.trip_km.toFixed(2) : "0.00"}
                      <span className="text-xs font-normal text-slate-400 ml-0.5">km</span>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">
                      used {metrics.trip_fuel_l != null ? metrics.trip_fuel_l.toFixed(3) : "0.000"} L
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-400">Fuel cost</div>
                    <div className="text-lg md:text-xl font-bold font-mono tabular-nums text-slate-100">
                      <span className="text-sm font-normal text-slate-400 mr-0.5">₹</span>
                      {metrics.trip_cost_inr != null ? metrics.trip_cost_inr.toFixed(2) : "0.00"}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-400">at ₹{confirmedPetrolPrice}/L</div>
                  </div>
                  {metrics.fuel_level_pct != null && (
                    <div className="min-w-[110px]">
                      <div className="text-[11px] text-slate-400">Fuel level</div>
                      <div className={`text-lg md:text-xl font-bold font-mono tabular-nums ${
                        metrics.fuel_level_pct < 15
                          ? "text-rose-400"
                          : metrics.fuel_level_pct < 25
                            ? "text-amber-400"
                            : "text-emerald-400"
                      }`}>
                        {Math.round(metrics.fuel_level_pct)}
                        <span className="text-xs font-normal text-slate-400 ml-0.5">%</span>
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

                <div className="pt-3 border-t border-borderc flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-slate-400">Driving score</div>
                    <div className="flex items-baseline gap-1.5 mt-0.5 tabular-nums">
                      <span className="text-xl font-bold font-mono text-white">{driveScore.score}</span>
                      <span className="text-xs text-slate-400">/100</span>
                      <span className={`px-2 py-0.5 rounded text-[11px] font-semibold border ml-1 ${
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
                    <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                      Smoothness {driveScore.smoothness} · Eco {driveScore.eco}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono tabular-nums text-slate-400">
                    <div className="bg-slatebg border border-borderc rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] font-sans text-slate-400">Harsh accel</div>
                      <div className="text-sm font-bold text-slate-200">{driveScore.harshAccel}</div>
                    </div>
                    <div className="bg-slatebg border border-borderc rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] font-sans text-slate-400">Hard brake</div>
                      <div className="text-sm font-bold text-slate-200">{driveScore.hardBrake}</div>
                    </div>
                    <div className="bg-slatebg border border-borderc rounded-lg px-2.5 py-1.5">
                      <div className="text-[10px] font-sans text-slate-400">High RPM</div>
                      <div className="text-sm font-bold text-slate-200">{driveScore.highRpm}</div>
                    </div>
                  </div>
                </div>

                <div className="pt-2 border-t border-borderc flex flex-wrap items-center justify-end gap-2">
                  {confirmAction ? (
                    <>
                      <span className="text-xs text-amber-200 mr-auto sm:mr-1">
                        {confirmAction === "peaks" ? "Reset min/max stats?" : "Reset trip counters?"}
                      </span>
                      <button
                        type="button"
                        onClick={handleConfirmReset}
                        className="bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg px-3.5 py-2 text-xs min-h-[38px]"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction(null)}
                        className="bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-xs text-slate-200 min-h-[38px]"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setConfirmAction("peaks")}
                        className="flex-1 sm:flex-none bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-xs text-slate-200 min-h-[38px]"
                      >
                        Reset min/max
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmAction("trip")}
                        className="flex-1 sm:flex-none bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-4 py-2 text-xs text-slate-200 min-h-[38px]"
                      >
                        Reset trip
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="bg-panel border border-borderc rounded-xl p-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6 min-w-0">
                  <div>
                    <div className="text-xs font-medium text-slate-300">Acceleration timer</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {PERF_STATE_LABEL[perfTimer.state] || "Stop at 0 km/h to arm"}
                    </div>
                  </div>
                  <div className="flex gap-6 font-mono tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-400">0–60 km/h</div>
                      <div className="text-xl font-bold text-sky-400">
                        {(perfTimer.t60 ?? (perfTimer.state === "running" ? null : perfTimer.lastT60)) != null ? (
                          <>
                            {(perfTimer.t60 ?? perfTimer.lastT60).toFixed(2)}
                            <span className="text-xs font-normal text-slate-400 ml-0.5">s</span>
                          </>
                        ) : "--"}
                      </div>
                      {perfTimer.best60 != null && <div className="text-[10px] text-slate-400">Best {perfTimer.best60.toFixed(2)}s</div>}
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-400">0–100 km/h</div>
                      <div className="text-xl font-bold text-emerald-400">
                        {(perfTimer.t100 ?? (perfTimer.state === "running" ? null : perfTimer.lastT100)) != null ? (
                          <>
                            {(perfTimer.t100 ?? perfTimer.lastT100).toFixed(2)}
                            <span className="text-xs font-normal text-slate-400 ml-0.5">s</span>
                          </>
                        ) : "--"}
                      </div>
                      {perfTimer.best100 != null && <div className="text-[10px] text-slate-400">Best {perfTimer.best100.toFixed(2)}s</div>}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onResetPerfRun}
                  className="w-full sm:w-auto bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-4 py-2 text-xs text-slate-200 min-h-[38px] shrink-0"
                >
                  Reset run
                </button>
              </div>

              {redFlags.length > 0 && (
                <div className={`bg-panel border rounded-xl p-3.5 space-y-2 ${redFlags.some((f) => normalizeSeverity(f.severity) === "error") ? "border-rose-700/70" : "border-amber-700/60"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-semibold ${redFlags.some((f) => normalizeSeverity(f.severity) === "error") ? "text-rose-300" : "text-amber-300"}`}>
                      Out-of-normal readings detected ({redFlags.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => { onSelectLiveSubTab("mechanic"); onSelectRightTab("anomalies"); }}
                      className="px-2.5 py-1 rounded-md border border-slate-600 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium min-h-[32px] shrink-0"
                    >
                      View Alerts
                    </button>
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
            </>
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
          consoleError={consoleError}
          onRawCmdChange={onRawCmdChange}
          onSendRaw={onSendRaw}
          onClearAnomalies={onClearAnomalies}
          onClearRawLog={onClearRawLog}
        />
      </div>
    </>
  );
}
