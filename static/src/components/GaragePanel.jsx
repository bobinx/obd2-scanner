import { CHART_WINDOWS } from "../domain/constants.js";

const { useState, useEffect } = React;

export function GaragePanel({
  isMobileLandscape,
  mobileTab,
  vehicle,
  allProfiles,
  activeProfile,
  status,
  connecting,
  scanning,
  scanNote,
  devices,
  selectedDevice,
  adapterTest,
  petrolPrice,
  petrolInputRef,
  recording,
  chartWindowSec = 300,
  onSelectChartWindowSec,
  ecuWriteOpen,
  onToggleEcuWrite,
  onToggleRecording,
  onSelectVehicle,
  onOpenAddCar,
  onOpenEditCar,
  onDeleteCustomCar,
  onSelectDevice,
  onScanDevices,
  onConnectSelected,
  onDisconnect,
  onTestAdapter,
  onCloseAdapterTest,
  onPetrolPriceChange,
  onUpdatePetrolPrice,
}) {
  const [confirmDeleteCarId, setConfirmDeleteCarId] = useState(null);

  useEffect(() => {
    setConfirmDeleteCarId(null);
  }, [vehicle, status.connected]);

  const sp = activeProfile.specs;
  const setupLabel = sp
    ? (sp.aspiration && sp.aspiration === sp.injection
        ? (sp.aspiration === "Auto" ? "Auto-detect" : sp.aspiration)
        : [sp.aspiration, sp.injection].filter(Boolean).join(" "))
    : "";
  const dispLabel = activeProfile.displacement_l == null
    ? ""
    : (() => {
        const dispVal = Number(activeProfile.displacement_l);
        return Number.isFinite(dispVal) ? `${dispVal.toFixed(1)}L` : `${activeProfile.displacement_l}L`;
      })();
  const matchedDevice = status.address
    ? devices.find((d) => d.mode === status.mode && d.address === status.address)
      || devices.find((d) => d.address === status.address)
    : null;
  const activeAdapterLabel = status.mode === "sim" || status.mode === "demo"
    ? "Demo Adapter [SIM]"
    : (matchedDevice?.name || status.address || "Connected adapter");
  const connectDisabled = !selectedDevice || scanning || connecting;

  return (
    <section
      aria-label="Garage and adapter setup"
      className={`${!isMobileLandscape && mobileTab === "garage" ? "block" : "hidden"} space-y-3 lg:bg-panel lg:border lg:border-borderc lg:rounded-xl lg:p-3.5`}
    >
      <div className="space-y-3 lg:space-y-0 lg:grid lg:grid-cols-[minmax(260px,340px)_1fr_auto] lg:gap-3 lg:items-start">
        {/* Vehicle Card */}
        <div className="bg-panel border border-borderc rounded-xl p-3.5 lg:bg-transparent lg:border-0 lg:rounded-none lg:p-0 space-y-2">
          <div className="flex items-center justify-between gap-2 lg:min-h-[34px]">
            <label htmlFor="vehicle-select" className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Vehicle
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenAddCar}
                disabled={status.connected || connecting}
                className="text-[11px] font-medium text-sky-300 hover:text-sky-200 min-h-[34px] px-2.5 rounded border border-sky-800/70 bg-sky-950/50 disabled:opacity-40"
              >
                + Add
              </button>
              {allProfiles[vehicle]?.isCustom && (
                confirmDeleteCarId === vehicle ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirmDeleteCarId(null);
                        onDeleteCustomCar(vehicle);
                      }}
                      disabled={status.connected || connecting}
                      className="text-[11px] font-semibold text-white bg-rose-600 hover:bg-rose-500 min-h-[34px] px-2.5 rounded disabled:opacity-40"
                    >
                      Confirm
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCarId(null)}
                      disabled={status.connected || connecting}
                      className="text-[11px] text-slate-300 hover:text-white min-h-[34px] px-2.5 rounded border border-slate-700 disabled:opacity-40"
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => onOpenEditCar(allProfiles[vehicle].customData)}
                      disabled={status.connected || connecting}
                      className="text-[11px] text-slate-300 hover:text-white min-h-[34px] px-2.5 rounded border border-slate-700 disabled:opacity-40"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCarId(vehicle)}
                      disabled={status.connected || connecting}
                      className="text-[11px] text-rose-300 hover:text-rose-200 min-h-[34px] px-2.5 rounded border border-rose-800/70 disabled:opacity-40"
                    >
                      Delete
                    </button>
                  </>
                )
              )}
            </div>
          </div>

          <select
            id="vehicle-select"
            value={vehicle}
            disabled={status.connected || connecting}
            onChange={(e) => onSelectVehicle(e.target.value)}
            className="bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 w-full disabled:opacity-60 min-h-[42px] lg:h-[38px] lg:min-h-[38px]"
          >
            {Object.keys(allProfiles).length > 0 ? (
              Object.values(allProfiles).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}{p.isCustom ? " (Custom)" : ""}
                </option>
              ))
            ) : (
              <>
                <option value="i20_turbo_dct">i20 Turbo DCT (1.0L T-GDi)</option>
                <option value="alto800">Alto 800 (0.8L F8D)</option>
                <option value="generic">Generic OBD2 (Auto)</option>
              </>
            )}
          </select>

          {sp && (
            <div className="lg:hidden grid grid-cols-2 gap-x-4 gap-y-1 pt-1 text-xs">
              {[
                { k: "Engine", v: [`${sp.cylinders}-cyl`, dispLabel].filter(Boolean).join(" · ") },
                { k: "Setup", v: setupLabel },
                { k: "Idle", v: `${sp.idle_rpm_min}–${sp.idle_rpm_max} rpm` },
                { k: "Coolant", v: `≤${sp.coolant_max}°C` },
                { k: "IAT warn", v: `>${sp.iat_warn_c}°C` },
                activeProfile.has_turbo && sp.max_boost_psi
                  ? { k: "Boost", v: `≤${sp.max_boost_psi} psi` }
                  : { k: "Idle MAP", v: `≤${sp.idle_map_max_kpa} kPa` },
              ].map((s) => (
                <div key={s.k} className="flex items-baseline justify-between gap-2 min-w-0">
                  <span className="text-slate-400 shrink-0">{s.k}</span>
                  <span className="font-mono text-slate-200 truncate tabular-nums">{s.v}</span>
                </div>
              ))}
            </div>
          )}

          {status.connected && (status.capabilities?.ignition || status.capabilities?.fuel_type || status.capabilities?.direct_injection || status.capabilities?.turbo_detected) && (
            <div className="lg:hidden flex flex-wrap items-center gap-1.5 pt-1 text-[11px] font-mono">
              {status.capabilities?.ignition && (
                <span className="px-2 py-0.5 rounded bg-slatebg border border-slate-800 text-slate-300">
                  {status.capabilities.ignition === "compression" ? "Diesel (CI)" : "Spark (SI)"}
                </span>
              )}
              {status.capabilities?.fuel_type && (
                <span className="px-2 py-0.5 rounded bg-slatebg border border-slate-800 text-slate-300">
                  {status.capabilities.fuel_type}
                </span>
              )}
              {status.capabilities?.direct_injection && (
                <span className="px-2 py-0.5 rounded bg-slatebg border border-slate-800 text-slate-300">
                  Direct Inj
                </span>
              )}
              {status.capabilities?.turbo_detected && (
                <span className="px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/60 text-emerald-200">
                  Boost detected
                </span>
              )}
            </div>
          )}
        </div>

        {/* Adapter & Connection Card */}
        <div className="bg-panel border border-borderc rounded-xl p-3.5 lg:bg-transparent lg:border-0 lg:rounded-none lg:p-0 space-y-2.5 lg:space-y-2">
          <div className="flex items-center justify-between lg:justify-start gap-2 lg:min-h-[34px]">
            <label htmlFor="adapter-select" className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Adapter
            </label>
            {(scanning || devices.length > 0) && (
              <span className="text-[11px] text-slate-400 font-mono">
                {scanning ? "· Scanning…" : `· ${devices.length} found`}
              </span>
            )}
          </div>

          <div className="flex gap-2 items-center">
            <select
              id="adapter-select"
              value={status.connected ? "__active__" : selectedDevice}
              disabled={status.connected || connecting}
              onChange={(e) => onSelectDevice(e.target.value)}
              className="bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 flex-1 min-w-0 min-h-[42px] lg:h-[38px] lg:min-h-[38px] disabled:opacity-60"
            >
              {status.connected && (
                <option value="__active__">{activeAdapterLabel}</option>
              )}
              <option value="">Select adapter...</option>
              {devices.map((d) => (
                <option key={`${d.mode}:${d.address}`} value={JSON.stringify({ mode: d.mode, address: d.address })}>
                  {d.name} [{d.mode.toUpperCase()}{d.rssi != null ? ` ${d.rssi} dBm` : ""}{d.likely_obd ? ", OBD" : ""}]
                </option>
              ))}
              <option value='{"mode":"sim","address":""}'>Demo Adapter [SIM]</option>
            </select>
            <button
              onClick={onScanDevices}
              disabled={scanning}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-100 min-h-[42px] lg:h-[38px] lg:min-h-[38px] shrink-0 whitespace-nowrap disabled:opacity-50"
            >
              {scanning ? "Scanning..." : "Scan"}
            </button>
          </div>

          {scanNote && (
            <div className="text-[11px] text-amber-300 leading-snug break-words">
              {scanNote}
            </div>
          )}

          <div className="flex items-center gap-2 lg:hidden">
            {status.connected ? (
              <button
                onClick={onDisconnect}
                className="flex-1 bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-4 py-2 text-sm font-medium text-slate-100 min-h-[42px] whitespace-nowrap"
              >
                Disconnect
              </button>
            ) : (
              <button
                onClick={onConnectSelected}
                disabled={connectDisabled}
                className="flex-1 bg-sky-700 hover:bg-sky-600 text-white font-semibold rounded-lg px-4 py-2 text-sm min-h-[42px] whitespace-nowrap disabled:opacity-40"
              >
                {connecting ? "Connecting..." : "Connect"}
              </button>
            )}
            {status.connected && (
              <button
                onClick={onTestAdapter}
                disabled={adapterTest.running}
                className="bg-slate-800/70 hover:bg-slate-700 border border-slate-700 rounded-lg px-3.5 py-2 text-sm text-slate-200 min-h-[42px] whitespace-nowrap disabled:opacity-40"
              >
                {adapterTest.running ? "Testing..." : "Test"}
              </button>
            )}
          </div>
        </div>

        {/* Desktop Actions */}
        <div className="hidden lg:flex lg:items-center lg:gap-2 lg:pt-[42px]">
          {status.connected ? (
            <button
              onClick={onDisconnect}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-100 lg:h-[38px] min-h-[38px] whitespace-nowrap"
            >
              Disconnect
            </button>
          ) : (
            <button
              onClick={onConnectSelected}
              disabled={connectDisabled}
              className="bg-sky-700 hover:bg-sky-600 text-white font-semibold rounded-lg px-4 py-2 text-sm lg:h-[38px] min-h-[38px] whitespace-nowrap disabled:opacity-40"
            >
              {connecting ? "Connecting..." : "Connect"}
            </button>
          )}
          {status.connected && (
            <button
              onClick={onTestAdapter}
              disabled={adapterTest.running}
              className="bg-slate-800/70 hover:bg-slate-700 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 lg:h-[38px] min-h-[38px] whitespace-nowrap disabled:opacity-40"
            >
              {adapterTest.running ? "Testing..." : "Test"}
            </button>
          )}
        </div>
      </div>

      {/* Adapter Self-Test Output */}
      {(adapterTest.results || adapterTest.error) && (
        <div className="bg-panel lg:bg-slatebg/90 border border-borderc lg:border-slate-700/80 rounded-xl lg:rounded-lg p-3 lg:p-2.5 text-xs font-mono space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-sans font-semibold text-sky-300">Adapter Self-Test (ATI / ATDP / 0100)</span>
            <button
              onClick={onCloseAdapterTest}
              className="text-[11px] text-slate-400 hover:text-slate-200"
            >
              Close
            </button>
          </div>
          {adapterTest.error && <div className="text-rose-300">{adapterTest.error}</div>}
          {adapterTest.results?.map((r, i) => (
            <div key={i} className="text-slate-300 break-all">
              <span className="text-sky-400">{r.cmd}</span>: <span className="text-emerald-300">{r.response || "(empty)"}</span>{" "}
              <span className="text-slate-500">({r.ms}ms)</span>
            </div>
          ))}
        </div>
      )}

      {/* Recording Mode Card (Mobile) */}
      <div className="lg:hidden bg-panel border border-borderc rounded-xl p-3.5 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Session Recording
          </div>
          <div className="text-xs text-slate-300 mt-1">
            {recording
              ? `Polls all supported PIDs and saves raw time-series to Trips.${!status.connected ? " Starts on connect." : ""}`
              : "Skips saving and polls only the current screen's metrics for higher Hz."}
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={recording}
          onClick={onToggleRecording}
          className={`shrink-0 inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold border min-h-[38px] whitespace-nowrap transition ${
            recording
              ? "bg-emerald-950/60 border-emerald-700/70 text-emerald-200"
              : "bg-slatebg border-slate-700 text-slate-300"
          }`}
        >
          <span className={`w-2 h-2 rounded-full ${recording ? "bg-emerald-400" : "bg-slate-500"}`} />
          <span>{!status.connected ? (recording ? "Auto-record: ON" : "Auto-record: OFF") : (recording ? "ON" : "OFF")}</span>
        </button>
      </div>

      {/* Fuel Price Card (Mobile) & Compact Footer (Desktop) */}
      <div className="bg-panel border border-borderc rounded-xl p-3.5 lg:bg-transparent lg:border-0 lg:border-t lg:border-slate-800/80 lg:rounded-none lg:p-0 lg:pt-2.5 flex flex-wrap items-center justify-between gap-3">
        {sp && (
          <div className="hidden lg:block text-xs text-slate-400 font-mono">
            {sp.cylinders}-cyl{dispLabel ? ` · ${dispLabel}` : ""} · {setupLabel} · Idle {sp.idle_rpm_min}–{sp.idle_rpm_max} rpm · Coolant ≤{sp.coolant_max}°C · {activeProfile.has_turbo && sp.max_boost_psi ? `Boost ≤${sp.max_boost_psi} psi` : `Idle MAP ≤${sp.idle_map_max_kpa} kPa`}
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between lg:justify-end w-full lg:w-auto gap-3">
          <button
            type="button"
            role="switch"
            aria-checked={recording}
            onClick={onToggleRecording}
            title={recording ? "Polls all supported PIDs and saves session to Trips" : "Skips saving and polls only active screen metrics for higher Hz"}
            className={`hidden lg:inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs font-medium border min-h-[34px] transition ${
              recording
                ? "bg-emerald-950/60 border-emerald-700/70 text-emerald-200"
                : "bg-slatebg border-slate-700 text-slate-300"
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${recording ? "bg-emerald-400" : "bg-slate-500"}`} />
            <span>
              {!status.connected
                ? (recording ? "Auto-record: ON" : "Auto-record: OFF")
                : (recording ? "Recording: ON" : "Recording: OFF (fast)")}
            </span>
          </button>
          <div className="flex items-center justify-between lg:justify-start w-full lg:w-auto gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 whitespace-nowrap">
              Chart window
            </span>
            <div role="group" aria-label="Chart time window" className="inline-flex rounded-lg border border-slate-700 bg-slatebg p-0.5">
              {CHART_WINDOWS.map((w) => {
                const active = chartWindowSec === w.sec;
                return (
                  <button
                    key={w.sec}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onSelectChartWindowSec?.(w.sec)}
                    className={`px-3 py-1 rounded-md text-xs font-mono font-semibold min-h-[34px] lg:min-h-[28px] transition ${
                      active
                        ? "bg-sky-700 text-white"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    {w.label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="flex items-center justify-between lg:justify-start w-full lg:w-auto gap-2">
            <label htmlFor="petrol-price" className="text-[11px] font-semibold uppercase tracking-wide text-slate-400 whitespace-nowrap">
              Fuel price (₹/L)
            </label>
            <div className="flex items-center gap-1.5">
              <span className="text-slate-400 text-xs font-mono">₹</span>
              <input
                ref={petrolInputRef}
                id="petrol-price"
                type="number"
                min="1"
                step="0.5"
                value={petrolPrice}
                onChange={(e) => onPetrolPriceChange(e.target.value)}
                onBlur={(e) => onUpdatePetrolPrice(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && onUpdatePetrolPrice(e.target.value)}
                className="w-24 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-slate-100 text-base sm:text-sm min-h-[38px] lg:min-h-[34px]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Advanced / ECU Write Mode Toggle */}
      <div className="bg-panel border border-borderc lg:bg-transparent lg:border-0 lg:border-t lg:border-slate-800/80 lg:rounded-none rounded-xl p-3.5 lg:p-0 lg:pt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Advanced / Write Mode
          </div>
          <div className="text-xs text-slate-400">
            Enable Mode 04 DTC clear &amp; readiness reset controls.
          </div>
        </div>
        <button
          type="button"
          onClick={onToggleEcuWrite}
          aria-pressed={ecuWriteOpen}
          className={`shrink-0 px-3 py-1.5 rounded-lg text-xs font-medium border min-h-[36px] transition ${
            ecuWriteOpen
              ? "bg-rose-950/70 border-rose-700 text-rose-200 hover:bg-rose-900/80"
              : "bg-slatebg border-slate-700 text-slate-300 hover:bg-slate-800"
          }`}
        >
          {ecuWriteOpen ? "Hide ECU Write (Mode 04)" : "Maintenance / ECU Write (Mode 04)"}
        </button>
      </div>
    </section>
  );
}
