export function HeaderBar({
  isMobileLandscape,
  status,
  activeProfile,
  metrics,
  theme,
  activeTab,
  onSelectTab,
  alertCount = 0,
  onToggleTheme,
  onShareSnapshot,
}) {
  const isDemo = status.mode === "sim" || status.mode === "demo";
  const shareDisabled = !status.connected && Object.keys(metrics || {}).length === 0;

  return (
    <header className={`${isMobileLandscape ? "hidden" : "sticky"} top-0 z-30 bg-slatebg px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] lg:px-0 py-2 lg:py-2.5 pt-[calc(0.5rem+env(safe-area-inset-top))] lg:pt-2.5 flex items-center justify-between gap-1.5 lg:gap-3 border-b border-borderc`}>
      <div className="flex items-center gap-1.5 lg:gap-2 min-w-0 flex-1">
        <span
          role="status"
          title={status.connected ? `Connected (${status.mode.toUpperCase()})` : "Disconnected"}
          className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-panel border border-borderc flex-shrink-0"
        >
          <span className="sr-only">{status.connected ? "Connected" : "Disconnected"}</span>
          <span className="relative inline-flex w-2.5 h-2.5">
            {status.connected && (
              <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-50 animate-ping" />
            )}
            <span className={`relative inline-flex w-2.5 h-2.5 rounded-full ${status.connected ? "bg-emerald-500" : "bg-rose-500"}`} />
          </span>
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <h1 className="text-sm lg:text-lg font-bold tracking-tight text-white truncate">
              {status.connected ? activeProfile.name : "OBD2 Monitor"}
            </h1>
            {status.connected && (
              <span
                className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border flex-shrink-0 ${
                  isDemo
                    ? "bg-amber-950/70 border-amber-600/70 text-amber-200"
                    : "bg-emerald-950/70 border-emerald-700/60 text-emerald-300"
                }`}
              >
                {isDemo ? "Demo" : status.mode.toUpperCase()}
              </span>
            )}
          </div>
          <p className="hidden lg:block text-[11px] text-slate-400 truncate">
            {status.connected
              ? `${status.elm_version} · ${status.protocol} · ${status.supported_pid_count} PIDs`
              : "Disconnected. Select an adapter to connect."}
          </p>
        </div>
      </div>

      <nav
        aria-label="Primary sections"
        role="tablist"
        className="hidden lg:flex items-center gap-1 bg-panel border border-borderc rounded-xl p-1 flex-shrink-0"
      >
        {[
          { id: "live", label: "Live", badge: alertCount },
          { id: "passport", label: "Passport", badge: 0 },
          { id: "trips", label: "Trips", badge: 0 },
          { id: "garage", label: "Garage", badge: 0 },
        ].map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              aria-selected={active}
              onClick={() => onSelectTab?.(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition whitespace-nowrap ${
                active
                  ? "bg-sky-700 text-white"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge > 0 && (
                <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                  {tab.badge}
                  <span className="sr-only"> alerts</span>
                </span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="flex items-center gap-1 flex-shrink-0">
        {status.connected && (
          <span className="px-1.5 lg:px-2 py-0.5 lg:py-1 rounded-full text-[10px] lg:text-[11px] font-mono tabular-nums bg-sky-950/70 border border-sky-700/50 text-sky-300 whitespace-nowrap">
            <span className="lg:hidden">{metrics.hz != null ? `${Math.round(metrics.hz)}Hz` : "--Hz"}</span>
            <span className="hidden lg:inline">{metrics.hz != null ? `${metrics.hz.toFixed(1)} Hz` : "-- Hz"}</span>
          </span>
        )}
        <button
          onClick={onToggleTheme}
          title={theme === "light" ? "Switch to AMOLED dark theme" : "Switch to light theme"}
          aria-label={theme === "light" ? "Switch to AMOLED dark theme" : "Switch to light theme"}
          className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg border border-slate-700/80 bg-slate-900/60 hover:bg-slate-800 text-slate-300 hover:text-white"
        >
          {theme === "light" ? (
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
              <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>
            </svg>
          ) : (
            <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
              <circle cx="12" cy="12" r="4"/>
              <path d="M12 2v2"/><path d="M12 20v2"/>
              <path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>
              <path d="M2 12h2"/><path d="M20 12h2"/>
              <path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>
            </svg>
          )}
        </button>
        <button
          onClick={onShareSnapshot}
          disabled={shareDisabled}
          title="Share raw telemetry snapshot"
          aria-label="Share raw telemetry snapshot"
          className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg border border-slate-700/80 bg-slate-900/60 hover:bg-slate-800 text-slate-300 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-4 h-4">
            <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/>
            <polyline points="16 6 12 2 8 6"/>
            <line x1="12" y1="2" x2="12" y2="15"/>
          </svg>
        </button>
      </div>
    </header>
  );
}
