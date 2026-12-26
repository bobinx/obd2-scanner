export function HeaderBar({
  isMobileLandscape,
  status,
  activeProfile,
  metrics,
  theme,
  onToggleTheme,
  onShareSnapshot,
}) {
  return (
    <header className={`${isMobileLandscape ? "hidden" : "sticky"} top-0 z-30 bg-slatebg px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] lg:px-0 py-2 lg:py-3 pt-[calc(0.5rem+env(safe-area-inset-top))] lg:pt-3 flex items-center justify-between gap-1.5 lg:gap-2 border-b border-borderc`}>
      <div className="flex items-center gap-1.5 lg:gap-2 min-w-0 flex-1">
        <span
          role="status"
          title={status.connected ? `Connected (${status.mode.toUpperCase()})` : "Disconnected"}
          className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-panel border border-borderc flex-shrink-0"
        >
          <span className="sr-only">{status.connected ? "Connected" : "Disconnected"}</span>
          <span className={`w-2.5 h-2.5 rounded-full ${status.connected ? "bg-emerald-400 animate-pulse" : "bg-rose-500"}`} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <h1 className="text-sm lg:text-xl font-bold tracking-tight text-white truncate">
              {status.connected ? activeProfile.name : "OBD2 Monitor"}
            </h1>
            {status.connected && (
              <span className="lg:hidden px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 flex-shrink-0">
                {status.mode === "sim" || status.mode === "demo" ? "Demo" : status.mode.toUpperCase()}
              </span>
            )}
          </div>
          <p className="hidden lg:block text-xs text-slate-400 mt-0.5 truncate">
            {status.connected
              ? `${status.elm_version} · ${status.protocol} · ${status.supported_pid_count} PIDs`
              : "Disconnected. Select an adapter to connect."}
          </p>
        </div>
      </div>
      <div className="flex items-center gap-1 flex-shrink-0">
        {status.connected && (
          <span className="px-2 py-1 rounded-full text-[11px] font-mono bg-sky-950/70 border border-sky-700/50 text-sky-300">
            {metrics.hz != null ? metrics.hz.toFixed(1) : "--"} Hz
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
          title="Share raw telemetry snapshot"
          aria-label="Share raw telemetry snapshot"
          className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg border border-slate-700/80 bg-slate-900/60 hover:bg-slate-800 text-slate-300 hover:text-white"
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
