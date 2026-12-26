import { formatDuration } from "../domain/driveMetrics.js";

export function TripsView({
  isMobileLandscape,
  mobileTab,
  sessions,
  sessionsLoading,
  sessionsError,
  pendingDeleteId,
  onRefresh,
  onDismissError,
  onOpenStory,
  onExportSession,
  onSetPendingDelete,
  onDeleteSession,
}) {
  return (
    <div className={`${!isMobileLandscape && mobileTab === "trips" ? "block" : "hidden"} space-y-3 md:space-y-4`}>
      <section
        aria-label="Recorded sessions"
        className="bg-panel border border-borderc rounded-xl p-3.5 md:p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderc pb-2.5">
          <h2 className="text-sm font-semibold text-white">Sessions</h2>
          <button
            onClick={onRefresh}
            disabled={sessionsLoading}
            aria-label="Refresh recorded sessions"
            className="bg-slate-800 hover:bg-slate-700 border border-borderc text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[36px] disabled:opacity-40"
          >
            {sessionsLoading ? "Refreshing..." : "Refresh"}
          </button>
        </div>

        {sessionsError && (
          <div role="alert" className="bg-rose-950/60 border border-rose-700/70 text-rose-200 px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2">
            <span>{sessionsError}</span>
            <button
              onClick={onDismissError}
              aria-label="Dismiss sessions error"
              className="text-xs underline px-1.5 py-0.5 rounded"
            >
              Dismiss
            </button>
          </div>
        )}

        {sessionsLoading && sessions.length === 0 ? (
          <div className="text-xs text-slate-400 py-2">Loading recorded sessions...</div>
        ) : sessions.length === 0 ? (
          <div className="text-xs text-slate-400 py-2">No sessions recorded yet.</div>
        ) : (
          <div className="space-y-2">
            {sessions.map((s) => {
              const startedLabel = s.started_at
                ? new Date(s.started_at * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
                : "--";
              const vehicleLabel = s.vehicle_name || s.vehicle || "Unknown vehicle";
              const isDemo = s.mode === "sim" || s.mode === "demo";
              const modeLabel = isDemo ? "DEMO" : String(s.mode || "--").toUpperCase();
              const statusBadge =
                s.status === "recording"
                  ? { label: "RECORDING", cls: "bg-emerald-950/80 border-emerald-700 text-emerald-300", pulse: true }
                  : s.status === "interrupted"
                    ? { label: "INTERRUPTED", cls: "bg-amber-950/70 border-amber-700 text-amber-300", pulse: false }
                    : s.status === "completed"
                      ? { label: "COMPLETED", cls: "bg-slate-800 border-slate-600 text-slate-300", pulse: false }
                      : { label: String(s.status || "UNKNOWN").toUpperCase(), cls: "bg-slate-800 border-slate-600 text-slate-300", pulse: false };
              const isRecording = s.status === "recording";
              const isConfirmingDelete = pendingDeleteId === s.id;
              const sampleCount = s.sample_count ?? 0;
              const durationLabel = isRecording
                ? (s.started_at
                    ? `Live · ${formatDuration(Math.max(0, Math.floor(Date.now() / 1000 - s.started_at)))}`
                    : "Live")
                : formatDuration(s.duration_s);

              return (
                <div
                  key={s.id}
                  className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 bg-slate-900/60 border border-borderc rounded-lg p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-semibold text-slate-200">{startedLabel}</span>
                      <span className="text-xs text-slate-500" aria-hidden="true">·</span>
                      <span className="text-xs text-slate-300 truncate">{vehicleLabel}</span>
                      <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase border ${
                        isDemo
                          ? "bg-amber-950/70 border-amber-600/70 text-amber-200"
                          : "bg-slate-800 border-slate-700 text-slate-300"
                      }`}>
                        {modeLabel}
                      </span>
                      <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold border ${statusBadge.cls}`}>
                        {statusBadge.pulse && <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />}
                        {statusBadge.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400 font-mono">
                      <span>{durationLabel}</span>
                      <span>{sampleCount} samples</span>
                      {s.trip_km != null && <span>{Number(s.trip_km).toFixed(2)} km</span>}
                      {s.trip_avg_kml != null && <span>{Number(s.trip_avg_kml).toFixed(1)} km/L</span>}
                      {s.trip_cost_inr != null && <span>₹{Number(s.trip_cost_inr).toFixed(2)}</span>}
                      {s.drive_score != null && <span>Score {Math.round(s.drive_score)}/100</span>}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                    <button
                      onClick={() => onOpenStory({
                        vehicleName: s.vehicle_name || s.vehicle || "Unknown vehicle",
                        durationS: s.duration_s,
                        sampleCount: s.sample_count ?? 0,
                        tripKm: s.trip_km ?? null,
                        tripCostInr: s.trip_cost_inr ?? null,
                        tripAvgKml: s.trip_avg_kml ?? null,
                        driveScore: s.drive_score ?? null,
                        avgBatteryV: s.avg_battery_v ?? null,
                        maxCoolantC: s.max_coolant_temp ?? null,
                        maxSpeed: s.max_speed ?? null,
                        maxRpm: s.max_rpm ?? null,
                      })}
                      className="bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[40px]"
                    >
                      Drive summary
                    </button>
                    <button
                      onClick={() => onExportSession(s)}
                      disabled={sampleCount === 0}
                      aria-label={`Export CSV for session ${s.id}`}
                      className="bg-sky-800 hover:bg-sky-700 text-white px-3 py-1.5 rounded-lg text-xs font-medium min-h-[40px] disabled:opacity-40"
                    >
                      Export CSV
                    </button>
                    {isConfirmingDelete ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => onDeleteSession(s.id)}
                          aria-label={`Confirm delete session ${s.id}`}
                          className="bg-rose-700 hover:bg-rose-600 text-white px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[40px]"
                        >
                          Confirm
                        </button>
                        <button
                          onClick={() => onSetPendingDelete(null)}
                          aria-label={`Cancel delete session ${s.id}`}
                          className="bg-slate-800 hover:bg-slate-700 border border-borderc text-slate-200 px-2.5 py-1.5 rounded-lg text-xs font-medium min-h-[40px]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => onSetPendingDelete(s.id)}
                        disabled={isRecording}
                        title={isRecording ? "Stop recording before deleting" : undefined}
                        aria-label={`Delete session ${s.id}`}
                        className="bg-rose-950 hover:bg-rose-900 border border-rose-700 text-rose-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[40px] disabled:bg-slate-900 disabled:border-slate-800 disabled:text-slate-500 disabled:opacity-100 disabled:cursor-not-allowed"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
