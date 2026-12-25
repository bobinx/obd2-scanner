export function GaragePanel({
  isMobileLandscape,
  mobileTab,
  vehicle,
  allProfiles,
  activeProfile,
  status,
  connecting,
  scanning,
  devices,
  selectedDevice,
  adapterTest,
  petrolPrice,
  confirmedPetrolPrice,
  petrolInputRef,
  onSelectVehicle,
  onOpenAddCar,
  onOpenEditCar,
  onDeleteCustomCar,
  onSelectDevice,
  onScanDevices,
  onConnectSelected,
  onDisconnect,
  onConnectSim,
  onTestAdapter,
  onCloseAdapterTest,
  onResetPeaks,
  onPetrolPriceChange,
  onUpdatePetrolPrice,
}) {
  return (
    <section
      aria-label="Garage and adapter setup"
      className={`${!isMobileLandscape && mobileTab === "garage" ? "block" : "hidden"} lg:block bg-panel border border-borderc rounded-xl p-4 lg:p-3.5 space-y-4 lg:space-y-3`}
    >
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(220px,280px)_1fr_auto] gap-4 lg:gap-3 lg:items-end">
        {/* My Vehicles & Custom Car Builder */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="vehicle-select" className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              My Vehicles
            </label>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenAddCar}
                disabled={status.connected || connecting}
                className="text-[11px] font-medium text-sky-300 hover:text-sky-200 px-1.5 py-0.5 rounded border border-sky-800/70 bg-sky-950/50 disabled:opacity-40"
              >
                + Add Car
              </button>
              {allProfiles[vehicle]?.isCustom && (
                <>
                  <button
                    type="button"
                    onClick={() => onOpenEditCar(allProfiles[vehicle].customData)}
                    disabled={status.connected || connecting}
                    className="text-[11px] text-slate-300 hover:text-white px-1.5 py-0.5 rounded border border-slate-700 disabled:opacity-40"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteCustomCar(vehicle)}
                    disabled={status.connected || connecting}
                    className="text-[11px] text-rose-300 hover:text-rose-200 px-1.5 py-0.5 rounded border border-rose-800/70 disabled:opacity-40"
                  >
                    Delete
                  </button>
                </>
              )}
            </div>
          </div>
          <select
            id="vehicle-select"
            value={vehicle}
            disabled={status.connected || connecting}
            onChange={(e) => onSelectVehicle(e.target.value)}
            className="bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 w-full disabled:opacity-60 min-h-[42px] lg:min-h-[38px]"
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
                <option value="generic">Generic OBD2 (Auto-Discover)</option>
              </>
            )}
          </select>
        </div>

        {/* OBD2 Adapter Selection */}
        <div className="space-y-1.5 pt-3 border-t border-slate-800/80 lg:pt-0 lg:border-t-0">
          <div className="flex items-center justify-between lg:justify-start gap-2">
            <label htmlFor="adapter-select" className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              OBD2 Adapter
            </label>
            <span className="text-[11px] text-slate-400 font-mono">
              {scanning ? "Searching..." : devices.length > 0 ? `${devices.length} found` : "Tap Scan"}
            </span>
          </div>
          <div className="flex gap-2 items-center">
            <select
              id="adapter-select"
              value={selectedDevice}
              onChange={(e) => onSelectDevice(e.target.value)}
              className="bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 flex-1 min-w-0 min-h-[42px] lg:min-h-[38px]"
            >
              <option value="">{devices.length === 0 ? "No adapters found" : "Select adapter..."}</option>
              {devices.map((d) => (
                <option key={`${d.mode}:${d.address}`} value={JSON.stringify({ mode: d.mode, address: d.address })}>
                  {d.name} [{d.mode.toUpperCase()}{d.rssi != null ? ` ${d.rssi} dBm` : ""}{d.likely_obd ? ", OBD" : ""}]
                </option>
              ))}
            </select>
            <button
              onClick={onScanDevices}
              disabled={scanning}
              className="bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-100 min-h-[42px] lg:min-h-[38px] shrink-0 whitespace-nowrap disabled:opacity-50"
            >
              {scanning ? "Scanning..." : "Scan"}
            </button>
          </div>
        </div>

        {/* Connection Actions & Utilities */}
        <div className="space-y-2 lg:space-y-1.5 pt-3 border-t border-slate-800/80 lg:pt-0 lg:border-t-0">
          <div className="hidden lg:block text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            Actions
          </div>
          <div className="space-y-2 lg:space-y-0 lg:flex lg:items-center lg:gap-2">
            <div className="grid grid-cols-2 gap-2 lg:flex lg:gap-2">
              <button
                onClick={onConnectSelected}
                disabled={status.connected || connecting}
                className="bg-sky-700 hover:bg-sky-600 text-white font-semibold rounded-lg px-4 py-2 text-sm min-h-[42px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40"
              >
                {connecting ? "Connecting..." : "Connect"}
              </button>
              <button
                onClick={onDisconnect}
                disabled={!status.connected}
                className="bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-100 min-h-[42px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40"
              >
                Disconnect
              </button>
            </div>
            <div className={`grid ${!window.webkit?.messageHandlers?.obdBridge ? "grid-cols-3" : "grid-cols-2"} gap-2 lg:flex lg:gap-2`}>
              {!window.webkit?.messageHandlers?.obdBridge && (
                <button
                  onClick={onConnectSim}
                  disabled={connecting}
                  className={`border rounded-lg px-3 py-2 text-sm min-h-[40px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40 ${
                    status.connected && status.mode === "sim"
                      ? "bg-emerald-950/70 border-emerald-600/70 text-emerald-200"
                      : "bg-slate-800/70 hover:bg-slate-700 border-slate-700 text-slate-200"
                  }`}
                >
                  {status.connected && status.mode === "sim" ? "Demo (ON)" : "Demo"}
                </button>
              )}
              <button
                onClick={onTestAdapter}
                disabled={!status.connected || adapterTest.running}
                className="bg-slate-800/70 hover:bg-slate-700 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 min-h-[40px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40"
              >
                {adapterTest.running ? "Testing..." : "Test Adapter"}
              </button>
              <button
                onClick={onResetPeaks}
                className="bg-slate-800/70 hover:bg-slate-700 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 min-h-[40px] lg:min-h-[38px] whitespace-nowrap"
              >
                Reset stats
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Test Adapter Output */}
      {(adapterTest.results || adapterTest.error) && (
        <div className="bg-slatebg/90 border border-slate-700/80 rounded-lg p-2.5 text-xs font-mono space-y-1">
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

      {/* Engine Spec Chips */}
      {activeProfile.specs && (
        <div className="pt-3 border-t border-slate-800/80 space-y-1.5 lg:space-y-0 lg:flex lg:items-center lg:gap-2">
          <span className="block lg:inline text-[10px] font-semibold uppercase tracking-wide text-slate-400 shrink-0">
            Engine Specs
          </span>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-1.5 lg:flex-1 lg:flex lg:flex-wrap lg:gap-2">
            {[
              { k: "Engine", v: `${activeProfile.specs.cylinders}-cyl · ${activeProfile.displacement_l}L` },
              { k: "Setup", v: `${activeProfile.specs.aspiration} ${activeProfile.specs.injection}` },
              { k: "Idle", v: `${activeProfile.specs.idle_rpm_min}–${activeProfile.specs.idle_rpm_max} rpm` },
              { k: "Coolant", v: `≤${activeProfile.specs.coolant_max}°C` },
              { k: "IAT warn", v: `>${activeProfile.specs.iat_warn_c}°C` },
              ...(activeProfile.has_turbo && activeProfile.specs.max_boost_psi
                ? [{ k: "Max boost", v: `${activeProfile.specs.max_boost_psi} psi` }]
                : [{ k: "Idle MAP", v: `≤${activeProfile.specs.idle_map_max_kpa} kPa` }]),
            ].map((s) => (
              <div
                key={s.k}
                className="min-w-0 bg-slatebg/80 border border-slate-800 rounded-lg px-2.5 py-1.5 lg:px-3 lg:py-1 font-mono flex flex-col items-start gap-0.5 lg:flex-row lg:items-center lg:justify-between lg:flex-1 lg:whitespace-nowrap lg:gap-2"
              >
                <span className="text-[10px] lg:text-[11px] font-sans lg:font-mono text-slate-400 leading-none">{s.k}</span>
                <span className="text-[11px] text-slate-200 font-medium leading-tight tabular-nums">{s.v}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Fuel Price (below Engine Specs) */}
      <div className="pt-3 border-t border-slate-800/80 flex items-center justify-between lg:justify-start gap-3">
        <label htmlFor="petrol-price" className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
          Fuel Price (₹/L)
        </label>
        <div className="flex items-center gap-2">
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
            className="w-24 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-slate-100 text-base sm:text-sm min-h-[40px] lg:min-h-[36px]"
          />
          <span className="text-[11px] font-mono text-slate-400">
            Active: ₹{confirmedPetrolPrice}/L
          </span>
        </div>
      </div>

      {/* Detected from ECU */}
      {status.connected && (status.capabilities?.ignition || status.capabilities?.fuel_type || status.capabilities?.direct_injection || status.capabilities?.turbo_detected) && (
        <div className="pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
          <span className="text-[10px] font-sans font-semibold uppercase tracking-wide text-slate-400 mr-1">
            Detected
          </span>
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
    </section>
  );
}
