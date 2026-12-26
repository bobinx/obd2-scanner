import { useObdSocket } from "./useObdSocket.js";

const { useState, useEffect, useRef } = React;

export function useObdConnection({
  vehicle,
  setVehicle,
  allProfiles,
  petrolInputRef,
  setMobileTab,
  setErrorMsg,
  setDriveStoryModal,
  recording,
  activeKeys,
}) {
  const sock = useObdSocket({
    vehicle,
    setVehicle,
    allProfiles,
    petrolInputRef,
    setErrorMsg,
    setDriveStoryModal,
  });

  const [devices, setDevices] = useState([]);
  const [selectedDevice, setSelectedDevice] = useState("");
  const [scanning, setScanning] = useState(false);
  const [scanNote, setScanNote] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [rawCmd, setRawCmd] = useState("");
  const [rawLog, setRawLog] = useState([]);
  const [consoleError, setConsoleError] = useState("");
  const [loadingDtcs, setLoadingDtcs] = useState(false);
  const [mode06Data, setMode06Data] = useState(null);
  const [loadingMode06, setLoadingMode06] = useState(false);
  const loadingDtcsRef = useRef(false);
  const loadingMode06Ref = useRef(false);
  const [adapterTest, setAdapterTest] = useState({ running: false, results: null, error: null });

  const scanDevices = async () => {
    setScanning(true);
    setErrorMsg("");
    setScanNote("");
    try {
      const res = await fetch("/api/devices?scan_ble=true");
      const data = await res.json();
      const all = [...(data.ble || []), ...(data.serial || [])];
      setDevices(all);
      const obdDev = all.find((d) => d.likely_obd);
      setSelectedDevice(obdDev ? JSON.stringify({ mode: obdDev.mode, address: obdDev.address }) : "");
      setScanNote(data.ble_error ? "BLE scan note: " + data.ble_error : "");
    } catch (e) {
      setErrorMsg("Scan failed: " + e.message);
    } finally {
      setScanning(false);
    }
  };

  useEffect(() => { scanDevices(); }, []);

  const activeKeysKey = activeKeys ? activeKeys.join(",") : "";
  useEffect(() => {
    if (!sock.status.connected) return;
    fetch("/api/polling", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        recording,
        active_keys: recording ? null : activeKeys,
      }),
    }).catch(() => {});
  }, [sock.status.connected, recording, activeKeysKey]);

  const doConnect = async (payload) => {
    setErrorMsg("");
    setConnecting(true);
    try {
      const res = await fetch("/api/connect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Connection failed");
      sock.setMetrics({});
      sock.setStatus(data);
      sock.setDtcData(null);
      sock.setStats({});
      sock.setHistory({ labels: [] });
      sock.setAnomalies([]);
      sock.anomalyCooldownRef.current = {};
      setConsoleError("");
      setMode06Data(null);
      sock.setBackendAlerts([]);
      sock.resetDriveScoreState();
      sock.resetPerfRun();
      setMobileTab("live");
    } catch (e) {
      setErrorMsg("Connection error: " + e.message);
    } finally {
      setConnecting(false);
    }
  };

  const buildConnectPayload = (base) => {
    const prof = allProfiles[vehicle];
    const pollCfg = {
      recording,
      active_keys: recording ? null : activeKeys,
    };
    if (prof?.isCustom) {
      return {
        ...base,
        ...pollCfg,
        vehicle,
        custom_profile: {
          name: prof.name,
          displacement_l: prof.displacement_l,
          has_turbo: prof.has_turbo,
          redline_rpm: prof.redline_rpm,
          specs: { cylinders: prof.specs.cylinders, fuel: prof.specs.fuel, max_boost_psi: prof.specs.max_boost_psi },
        },
      };
    }
    return { ...base, ...pollCfg, vehicle };
  };

  const connectSelected = () => {
    if (!selectedDevice) return setErrorMsg("Select an adapter first.");
    const { mode, address } = JSON.parse(selectedDevice);
    doConnect(buildConnectPayload({ mode, address, baudrate: 38400 }));
  };

  const disconnect = async () => {
    try {
      const res = await fetch("/api/disconnect", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Disconnect failed");
      sock.setStatus(data);
      sock.setMetrics({});
      sock.setDtcData(null);
      setConsoleError("");
      setMode06Data(null);
      sock.setBackendAlerts([]);
    } catch (e) {
      setErrorMsg("Disconnect error: " + e.message);
    }
  };

  const readDTCs = async () => {
    if (loadingDtcsRef.current) return false;
    loadingDtcsRef.current = true;
    setErrorMsg("");
    setLoadingDtcs(true);
    try {
      const res = await fetch("/api/dtcs");
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Failed to read DTCs");
      sock.applyDtcSnapshot(d, vehicle);
      return true;
    } catch (e) {
      setErrorMsg(e.message);
      return false;
    } finally {
      loadingDtcsRef.current = false;
      setLoadingDtcs(false);
    }
  };

  const clearDTCs = async () => {
    try {
      const res = await fetch("/api/dtcs/clear", { method: "POST" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to clear DTCs");
      await readDTCs();
      return true;
    } catch (e) {
      setErrorMsg(e.message);
      return false;
    }
  };

  const readMode06 = async ({ preserveError = false } = {}) => {
    if (loadingMode06Ref.current) return false;
    loadingMode06Ref.current = true;
    if (!preserveError) setErrorMsg("");
    setLoadingMode06(true);
    try {
      const res = await fetch("/api/mode06");
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Failed to read Mode 06 tests");
      setMode06Data(d);
      return true;
    } catch (e) {
      setErrorMsg((prev) => (preserveError && prev ? `${prev} · ${e.message}` : e.message));
      return false;
    } finally {
      loadingMode06Ref.current = false;
      setLoadingMode06(false);
    }
  };

  const scanAll = async () => {
    if (loadingDtcsRef.current || loadingMode06Ref.current) return;
    const dtcOk = await readDTCs();
    await readMode06({ preserveError: !dtcOk });
  };

  const clearAnomalies = () => {
    sock.setAnomalies([]);
    sock.anomalyCooldownRef.current = {};
  };

  const clearRawLog = () => {
    setRawLog([]);
    setConsoleError("");
  };

  const sendRaw = async (cmdToSend) => {
    const cmd = (cmdToSend ?? rawCmd).trim().toUpperCase();
    if (!cmd) return;
    const safeAT = new Set(["ATRV", "ATDP", "ATDPN", "ATI", "AT@1", "AT@2"]);
    const safeHex = /^(03|07|0A|(01|02|03|06|07|09|0A|21|22)[0-9A-F]{2,8})$/.test(cmd);
    if (!safeAT.has(cmd) && !safeHex) {
      setConsoleError("Console is strict read-only. Allowed: modes 01/02/03/06/07/09/0A/21/22 or read-only AT info (ATRV, ATDP, ATI).");
      return;
    }
    setConsoleError("");
    try {
      const res = await fetch("/api/raw", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cmd }),
      });
      const d = await res.json();
      if (!res.ok) throw new Error(d.detail || "Command failed");
      setRawLog((prev) => [{ ts: new Date().toLocaleTimeString(), ...d }, ...prev].slice(0, 40));
    } catch (e) {
      setRawLog((prev) => [{ ts: new Date().toLocaleTimeString(), cmd, response: "ERR: " + e.message, ms: 0 }, ...prev]);
    }
  };

  const testAdapter = async () => {
    if (!sock.status.connected) return;
    setAdapterTest({ running: true, results: null, error: null });
    const out = [];
    try {
      for (const cmd of ["ATI", "ATDP", "0100"]) {
        const res = await fetch("/api/raw", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cmd }),
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || `${cmd} failed`);
        out.push(d);
      }
      setAdapterTest({ running: false, results: out, error: null });
    } catch (e) {
      setAdapterTest({ running: false, results: out.length ? out : null, error: e.message || "Adapter test failed" });
    }
  };

  const updatePetrolPrice = async (val) => {
    const trimmed = String(val ?? "").trim();
    const num = parseFloat(trimmed);
    if (trimmed === "" || !Number.isFinite(num) || num <= 0) {
      sock.setPetrolPrice(sock.confirmedPetrolPrice);
      return;
    }
    sock.setPetrolPrice(num);
    try {
      const res = await fetch("/api/fuel_config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ petrol_price_inr: num }),
      });
      if (!res.ok) throw new Error("Failed to update petrol price");
      const d = await res.json();
      if (d.petrol_price_inr != null) {
        sock.setConfirmedPetrolPrice(d.petrol_price_inr);
        sock.setPetrolPrice(d.petrol_price_inr);
      }
    } catch (e) {
      setErrorMsg(e.message);
      sock.setPetrolPrice(sock.confirmedPetrolPrice);
    }
  };

  const resetTrip = async () => {
    try {
      const res = await fetch("/api/trip/reset", { method: "POST" });
      if (!res.ok) throw new Error("Failed to reset trip");
      sock.setMetrics((prev) => ({ ...prev, trip_km: 0, trip_fuel_l: 0, trip_avg_kml: 0, trip_cost_inr: 0 }));
      sock.resetDriveScoreState();
    } catch (e) {
      setErrorMsg(e.message);
    }
  };

  const resetPeaks = () => {
    sock.setStats({});
    sock.setHistory({ labels: [] });
    sock.setAnomalies([]);
    sock.anomalyCooldownRef.current = {};
    sock.setBackendAlerts([]);
    sock.resetDriveScoreState();
  };

  return {
    profiles: sock.profiles,
    pidCatalog: sock.pidCatalog,
    devices,
    selectedDevice,
    setSelectedDevice,
    scanning,
    scanNote,
    connecting,
    status: sock.status,
    metrics: sock.metrics,
    stats: sock.stats,
    history: sock.history,
    dtcData: sock.dtcData,
    dtcHistory: sock.dtcHistory,
    anomalies: sock.anomalies,
    rawCmd,
    setRawCmd,
    rawLog,
    consoleError,
    setConsoleError,
    clearAnomalies,
    clearRawLog,
    petrolPrice: sock.petrolPrice,
    setPetrolPrice: sock.setPetrolPrice,
    confirmedPetrolPrice: sock.confirmedPetrolPrice,
    loadingDtcs,
    mode06Data,
    loadingMode06,
    backendAlerts: sock.backendAlerts,
    adapterTest,
    setAdapterTest,
    driveScore: sock.driveScore,
    perfTimer: sock.perfTimer,
    scanDevices,
    connectSelected,
    disconnect,
    readDTCs,
    clearDTCs,
    readMode06,
    scanAll,
    sendRaw,
    testAdapter,
    updatePetrolPrice,
    resetTrip,
    resetPeaks,
    resetPerfRun: sock.resetPerfRun,
  };
}
