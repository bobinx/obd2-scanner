import { explainDTC } from "../domain/faults.js";

const EMPTY_PASSPORT = {
  verdict: "WAITING FOR DATA",
  badgeCls: "bg-slate-800 border-slate-600 text-slate-300",
  summary: "Connect to a vehicle or start Demo to run checks.",
  groups: [],
  checks: [],
};

export function PassportView({
  isMobileLandscape,
  mobileTab,
  healthPassport,
  status,
  dtcData,
  dtcHistory,
  mode06Data,
  loadingDtcs,
  loadingMode06,
  onShareSnapshot,
  onScanAll,
  onReadDTCs,
  onReadMode06,
}) {
  const passport = healthPassport || EMPTY_PASSPORT;
  const scanningAll = Boolean(loadingDtcs || loadingMode06);

  const handleScanAll = async () => {
    if (onScanAll) {
      await onScanAll();
      return;
    }
    if (onReadDTCs) await onReadDTCs();
    if (onReadMode06) await onReadMode06();
  };

  const statusMeta = (t) => {
    const st = t.status || (t.passed === true ? "pass" : t.passed === false ? "fail" : "unknown");
    if (st === "pass") return { label: "PASS", cls: "bg-emerald-950 border-emerald-700 text-emerald-300" };
    if (st === "fail") return { label: "FAIL", cls: "bg-rose-950 border-rose-700 text-rose-300" };
    if (st === "incomplete") return { label: "INCOMPLETE", cls: "bg-slate-800 border-slate-600 text-slate-300" };
    if (st === "no_limits") return { label: "NO LIMITS", cls: "bg-slate-800 border-slate-600 text-slate-300" };
    if (st === "invalid_limits") return { label: "INVALID", cls: "bg-amber-950 border-amber-700 text-amber-300" };
    if (st === "legacy_raw") return { label: "RAW", cls: "bg-slate-800 border-slate-600 text-slate-300" };
    return { label: "UNKNOWN", cls: "bg-amber-950 border-amber-700 text-amber-300" };
  };

  return (
    <div className={`${!isMobileLandscape && mobileTab === "passport" ? "block" : "hidden"} space-y-3 md:space-y-4`}>
      {/* Vehicle Health & Stats Passport Card */}
      <section aria-label="Vehicle health" className="bg-panel border border-borderc rounded-xl p-3.5 md:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-borderc pb-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-white">Vehicle health</h2>
              <span className={`px-2 py-0.5 rounded-md text-[11px] font-bold border shrink-0 ${passport.badgeCls}`}>
                {passport.verdict}
              </span>
            </div>
            <div className="text-xs text-slate-300">{passport.summary}</div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleScanAll}
              disabled={!status.connected || scanningAll}
              className="bg-sky-700 hover:bg-sky-600 text-white px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px] disabled:opacity-40"
            >
              {scanningAll ? "Scanning..." : "Scan DTCs + Mode 06"}
            </button>
            <button
              onClick={onShareSnapshot}
              disabled={passport.verdict === "WAITING FOR DATA"}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px] disabled:opacity-40"
            >
              Share report
            </button>
          </div>
        </div>

        {passport.groups.length > 0 && (
          <div className="space-y-3">
            {passport.groups.map((group) => {
              const gridCls =
                group.id === "tamper_faults" || group.id === "emissions_puc"
                  ? "grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2"
                  : "grid grid-cols-1 md:grid-cols-2 gap-2";
              return (
                <div key={group.id} className="space-y-2">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                    {group.title}
                  </h3>
                  <div className={gridCls}>
                    {group.checks.map((c, idx) => {
                      const cls =
                        c.status === "RED FLAG"
                          ? "bg-rose-950/50 border-rose-800/70 text-rose-200"
                          : c.status === "CAUTION"
                            ? "bg-amber-950/40 border-amber-800/60 text-amber-200"
                            : c.status === "WARMING"
                              ? "bg-sky-950/40 border-sky-700/60 text-sky-200"
                              : "bg-emerald-950/40 border-emerald-800/60 text-emerald-200";
                      const pillCls =
                        c.status === "RED FLAG"
                          ? "bg-rose-900/80 border-rose-600 text-rose-200"
                          : c.status === "CAUTION"
                            ? "bg-amber-900/70 border-amber-600 text-amber-200"
                            : c.status === "WARMING"
                              ? "bg-sky-900/60 border-sky-600/70 text-sky-200"
                              : "bg-emerald-900/70 border-emerald-600 text-emerald-200";
                      const spanCls =
                        group.id === "emissions_puc" && group.checks.length === 5 && idx === group.checks.length - 1
                          ? "lg:col-span-2"
                          : "";
                      return (
                        <div key={idx} className={`rounded-lg border p-2.5 text-xs space-y-1 ${cls} ${spanCls}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{c.label}</span>
                            <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${pillCls}`}>
                              {c.status}
                            </span>
                          </div>
                          <div className="text-[11px] opacity-90">{c.detail}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Read-only Fault Codes & Readiness Section */}
      <div className="bg-panel border border-borderc rounded-xl p-3.5 md:p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-borderc pb-2.5">
          <h2 className="text-sm font-semibold text-white">Fault codes</h2>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={onReadDTCs}
              disabled={!status.connected || loadingDtcs}
              className="bg-sky-700 hover:bg-sky-600 text-white px-3.5 py-2 rounded-lg text-xs font-medium min-h-[38px] disabled:opacity-40"
            >
              {loadingDtcs ? "Reading..." : "Read codes"}
            </button>
          </div>
        </div>

        {dtcData ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-3">
              <div className="flex flex-wrap gap-2">
                <span className={`px-2.5 py-1 rounded border ${dtcData.mil_on ? "bg-rose-950 border-rose-700 text-rose-300" : "bg-emerald-950 border-emerald-700 text-emerald-300"}`}>
                  MIL: {dtcData.mil_on ? "ON" : "OFF"}
                </span>
                <span className="px-2.5 py-1 rounded bg-slatebg border border-borderc">
                  Stored: {dtcData.dtcs?.length || 0} | Pending: {dtcData.pending_dtcs?.length || 0} | Perm: {dtcData.permanent_dtcs?.length || 0}
                </span>
              </div>
              {(dtcData.dist_since_clear_km != null || dtcData.warmups_since_clear != null) && (
                <div className="px-3 py-2 rounded bg-slatebg border border-borderc text-slate-300 space-y-0.5">
                  <div>
                    Last cleared: <strong>{dtcData.dist_since_clear_km ?? "?"} km</strong> ago ({dtcData.warmups_since_clear ?? "?"} warm-ups)
                    {dtcData.dist_since_clear_ecu && <span className="text-slate-400 font-mono text-[11px] ml-1.5">[{dtcData.dist_since_clear_ecu}]</span>}
                  </div>
                  {dtcData.dist_since_clear_by_ecu && Object.keys(dtcData.dist_since_clear_by_ecu).length > 1 && (
                    <div className="text-[11px] font-mono text-amber-300">
                      Per-ECU 0131: {Object.entries(dtcData.dist_since_clear_by_ecu).sort().map(([e, v]) => `${e}=${v} km`).join(" · ")}
                    </div>
                  )}
                </div>
              )}
              {[
                { title: "Stored codes (03)", list: dtcData.dtcs || [], style: "bg-rose-950/60 border-rose-800/70 text-rose-200" },
                { title: "Pending codes (07)", list: dtcData.pending_dtcs || [], style: "bg-amber-950/40 border-amber-800/60 text-amber-200" },
                { title: "Permanent codes (0A)", list: dtcData.permanent_dtcs || [], style: "bg-rose-950/60 border-rose-800/70 text-rose-200" },
              ].map((grp) => grp.list.length > 0 && (
                <div key={grp.title}>
                  <div className="text-slate-400 mb-1">{grp.title}</div>
                  <div className="space-y-1">
                    {grp.list.map((c) => (
                      <div key={c} className={`px-2.5 py-1.5 rounded-lg border ${grp.style}`}>
                        <span className="font-mono font-bold">{c}</span>
                        <span className="text-slate-300 ml-2">{explainDTC(c)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              {dtcHistory.length > 0 && (
                <div>
                  <div className="text-slate-400 mb-1">Local scan history</div>
                  <div className="space-y-1">
                    {dtcHistory.slice(0, 5).map((h, i) => (
                      <div key={i} className="px-2.5 py-1 rounded bg-slatebg border border-borderc text-[11px] text-slate-400">
                        {h.ts} · {h.vehicle} · {h.codes.join(", ")}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              {dtcData.monitors?.length > 0 && (
                <div>
                  <div className="text-slate-400 mb-1.5">Readiness monitors (0101)</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {dtcData.monitors.map((m) => (
                      <div key={m.name} className="flex justify-between px-2.5 py-1.5 rounded bg-slatebg border border-borderc">
                        <span>{m.name}</span>
                        <span className={m.ready ? "text-emerald-400" : "text-amber-400"}>
                          {m.ready ? "Ready" : "Incomplete"}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {dtcData.freeze_frame && dtcData.freeze_frame.dtc && (
                <div className="mt-3">
                  <div className="text-slate-400 mb-1.5">Freeze frame snapshot (Mode 02 · {dtcData.freeze_frame.dtc})</div>
                  <div className="grid grid-cols-2 gap-1.5 font-mono">
                    {Object.entries(dtcData.freeze_frame)
                      .filter(([k]) => k !== "dtc")
                      .map(([k, v]) => (
                        <div key={k} className="flex justify-between px-2.5 py-1 rounded bg-slatebg border border-borderc">
                          <span className="text-slate-400">{k}</span>
                          <span className="text-sky-300">{v}</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-400">
            Not read yet. Connect an adapter and tap Read codes.
          </div>
        )}

        {/* Mode 06 On-Board Monitoring Tests */}
        <div className="border-t border-borderc pt-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-slate-200">Mode 06 tests</h3>
            <button
              onClick={onReadMode06}
              disabled={!status.connected || loadingMode06}
              className="bg-sky-700 hover:bg-sky-600 text-white px-3.5 py-2 rounded-lg text-xs font-medium min-h-[38px] disabled:opacity-40"
            >
              {loadingMode06 ? "Reading Mode 06..." : "Read Mode 06"}
            </button>
          </div>

          {!mode06Data && (
            <div className="text-xs text-slate-400">
              Not read yet. Connect to an ECU and tap Read Mode 06.
            </div>
          )}

          {mode06Data && (() => {
            const tests = Array.isArray(mode06Data) ? mode06Data : (mode06Data.tests || []);
            const parseErrors = mode06Data.parse_errors || [];
            const showEcu = tests.some((t) => t.ecu_id);
            return (
              <div className="space-y-2">
                {mode06Data.protocol_mode === "legacy_non_can" && (
                  <div className="text-[11px] text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-lg px-2.5 py-1.5">
                    Non-CAN protocol detected: Mode 06 scaling is OEM-specific, so raw values are shown without pass/fail guessing.
                  </div>
                )}
                {parseErrors.length > 0 && (
                  <div className="text-[11px] text-rose-200 bg-rose-950/40 border border-rose-800/60 rounded-lg px-2.5 py-1.5 font-mono space-y-0.5">
                    <div className="font-sans font-semibold">Mode 06 frame warnings ({parseErrors.length}):</div>
                    {parseErrors.map((e, i) => (
                      <div key={i}>{e.ecu_id ? `[${e.ecu_id}] ` : ""}{e.mid}: {e.reason} ({e.raw_hex})</div>
                    ))}
                  </div>
                )}
                {tests.length > 0 ? (
                  <div className="space-y-2">
                    <div className="text-[11px] text-slate-400">
                      UNKNOWN / NO LIMITS means the ECU did not report pass/fail thresholds for that test ID.
                    </div>
                    <div className="md:hidden space-y-2">
                      {tests.map((t, idx) => {
                        const badge = statusMeta(t);
                        const testId = t.mid ? `${t.mid} / ${t.tid || "--"}` : (t.tid || t.test_id || "--");
                        const unitLabel = t.unit
                          ? `${t.unit}${t.uasid ? ` (${t.uasid})` : ""}`
                          : (t.uasid ? `UASID ${t.uasid} (raw)` : (t.cid ? `CID ${t.cid} (raw)` : "--"));
                        return (
                          <div key={idx} className="rounded-lg bg-slatebg border border-borderc p-2.5 text-xs space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-slate-200">
                                {showEcu && t.ecu_id ? `[${t.ecu_id}] ` : ""}{testId}
                              </span>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.cls}`}>
                                {badge.label}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                              <span className="font-sans text-slate-400">{unitLabel}</span>
                              <span className="text-sky-300 font-semibold">{t.value ?? t.val ?? "--"}</span>
                            </div>
                            <div className="text-[11px] font-mono text-slate-400">
                              Min / Max: {t.min ?? "--"} / {t.max ?? "--"}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-xs font-mono">
                        <thead className="text-slate-400 border-b border-borderc">
                          <tr>
                            {showEcu && <th className="text-left py-1.5 pr-2 whitespace-nowrap">ECU</th>}
                            <th className="text-left py-1.5 pr-2 whitespace-nowrap">MID / TID</th>
                            <th className="text-left py-1.5 pr-2">Unit / UASID</th>
                            <th className="text-right py-1.5 pr-2 whitespace-nowrap">Value</th>
                            <th className="text-right py-1.5 pr-2 whitespace-nowrap">Min / Max</th>
                            <th className="text-right py-1.5 whitespace-nowrap">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {tests.map((t, idx) => {
                            const badge = statusMeta(t);
                            const testId = t.mid ? `${t.mid} / ${t.tid || "--"}` : (t.tid || t.test_id || "--");
                            const unitLabel = t.unit
                              ? `${t.unit}${t.uasid ? ` (${t.uasid})` : ""}`
                              : (t.uasid ? `UASID ${t.uasid} (raw)` : (t.cid ? `CID ${t.cid} (raw)` : "--"));
                            return (
                              <tr key={idx} title={t.raw_hex ? `Raw: ${t.raw_hex}` : undefined} className="hover:bg-slate-800/40">
                                {showEcu && <td className="py-1.5 pr-2 text-slate-400 whitespace-nowrap">{t.ecu_id || "--"}</td>}
                                <td className="py-1.5 pr-2 text-slate-300 whitespace-nowrap">{testId}</td>
                                <td className="py-1.5 pr-2 font-sans text-slate-200">{unitLabel}</td>
                                <td className="py-1.5 pr-2 text-right text-sky-300 whitespace-nowrap">{t.value ?? t.val ?? "--"}</td>
                                <td className="py-1.5 pr-2 text-right text-slate-400 whitespace-nowrap">{t.min ?? "--"} / {t.max ?? "--"}</td>
                                <td className="py-1.5 text-right whitespace-nowrap">
                                  <span className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.cls}`}>
                                    {badge.label}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ) : (
                  <div className="text-xs text-slate-400">
                    {mode06Data.status === "unsupported"
                      ? `Mode 06 is not supported by this ECU${mode06Data.nrc ? ` (NRC ${mode06Data.nrc})` : ""}.`
                      : "No Mode 06 test results returned by ECU."}
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </div>
  );
}
