import {
  CHART_GROUPS,
  normalizeSeverity,
  loadCustomCars,
  saveCustomCars,
  customCarToProfile,
} from "./domain/constants.js";
import { evaluateDtcFlags, buildSeverityMap } from "./domain/faults.js";
import { evaluateHealthPassport } from "./domain/healthPassport.js";
import { buildAndShareSnapshot } from "./domain/shareSnapshot.js";
import { useObdConnection } from "./hooks/useObdConnection.js";
import { useSessions } from "./hooks/useSessions.js";
import { HeaderBar } from "./components/HeaderBar.jsx";
import { GaragePanel } from "./components/GaragePanel.jsx";
import { LiveView } from "./components/LiveView.jsx";
import { PassportView } from "./components/PassportView.jsx";
import { TripsView } from "./components/TripsView.jsx";
import { EcuWriteSection } from "./components/EcuWriteSection.jsx";
import { CarBuilderModal } from "./components/CarBuilderModal.jsx";
import { DriveStoryModal } from "./components/DriveStoryModal.jsx";
import { MobileTabBar } from "./components/MobileTabBar.jsx";

const { useState, useEffect, useRef, useMemo } = React;

export function App() {
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem("obd2_theme_v1") === "light" ? "light" : "amoled"; } catch { return "amoled"; }
  });
  useEffect(() => {
    const isLight = theme === "light";
    document.documentElement.classList.toggle("light", isLight);
    document.documentElement.classList.toggle("dark", !isLight);
    document.documentElement.style.colorScheme = isLight ? "light" : "dark";
    try { localStorage.setItem("obd2_theme_v1", theme); } catch {}
    if (window.webkit?.messageHandlers?.obdBridge) {
      fetch("/api/theme", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme }),
      }).catch(() => {});
    }
  }, [theme]);

  const [isMobileLandscape, setIsMobileLandscape] = useState(() => {
    try { return window.matchMedia("(max-height: 500px) and (max-width: 1023px)").matches; } catch { return false; }
  });
  const [landscapeExit, setLandscapeExit] = useState(false);
  const [isDesktopLg, setIsDesktopLg] = useState(() => {
    try { return window.matchMedia("(min-width: 1024px)").matches; } catch { return false; }
  });
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const mqLand = window.matchMedia("(max-height: 500px) and (max-width: 1023px)");
    const mqLg = window.matchMedia("(min-width: 1024px)");
    const sync = () => {
      setIsMobileLandscape(mqLand.matches);
      if (!mqLand.matches) setLandscapeExit(false);
      setIsDesktopLg(mqLg.matches);
    };
    sync();
    mqLand.addEventListener?.("change", sync);
    mqLg.addEventListener?.("change", sync);
    window.addEventListener("resize", sync);
    return () => {
      mqLand.removeEventListener?.("change", sync);
      mqLg.removeEventListener?.("change", sync);
      window.removeEventListener("resize", sync);
    };
  }, []);
  const landscapeHudActive = isMobileLandscape && !landscapeExit;

  const [customCars, setCustomCars] = useState(loadCustomCars);
  const [carModalOpen, setCarModalOpen] = useState(false);
  const [editingCar, setEditingCar] = useState(null);
  const [vehicle, setVehicle] = useState("generic");
  const [chartPaused, setChartPaused] = useState(false);
  const [customOpen, setCustomOpen] = useState(false);
  const [customKeys, setCustomKeys] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("obd_custom_chart_keys") || "null");
      return Array.isArray(saved) && saved.length > 0 ? saved : ["o2_b1s1", "o2_b1s2", "stft", "ltft"];
    } catch {
      return ["o2_b1s1", "o2_b1s2", "stft", "ltft"];
    }
  });
  const [customNorm, setCustomNorm] = useState(() => {
    try { return localStorage.getItem("obd_custom_chart_norm") === "1"; } catch { return false; }
  });
  const [rightTab, setRightTab] = useState("pids");
  const [showUnsupported, setShowUnsupported] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [shareToast, setShareToast] = useState("");
  const [ecuWriteUnlocked, setEcuWriteUnlocked] = useState(false);
  const [mobileTab, setMobileTab] = useState("live");
  const [liveSubTab, setLiveSubTab] = useState("overview");
  const [recording, setRecording] = useState(() => {
    try { return localStorage.getItem("obd2_recording_v1") !== "0"; } catch { return true; }
  });
  const toggleRecording = () => setRecording((prev) => {
    const next = !prev;
    try { localStorage.setItem("obd2_recording_v1", next ? "1" : "0"); } catch {}
    return next;
  });
  const [driveStoryModal, setDriveStoryModal] = useState(null);

  const activeKeys = useMemo(() => {
    if (recording) return null;
    if (isDesktopLg && mobileTab === "live") return null;
    if (landscapeHudActive || (mobileTab === "live" && liveSubTab === "overview")) {
      return [
        "rpm",
        "speed",
        "map_kpa",
        "baro_kpa",
        "coolant_temp",
        "intake_temp",
        "maf_gps",
        "ctrl_mod_v",
        "battery_v",
      ];
    }
    if (mobileTab === "live" && liveSubTab === "charts") {
      if (customOpen && customKeys.length > 0) {
        return Array.from(new Set([...customKeys, "rpm", "speed", "map_kpa", "baro_kpa", "maf_gps", "intake_temp"]));
      }
      const allChartKeys = Object.values(CHART_GROUPS).flatMap((g) => g.series.map((s) => s.key));
      return Array.from(new Set([...allChartKeys, "baro_kpa", "maf_gps"]));
    }
    if (mobileTab === "live" && liveSubTab === "mechanic") {
      return null;
    }
    if (mobileTab === "passport") {
      return [
        "coolant_temp",
        "fuel_status",
        "cat_temp_b1s1",
        "stft",
        "ltft",
        "o2_b1s1",
        "o2_b1s1_wb_lambda",
        "o2_b1s2",
        "ctrl_mod_v",
        "battery_v",
        "run_time_s",
      ];
    }
    return ["rpm", "coolant_temp", "battery_v"];
  }, [recording, isDesktopLg, landscapeHudActive, mobileTab, liveSubTab, customOpen, customKeys]);

  const toastTimerRef = useRef(null);
  const petrolInputRef = useRef(null);
  const profilesRef = useRef({});

  const allProfiles = useMemo(() => {
    const merged = { ...profilesRef.current };
    for (const c of customCars) merged[c.id] = customCarToProfile(c);
    return merged;
  }, [customCars]);

  const obd = useObdConnection({
    vehicle,
    setVehicle,
    allProfiles,
    petrolInputRef,
    setMobileTab,
    setErrorMsg,
    setDriveStoryModal,
    recording,
    activeKeys,
  });

  const mergedProfiles = useMemo(() => {
    const merged = { ...obd.profiles };
    for (const c of customCars) merged[c.id] = customCarToProfile(c);
    return merged;
  }, [obd.profiles, customCars]);

  useEffect(() => {
    profilesRef.current = obd.profiles;
  }, [obd.profiles]);

  const showToast = (msg) => {
    setShareToast(msg);
    clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setShareToast(""), 2500);
  };

  useEffect(() => () => clearTimeout(toastTimerRef.current), []);

  const sess = useSessions({
    connected: obd.status.connected,
    mobileTab,
    onToast: showToast,
    onError: setErrorMsg,
  });

  const lockEcuWrite = () => {
    setEcuWriteUnlocked(false);
    showToast("ECU Write hidden");
  };

  const activeProfile = mergedProfiles[vehicle] || { name: vehicle, has_turbo: true };
  const supportedSet = useMemo(() => new Set(obd.status.supported_pids || []), [obd.status.supported_pids]);

  const visiblePids = useMemo(() => {
    return obd.pidCatalog.filter((p) => {
      if (showUnsupported) return true;
      if (!obd.status.connected) return true;
      if (p.pid === "CALC" || p.pid === "ATRV") return p.key !== "boost_psi" || activeProfile.has_turbo;
      return supportedSet.has(p.pid) || obd.metrics[p.key] != null;
    });
  }, [obd.pidCatalog, showUnsupported, obd.status.connected, supportedSet, obd.metrics, activeProfile.has_turbo]);

  const redFlags = useMemo(() => {
    const metricFlags = (obd.backendAlerts || []).map((a) => ({
      key: a.key || a.pid_key,
      severity: normalizeSeverity(a.severity || a.level || "warn"),
      title: a.title || a.text || a.message || "Alert",
      description: a.description || a.detail || "",
    }));
    return [...metricFlags, ...evaluateDtcFlags(obd.dtcData, activeProfile)];
  }, [obd.backendAlerts, obd.dtcData, activeProfile]);

  const severityMap = useMemo(() => buildSeverityMap(redFlags), [redFlags]);

  const passportVisible = !landscapeHudActive && mobileTab === "passport";
  const healthPassport = useMemo(
    () => (passportVisible
      ? evaluateHealthPassport({
          status: obd.status,
          metrics: obd.metrics,
          dtcData: obd.dtcData,
          mode06Data: obd.mode06Data,
          profile: activeProfile,
        })
      : null),
    [passportVisible, obd.status, obd.metrics, obd.dtcData, obd.mode06Data, activeProfile]
  );

  const saveCarForm = (nextCar) => {
    const isEdit = Boolean(editingCar);
    const updated = isEdit ? customCars.map((c) => (c.id === nextCar.id ? nextCar : c)) : [...customCars, nextCar];
    setCustomCars(updated);
    saveCustomCars(updated);
    setVehicle(nextCar.id);
    setCarModalOpen(false);
    showToast(isEdit ? "Custom car updated" : "Custom car added");
  };

  const deleteCustomCar = (id) => {
    const updated = customCars.filter((c) => c.id !== id);
    setCustomCars(updated);
    saveCustomCars(updated);
    if (vehicle === id) setVehicle(Object.keys(obd.profiles)[0] || "generic");
    showToast("Custom car removed");
  };

  const shareSnapshot = () => buildAndShareSnapshot({
    vehicle,
    activeProfile,
    status: obd.status,
    pidCatalog: obd.pidCatalog,
    metrics: obd.metrics,
    stats: obd.stats,
    dtcData: obd.dtcData,
    mode06Data: obd.mode06Data,
    onToast: showToast,
    onError: setErrorMsg,
  });

  const toggleCustomKey = (k) => {
    setCustomKeys((prev) => {
      const next = prev.includes(k) ? prev.filter((x) => x !== k) : [...prev, k];
      try { localStorage.setItem("obd_custom_chart_keys", JSON.stringify(next)); } catch {}
      return next;
    });
  };

  const toggleCustomNorm = () => {
    setCustomNorm((prev) => {
      const next = !prev;
      try { localStorage.setItem("obd_custom_chart_norm", next ? "1" : "0"); } catch {}
      return next;
    });
  };

  const hasFaultBanner =
    redFlags.some((f) => normalizeSeverity(f.severity) === "error") ||
    obd.dtcData?.mil_on ||
    (obd.dtcData?.dtcs?.length || 0) > 0 ||
    (obd.dtcData?.permanent_dtcs?.length || 0) > 0;

  return (
    <div className="max-w-7xl mx-auto lg:px-6 space-y-3 md:space-y-4">
      <HeaderBar
        isMobileLandscape={landscapeHudActive}
        status={obd.status}
        activeProfile={activeProfile}
        metrics={obd.metrics}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === "light" ? "amoled" : "light"))}
        onShareSnapshot={shareSnapshot}
      />

      <main className={`px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] lg:px-0 ${landscapeHudActive ? "pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]" : "pb-[calc(5.25rem+env(safe-area-inset-bottom))]"} lg:pb-6 space-y-3 md:space-y-4`}>
        <nav
          aria-label="Primary sections"
          role="tablist"
          className="hidden lg:flex items-center gap-1 bg-panel border border-borderc rounded-xl p-1"
        >
          {[
            { id: "live", label: "Live", badge: redFlags.length + obd.anomalies.length },
            { id: "passport", label: "Passport", badge: 0 },
            { id: "trips", label: "Trips", badge: 0 },
            { id: "garage", label: "Garage", badge: 0 },
          ].map((tab) => {
            const active = mobileTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                aria-selected={active}
                onClick={() => setMobileTab(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold transition ${
                  active
                    ? "bg-sky-700 text-white"
                    : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                }`}
              >
                <span>{tab.label}</span>
                {tab.badge > 0 && (
                  <span className="px-1.5 min-w-[18px] h-[18px] rounded-full bg-rose-600 text-white text-[10px] font-bold inline-flex items-center justify-center">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        {errorMsg && (
          <div role="alert" className="bg-rose-950/60 border border-rose-700/60 text-rose-200 px-3 py-2 rounded-xl text-xs md:text-sm flex justify-between items-start gap-2">
            <span className="min-w-0 break-words">{errorMsg}</span>
            <button onClick={() => setErrorMsg("")} aria-label="Dismiss error" className="shrink-0 text-xs underline px-2 py-0.5 rounded">Dismiss</button>
          </div>
        )}

        {shareToast && (
          <div role="status" aria-live="polite" className="bg-emerald-950/70 border border-emerald-700/60 text-emerald-200 px-3 py-2 rounded-xl text-xs md:text-sm break-words">
            {shareToast}
          </div>
        )}

        {hasFaultBanner && (() => {
          const firstErr = redFlags.find((f) => normalizeSeverity(f.severity) === "error");
          const dtcCount = (obd.dtcData?.dtcs?.length || 0) + (obd.dtcData?.permanent_dtcs?.length || 0);
          return (
            <div role="alert" className="bg-rose-950/80 border border-rose-600/80 text-rose-100 px-3 py-2 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="w-2 h-2 rounded-full bg-rose-400 animate-pulse flex-shrink-0" />
                <span className="font-semibold truncate">
                  {firstErr ? firstErr.title : (obd.dtcData?.mil_on ? "Check Engine Light (MIL) ON" : `${dtcCount} Active Fault Code(s)`)}
                </span>
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  onClick={() => { setMobileTab("live"); setLiveSubTab("mechanic"); setRightTab("anomalies"); }}
                  className="px-2.5 py-1 rounded-md bg-rose-900/80 hover:bg-rose-800 border border-rose-600/70 text-[11px] font-medium"
                >
                  Debug Alerts
                </button>
                <button
                  onClick={() => setMobileTab("passport")}
                  className="px-2.5 py-1 rounded-md bg-rose-900/80 hover:bg-rose-800 border border-rose-600/70 text-[11px] font-medium"
                >
                  Passport
                </button>
              </div>
            </div>
          );
        })()}

        <GaragePanel
          isMobileLandscape={landscapeHudActive}
          mobileTab={mobileTab}
          vehicle={vehicle}
          allProfiles={mergedProfiles}
          activeProfile={activeProfile}
          status={obd.status}
          connecting={obd.connecting}
          scanning={obd.scanning}
          scanNote={obd.scanNote}
          devices={obd.devices}
          selectedDevice={obd.selectedDevice}
          adapterTest={obd.adapterTest}
          petrolPrice={obd.petrolPrice}
          petrolInputRef={petrolInputRef}
          recording={recording}
          ecuWriteOpen={ecuWriteUnlocked}
          onToggleEcuWrite={() => setEcuWriteUnlocked((v) => !v)}
          onToggleRecording={toggleRecording}
          onSelectVehicle={setVehicle}
          onOpenAddCar={() => { setEditingCar(null); setCarModalOpen(true); }}
          onOpenEditCar={(car) => { setEditingCar(car); setCarModalOpen(true); }}
          onDeleteCustomCar={deleteCustomCar}
          onSelectDevice={obd.setSelectedDevice}
          onScanDevices={obd.scanDevices}
          onConnectSelected={obd.connectSelected}
          onDisconnect={obd.disconnect}
          onTestAdapter={obd.testAdapter}
          onCloseAdapterTest={() => obd.setAdapterTest({ running: false, results: null, error: null })}
          onPetrolPriceChange={obd.setPetrolPrice}
          onUpdatePetrolPrice={obd.updatePetrolPrice}
        />

        <LiveView
          isMobileLandscape={landscapeHudActive}
          mobileTab={mobileTab}
          liveSubTab={liveSubTab}
          onSelectLiveSubTab={setLiveSubTab}
          onExitLandscapeToGarage={() => { setLandscapeExit(true); setMobileTab("garage"); }}
          onExitLandscapeToCharts={() => { setLandscapeExit(true); setMobileTab("live"); setLiveSubTab("charts"); }}
          onToggleTheme={() => setTheme((t) => (t === "light" ? "amoled" : "light"))}
          status={obd.status}
          activeProfile={activeProfile}
          metrics={obd.metrics}
          stats={obd.stats}
          confirmedPetrolPrice={obd.confirmedPetrolPrice}
          driveScore={obd.driveScore}
          perfTimer={obd.perfTimer}
          redFlags={redFlags}
          anomalies={obd.anomalies}
          history={obd.history}
          chartPaused={chartPaused}
          onToggleChartPaused={() => setChartPaused((p) => !p)}
          customOpen={customOpen}
          onToggleCustomOpen={() => setCustomOpen((o) => !o)}
          customKeys={customKeys}
          onToggleCustomKey={toggleCustomKey}
          customNorm={customNorm}
          onToggleCustomNorm={toggleCustomNorm}
          pidCatalog={obd.pidCatalog}
          theme={theme}
          rightTab={rightTab}
          onSelectRightTab={setRightTab}
          visiblePids={visiblePids}
          showUnsupported={showUnsupported}
          onToggleShowUnsupported={setShowUnsupported}
          severityMap={severityMap}
          rawCmd={obd.rawCmd}
          rawLog={obd.rawLog}
          onRawCmdChange={obd.setRawCmd}
          onSendRaw={obd.sendRaw}
          onResetTrip={obd.resetTrip}
          onResetPeaks={obd.resetPeaks}
          onResetPerfRun={obd.resetPerfRun}
        />

        <PassportView
          isMobileLandscape={landscapeHudActive}
          mobileTab={mobileTab}
          healthPassport={healthPassport}
          status={obd.status}
          dtcData={obd.dtcData}
          dtcHistory={obd.dtcHistory}
          mode06Data={obd.mode06Data}
          loadingMode06={obd.loadingMode06}
          onShareSnapshot={shareSnapshot}
          onReadDTCs={obd.readDTCs}
          onReadMode06={obd.readMode06}
        />

        <TripsView
          isMobileLandscape={landscapeHudActive}
          mobileTab={mobileTab}
          sessions={sess.sessions}
          sessionsLoading={sess.sessionsLoading}
          sessionsError={sess.sessionsError}
          pendingDeleteId={sess.pendingDeleteId}
          onRefresh={sess.fetchSessions}
          onDismissError={() => sess.setSessionsError(null)}
          onOpenStory={setDriveStoryModal}
          onExportSession={sess.exportSession}
          onSetPendingDelete={sess.setPendingDeleteId}
          onDeleteSession={sess.deleteSession}
        />

        <EcuWriteSection
          unlocked={ecuWriteUnlocked}
          connected={obd.status.connected}
          isMobileLandscape={landscapeHudActive}
          mobileTab={mobileTab}
          onClearDTCs={obd.clearDTCs}
          onLock={lockEcuWrite}
          onError={setErrorMsg}
        />
      </main>

      <CarBuilderModal
        open={carModalOpen}
        editingCar={editingCar}
        onClose={() => setCarModalOpen(false)}
        onSave={saveCarForm}
      />

      <DriveStoryModal
        story={driveStoryModal}
        onClose={() => setDriveStoryModal(null)}
        onDone={() => { setDriveStoryModal(null); setMobileTab("trips"); }}
      />

      <MobileTabBar
        isMobileLandscape={landscapeHudActive}
        mobileTab={mobileTab}
        badgeCount={redFlags.length + obd.anomalies.length}
        onSelectTab={setMobileTab}
      />

      {isMobileLandscape && landscapeExit && (
        <button
          onClick={() => setLandscapeExit(false)}
          className="landscape-compact-tab fixed bottom-16 right-2 z-40 px-3 py-1 rounded-full text-[11px] font-semibold bg-sky-700 hover:bg-sky-600 text-white border border-sky-500 shadow-lg"
        >
          HUD
        </button>
      )}
    </div>
  );
}
