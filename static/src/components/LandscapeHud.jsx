import { CHART_GROUPS } from "../domain/constants.js";
import { LineChartCanvas, filterActiveSeries } from "../charts/LineChartCanvas.jsx";
import { BlockGauge } from "./BlockGauge.jsx";

const { useState, useEffect, useRef, useMemo } = React;

const HUD_PAGES = [
  { id: "gauges", label: "Gauges" },
  { id: "charts", label: "Charts" },
  { id: "pids", label: "PIDs" },
];
const PIDS_PER_PAGE = 6;
const SWIPE_THRESHOLD_PX = 40;

function formatPidVal(v) {
  if (v == null) return "--";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(Math.abs(v) >= 100 ? 0 : Math.abs(v) >= 10 ? 1 : 2);
  return String(v);
}

export function LandscapeHud({
  hudPage,
  onSelectHudPage,
  chartIdx: controlledChartIdx,
  onSelectChartIdx,
  pidPage: controlledPidPage,
  onSelectPidPage,
  recording = true,
  onExitToGarage,
  onToggleTheme,
  theme,
  status,
  activeProfile,
  kpiCards,
  metrics,
  stats,
  history,
  chartPaused,
  visiblePids,
  severityMap,
  activeAlertCount,
}) {
  const [localChartIdx, setLocalChartIdx] = useState(0);
  const [localPidPage, setLocalPidPage] = useState(0);
  const chartIdx = controlledChartIdx ?? localChartIdx;
  const setChartIdx = onSelectChartIdx ?? setLocalChartIdx;
  const pidPage = controlledPidPage ?? localPidPage;
  const setPidPage = onSelectPidPage ?? setLocalPidPage;
  const touchStartRef = useRef(null);

  const isDemo = status.mode === "sim" || status.mode === "demo";

  const activeCharts = useMemo(
    () =>
      Object.entries(CHART_GROUPS).filter(
        ([, g]) => filterActiveSeries(g.series, history, activeProfile.has_turbo).length > 0
      ),
    [history, activeProfile.has_turbo]
  );

  // When Recording is OFF, polling is scoped to the active chart group, so keep
  // all chart groups reachable instead of hiding unpolled ones.
  const chartList = useMemo(
    () => (!recording || activeCharts.length === 0 ? Object.entries(CHART_GROUPS) : activeCharts),
    [recording, activeCharts]
  );

  const totalPidPages = Math.max(1, Math.ceil(visiblePids.length / PIDS_PER_PAGE));

  useEffect(() => {
    if (chartIdx >= chartList.length) setChartIdx(0);
  }, [chartIdx, chartList.length]);

  useEffect(() => {
    if (pidPage >= totalPidPages) setPidPage(0);
  }, [pidPage, totalPidPages]);

  const stepPage = (delta) => {
    const cur = HUD_PAGES.findIndex((p) => p.id === hudPage);
    const next = (cur + delta + HUD_PAGES.length) % HUD_PAGES.length;
    onSelectHudPage(HUD_PAGES[next].id);
  };

  const stepSubView = (delta) => {
    if (hudPage === "charts") {
      setChartIdx((i) => (i + delta + chartList.length) % chartList.length);
    } else if (hudPage === "pids") {
      setPidPage((p) => (p + delta + totalPidPages) % totalPidPages);
    }
  };

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === "ArrowRight") stepPage(1);
      else if (e.key === "ArrowLeft") stepPage(-1);
      else if (e.key === "ArrowDown" && hudPage !== "gauges") stepSubView(1);
      else if (e.key === "ArrowUp" && hudPage !== "gauges") stepSubView(-1);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [hudPage, chartList.length, totalPidPages]);

  const handleTouchStart = (e) => {
    const t = e.touches?.[0];
    if (!t) return;
    touchStartRef.current = { x: t.clientX, y: t.clientY };
  };

  const handleTouchEnd = (e) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const t = e.changedTouches?.[0];
    if (!start || !t) return;
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (ax < SWIPE_THRESHOLD_PX && ay < SWIPE_THRESHOLD_PX) return;
    if (ax >= ay) {
      stepPage(dx < 0 ? 1 : -1);
    } else if (hudPage !== "gauges") {
      stepSubView(dy < 0 ? 1 : -1);
    }
  };

  const [activeChartKey, activeChartGroup] = chartList[Math.min(chartIdx, chartList.length - 1)];
  const pagedPids = visiblePids.slice(pidPage * PIDS_PER_PAGE, (pidPage + 1) * PIDS_PER_PAGE);

  return (
    <div
      className="flex flex-col gap-2 min-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1rem)]"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
    >
      {/* Top status + page switcher strip */}
      <div
        role="region"
        aria-label="HUD status and page switcher"
        className="flex items-center justify-between gap-2 bg-panel border border-borderc rounded-xl px-2.5 py-1 shrink-0"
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
            <span className="text-[11px] text-slate-300 truncate">{activeProfile.name}</span>
          )}
          {activeAlertCount > 0 && (
            <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
              {activeAlertCount}
              <span className="sr-only"> alerts</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1" role="tablist" aria-label="HUD views">
          {HUD_PAGES.map((p) => (
            <button
              key={p.id}
              type="button"
              role="tab"
              aria-selected={hudPage === p.id}
              onClick={() => onSelectHudPage(p.id)}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold min-h-[28px] transition ${
                hudPage === p.id
                  ? "bg-sky-700 text-white"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            type="button"
            onClick={onExitToGarage}
            className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 min-h-[28px]"
          >
            Garage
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

      {/* Swipeable stage */}
      <div className="flex-1 flex flex-col gap-2 min-h-0 touch-none select-none">
        {hudPage === "gauges" && (
          <>
            <div className="grid grid-cols-3 gap-2 flex-1">
              {kpiCards.map((k) => {
                const val = metrics[k.key];
                const st = stats[k.key];
                const pct = val != null ? Math.max(0, Math.min(1, (val - k.min) / (k.max - k.min))) : 0;
                const valColor = val != null ? k.getValueColor(pct, val) : "text-slate-100";
                return (
                  <div key={k.key} className="bg-panel border border-borderc rounded-xl p-2 flex flex-col justify-between">
                    <div className="text-[10px] leading-tight text-slate-400">{k.label}</div>
                    <div className={`text-lg leading-tight font-bold font-mono tabular-nums mt-0.5 ${valColor}`}>
                      {val != null ? k.fmt(val) : "--"}
                      <span className="text-[11px] font-normal text-slate-400 ml-0.5">{k.unit}</span>
                    </div>
                    <BlockGauge value={val} min={k.min} max={k.max} segments={10} getColor={k.getColor} />
                    <div className="text-[10px] font-mono tabular-nums text-slate-400 mt-0.5 leading-tight">
                      {st ? `${k.fmt(st.min)} / ${k.fmt(st.max)}` : "-- / --"}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="bg-panel border border-borderc rounded-xl px-3 py-1.5 flex items-center justify-between gap-3 text-xs font-mono tabular-nums shrink-0 overflow-hidden">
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
                <span className="font-bold text-slate-100">
                  ₹ {metrics.trip_cost_inr != null ? metrics.trip_cost_inr.toFixed(2) : "0.00"}
                </span>
              </div>
              {metrics.fuel_level_pct != null && (
                <>
                  <span className="text-slate-600" aria-hidden="true">·</span>
                  <div className="flex items-baseline gap-1 whitespace-nowrap">
                    <span className="text-[10px] text-slate-400">Fuel</span>
                    <span className={`font-bold ${
                      metrics.fuel_level_pct < 15
                        ? "text-rose-400"
                        : metrics.fuel_level_pct < 25
                          ? "text-amber-400"
                          : "text-emerald-400"
                    }`}>
                      {Math.round(metrics.fuel_level_pct)}%
                    </span>
                  </div>
                </>
              )}
            </div>
          </>
        )}

        {hudPage === "charts" && (
          <div className="bg-panel border border-borderc rounded-xl p-2.5 flex-1 flex flex-col justify-between gap-1.5 min-h-0">
            <div className="flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-xs font-semibold text-slate-200 truncate">{activeChartGroup.label}</span>
                <span className="text-[10px] font-mono tabular-nums text-slate-400 px-1.5 py-0.5 rounded bg-slatebg border border-borderc shrink-0">
                  {chartIdx + 1}/{chartList.length}
                </span>
                {chartPaused && (
                  <span className="text-[10px] font-semibold text-amber-300 px-1.5 py-0.5 rounded bg-amber-950/70 border border-amber-700/60 shrink-0">
                    PAUSED
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  aria-label="Previous chart"
                  onClick={() => stepSubView(-1)}
                  className="w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="Next chart"
                  onClick={() => stepSubView(1)}
                  className="w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs"
                >
                  ↓
                </button>
              </div>
            </div>
            <LineChartCanvas
              mode="group"
              history={history}
              chartGroup={activeChartKey}
              paused={chartPaused}
              label={activeChartGroup.label}
              hasTurbo={activeProfile.has_turbo}
              theme={theme}
              heightClass="flex-1 min-h-[180px] h-[calc(100dvh-150px)] w-full"
            />
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 shrink-0">
              <span className="truncate">{activeChartGroup.subtitle || "Swipe ↑↓ to switch charts · ←→ for Gauges / PIDs"}</span>
              <span className="whitespace-nowrap shrink-0">↕ chart · ↔ view</span>
            </div>
          </div>
        )}

        {hudPage === "pids" && (
          <div className="flex-1 flex flex-col gap-2 min-h-0">
            <div className="grid grid-cols-3 gap-2 flex-1">
              {pagedPids.map((p) => {
                const v = metrics[p.key];
                const st = stats[p.key];
                const sev = severityMap?.[p.key];
                const valCls = sev === "error" ? "text-rose-400" : sev === "warn" ? "text-amber-400" : "text-slate-100";
                const borderCls = sev === "error" ? "border-rose-700/70" : sev === "warn" ? "border-amber-700/60" : "border-borderc";
                return (
                  <div key={p.key} className={`bg-panel border ${borderCls} rounded-xl p-2 flex flex-col justify-between min-w-0`}>
                    <div className="flex items-center justify-between gap-1 min-w-0">
                      <span className="text-[10px] text-slate-400 truncate">{p.label}</span>
                      <span className="text-[9px] font-mono text-slate-500 shrink-0">{p.pid}</span>
                    </div>
                    <div className={`text-lg leading-tight font-bold font-mono tabular-nums truncate ${valCls}`}>
                      {formatPidVal(v)}
                      {p.unit && v != null && <span className="text-[11px] font-normal text-slate-400 ml-0.5">{p.unit}</span>}
                    </div>
                    <div className="text-[10px] font-mono tabular-nums text-slate-400 leading-tight truncate">
                      {typeof v === "string" ? "" : (st ? `${formatPidVal(st.min)} / ${formatPidVal(st.max)}` : "-- / --")}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="bg-panel border border-borderc rounded-xl px-3 py-1 flex items-center justify-between gap-2 text-[11px] shrink-0">
              <span className="text-slate-400 font-mono tabular-nums">
                Page {pidPage + 1}/{totalPidPages} · {visiblePids.length} PIDs
              </span>
              <span className="text-[10px] text-slate-400 hidden sm:inline">Swipe ↕ for more PIDs · ↔ for Gauges / Charts</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  aria-label="Previous PID page"
                  onClick={() => stepSubView(-1)}
                  className="w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="Next PID page"
                  onClick={() => stepSubView(1)}
                  className="w-7 h-7 rounded-md bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs"
                >
                  ↓
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
