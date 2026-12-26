import { SEVERITY_STYLES, normalizeSeverity, formatPidValue, getPidGuide } from "../domain/constants.js";

const { useState } = React;

export function MechanicWorkbench({
  connected,
  liveSubTab,
  rightTab,
  onSelectRightTab,
  visiblePids,
  showUnsupported,
  onToggleShowUnsupported,
  metrics,
  stats,
  severityMap,
  activeProfile,
  redFlags,
  anomalies,
  rawCmd,
  rawLog,
  consoleError,
  onRawCmdChange,
  onSendRaw,
  onClearAnomalies,
  onClearRawLog,
}) {
  const [pidQuery, setPidQuery] = useState("");
  const normalizedQuery = pidQuery.trim().toLowerCase();
  const filteredPids = normalizedQuery
    ? visiblePids.filter((p) =>
        String(p.label || "").toLowerCase().includes(normalizedQuery) ||
        String(p.pid || "").toLowerCase().includes(normalizedQuery) ||
        String(p.key || "").toLowerCase().includes(normalizedQuery)
      )
    : visiblePids;

  return (
    <div className={`${liveSubTab === "mechanic" ? "flex" : "hidden"} lg:flex lg:col-span-5 lg:sticky lg:top-20 bg-panel border border-borderc rounded-xl p-3.5 md:p-4 flex-col`}>
      <div role="tablist" aria-label="Debug views" className="flex gap-4 border-b border-borderc mb-3">
        {[
          { id: "pids", label: "PIDs" },
          { id: "anomalies", label: `Alerts (${redFlags.length + anomalies.length})` },
          { id: "console", label: "Console" },
        ].map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={rightTab === t.id}
            onClick={() => onSelectRightTab(t.id)}
            className={`px-1 py-2 -mb-px text-xs font-semibold border-b-2 transition min-h-[40px] ${
              rightTab === t.id
                ? "border-sky-400 text-sky-300"
                : "border-transparent text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {rightTab === "pids" && (
        <div className="flex-1 lg:overflow-auto lg:max-h-[calc(100vh-12rem)]">
          <div className="flex gap-2 items-center mb-2">
            <input
              type="search"
              aria-label="Filter PIDs"
              value={pidQuery}
              onChange={(e) => setPidQuery(e.target.value)}
              placeholder="Filter PIDs (label, code, key)..."
              className="flex-1 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 text-base sm:text-xs text-slate-100 min-h-[38px]"
            />
            {pidQuery && (
              <button
                type="button"
                onClick={() => setPidQuery("")}
                className="px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slatebg hover:bg-slate-800 text-xs text-slate-300 min-h-[38px]"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex justify-between items-center mb-2 text-xs text-slate-400">
            <span>
              {normalizedQuery
                ? `Showing ${filteredPids.length} of ${visiblePids.length} PIDs`
                : `Showing ${visiblePids.length} PIDs`}
            </span>
            <label className="inline-flex items-center gap-2 py-1 min-h-[40px] cursor-pointer">
              <input
                type="checkbox"
                checked={showUnsupported}
                onChange={(e) => onToggleShowUnsupported(e.target.checked)}
                className="w-4 h-4 accent-sky-500"
              />
              Show unsupported
            </label>
          </div>

          {filteredPids.length === 0 ? (
            <div className="text-xs text-slate-400 py-3">
              No PIDs match &ldquo;{pidQuery.trim()}&rdquo;.
            </div>
          ) : (
            <>
              {/* Mobile 2-line cards */}
              <div className="lg:hidden space-y-2">
                {filteredPids.map((p) => {
                  const v = metrics[p.key];
                  const st = stats[p.key];
                  const isStr = typeof v === "string";
                  const sev = v != null ? severityMap.get(p.key) : null;
                  const valColor = sev === "error" ? "text-rose-400" : sev === "warn" ? "text-amber-400" : "text-sky-300";
                  const guide = getPidGuide(p.key, activeProfile);
                  const minMaxText = isStr
                    ? ""
                    : st
                      ? `min/max: ${formatPidValue(p.key, st.min)} / ${formatPidValue(p.key, st.max)}`
                      : "--";
                  return (
                    <div key={`${p.pid}-${p.key}`} className="bg-slatebg border border-borderc rounded-lg p-2.5">
                      <div className="flex justify-between items-baseline gap-2">
                        <div className="text-xs font-semibold text-slate-100">
                          {p.label} <span className="font-mono text-[10px] text-slate-400">{p.pid}</span>
                        </div>
                        <div className={`font-mono tabular-nums text-sm font-bold whitespace-nowrap ${valColor}`}>
                          {v != null ? `${formatPidValue(p.key, v)} ${p.unit}` : "--"}
                        </div>
                      </div>
                      <div className="flex justify-between items-baseline gap-2 mt-1">
                        <div className="text-[11px] text-slate-400 leading-tight">
                          {guide}
                        </div>
                        {minMaxText && (
                          <div className="font-mono tabular-nums text-[10px] text-slate-400 whitespace-nowrap">
                            {minMaxText}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop 4-col table */}
              <table className="hidden lg:table w-full text-xs font-mono">
                <thead className="text-slate-400 border-b border-borderc">
                  <tr>
                    <th className="text-left py-1.5 pr-3 whitespace-nowrap">PID</th>
                    <th className="text-left py-1.5 pr-2">Metric</th>
                    <th className="text-right py-1.5 pl-3 whitespace-nowrap">Val</th>
                    <th className="text-right py-1.5 pl-3 whitespace-nowrap">Min / Max</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {filteredPids.map((p) => {
                    const v = metrics[p.key];
                    const st = stats[p.key];
                    const isStr = typeof v === "string";
                    const sev = v != null ? severityMap.get(p.key) : null;
                    const valColor = sev === "error" ? "text-rose-400" : sev === "warn" ? "text-amber-400" : "text-sky-300";
                    const guide = getPidGuide(p.key, activeProfile);
                    const minMaxText = isStr
                      ? ""
                      : st
                        ? `${formatPidValue(p.key, st.min)} / ${formatPidValue(p.key, st.max)}`
                        : "--";
                    return (
                      <tr key={`${p.pid}-${p.key}`} className="hover:bg-slate-800/40 align-top">
                        <td className="py-2 pr-3 text-slate-400 whitespace-nowrap">{p.pid}</td>
                        <td className="py-2 font-sans text-slate-200 pr-2">
                          <div>{p.label}</div>
                          {guide && (
                            <div className="text-[11px] text-slate-400 leading-tight">{guide}</div>
                          )}
                        </td>
                        <td className={`py-2 pl-3 text-right font-semibold tabular-nums whitespace-nowrap ${valColor}`}>
                          {v != null ? `${formatPidValue(p.key, v)} ${p.unit}` : "--"}
                        </td>
                        <td className="py-2 pl-3 text-right text-slate-400 tabular-nums whitespace-nowrap">
                          {minMaxText}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </div>
      )}

      {rightTab === "anomalies" && (
        <div className="flex-1 lg:overflow-auto lg:max-h-[calc(100vh-12rem)] space-y-2 text-xs">
          {redFlags.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-amber-300 font-semibold">Active red flags</div>
              {redFlags.map((f, idx) => (
                <div key={idx} className={`px-2.5 py-1.5 rounded-lg border ${SEVERITY_STYLES[normalizeSeverity(f.severity)] || SEVERITY_STYLES.warn}`}>
                  <div className="font-semibold">{f.title}</div>
                  <div className="text-[11px] opacity-90">{f.description}</div>
                </div>
              ))}
            </div>
          )}
          {anomalies.length > 0 && (
            <div className="flex items-center justify-between gap-2 pt-1">
              <span className="text-slate-400 font-medium">Alert log ({anomalies.length})</span>
              <button
                type="button"
                onClick={onClearAnomalies}
                className="px-2.5 py-1 rounded-md border border-slate-700 bg-slatebg hover:bg-slate-800 text-slate-300 text-xs min-h-[36px]"
              >
                Clear
              </button>
            </div>
          )}
          {anomalies.length === 0 && redFlags.length === 0 ? (
            <div className="text-slate-400">No red flags or alerts.</div>
          ) : (
            <div className="space-y-1 font-mono">
              {anomalies.map((a, idx) => {
                const lvl = normalizeSeverity(a.level);
                return (
                  <div key={a.id || idx} className="px-2.5 py-1.5 rounded-lg bg-slatebg border border-borderc flex items-start gap-2">
                    <span className="text-slate-400 whitespace-nowrap shrink-0">{a.ts}</span>
                    <span className={`whitespace-nowrap shrink-0 ${lvl === "error" ? "text-rose-400" : lvl === "warn" ? "text-amber-400" : "text-sky-400"}`}>
                      [{lvl.toUpperCase()}]
                    </span>
                    <span className="text-slate-200 min-w-0">{a.text}</span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {rightTab === "console" && (
        <div className="flex flex-col gap-2.5 text-xs">
          {!connected && (
            <div className="text-[11px] text-amber-300">Connect an adapter to send commands.</div>
          )}
          <div className="flex gap-1.5 flex-wrap">
            {["ATRV", "ATDP", "0100", "0120", "0140", "0101", "0902"].map((c) => (
              <button
                key={c}
                disabled={!connected}
                onClick={() => { onRawCmdChange(c); onSendRaw(c); }}
                className="px-2.5 py-1.5 rounded-md bg-slatebg border border-slate-700 font-mono text-slate-300 hover:border-sky-500 disabled:opacity-40 disabled:cursor-not-allowed min-h-[34px]"
              >
                {c}
              </button>
            ))}
          </div>
          <div className="space-y-1.5">
            <div className="flex gap-2">
              <input
                aria-label="Raw AT or OBD hex command"
                aria-invalid={Boolean(consoleError)}
                aria-describedby={consoleError ? "console-cmd-error" : undefined}
                disabled={!connected}
                value={rawCmd}
                onChange={(e) => onRawCmdChange(e.target.value)}
                onKeyDown={(e) => connected && e.key === "Enter" && onSendRaw()}
                placeholder="AT or OBD hex (e.g. 010C, 2101)"
                className="flex-1 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-base sm:text-xs text-slate-100 min-h-[38px] disabled:opacity-50 disabled:cursor-not-allowed"
              />
              <button
                disabled={!connected}
                onClick={() => onSendRaw()}
                className="bg-sky-700 hover:bg-sky-600 disabled:opacity-40 disabled:cursor-not-allowed text-white px-3.5 py-1.5 rounded-lg font-medium min-h-[38px]"
              >
                Send
              </button>
            </div>
            {consoleError && (
              <div id="console-cmd-error" role="alert" className="text-[11px] text-rose-300">
                {consoleError}
              </div>
            )}
            <div className="text-[11px] text-slate-400">
              Read-only: AT info or modes 01/02/03/06/07/09/0A/21/22
            </div>
          </div>
          {rawLog.length > 0 && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-400 font-medium">Log ({rawLog.length})</span>
              <button
                type="button"
                onClick={onClearRawLog}
                className="px-2.5 py-1 rounded-md border border-slate-700 bg-slatebg hover:bg-slate-800 text-slate-300 text-xs min-h-[36px]"
              >
                Clear
              </button>
            </div>
          )}
          <div className="lg:overflow-auto lg:max-h-[calc(100vh-18rem)] space-y-1 font-mono bg-slatebg border border-borderc rounded-lg p-2">
            {rawLog.length === 0 ? (
              <div className="text-slate-400">Type a read-only AT or OBD hex command (e.g. ATRV, 010C, 2101).</div>
            ) : (
              rawLog.map((item, idx) => (
                <div key={idx} className="border-b border-slate-800/60 pb-1">
                  <span className="text-slate-400">{item.ts}</span>{" "}
                  <span className="text-sky-400">&gt; {item.cmd}</span>{" "}
                  <span className="text-slate-400">({item.ms}ms)</span>
                  <div className="text-emerald-300 break-all">{item.response || "(empty)"}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
