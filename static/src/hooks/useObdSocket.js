import { MAX_CHART_WINDOW_SEC, MAX_HISTORY_POINTS, EXTRA_PIDS, CUMULATIVE_STATS_KEYS, normalizeSeverity } from "../domain/constants.js";
import { INITIAL_DRIVE_SCORE, INITIAL_PREV_DRIVE, INITIAL_PERF_TIMER, stepDriveScore, stepPerfTimer } from "../domain/driveMetrics.js";

const { useState, useEffect, useRef } = React;

export function useObdSocket({
  vehicle,
  setVehicle,
  allProfiles,
  petrolInputRef,
  setErrorMsg,
  setDriveStoryModal,
  recordHistory = true,
}) {
  const [profiles, setProfiles] = useState({});
  const [pidCatalog, setPidCatalog] = useState([]);
  const [status, setStatus] = useState({ connected: false, mode: "disconnected" });
  const [metrics, setMetrics] = useState({});
  const [stats, setStats] = useState({});
  const [history, setHistory] = useState({ labels: [] });
  const [dtcData, setDtcData] = useState(null);
  const [anomalies, setAnomalies] = useState([]);
  const [petrolPrice, setPetrolPrice] = useState(115);
  const [confirmedPetrolPrice, setConfirmedPetrolPrice] = useState(115);
  const [backendAlerts, setBackendAlerts] = useState([]);
  const [dtcHistory, setDtcHistory] = useState(() => {
    try { return JSON.parse(localStorage.getItem("obd_dtc_history") || "[]"); } catch { return []; }
  });
  const [driveScore, setDriveScore] = useState(INITIAL_DRIVE_SCORE);
  const [perfTimer, setPerfTimer] = useState(INITIAL_PERF_TIMER);

  const prevDriveRef = useRef({ ...INITIAL_PREV_DRIVE });
  const anomalyCooldownRef = useRef({});
  const profilesRef = useRef({});
  const vehicleRef = useRef(vehicle);
  const recordHistoryRef = useRef(recordHistory);
  const prevConnectedRef = useRef(false);
  const liveDriveRef = useRef({
    startedAt: null, sampleCount: 0, tripKm: 0, tripCostInr: 0, tripAvgKml: null, driveScore: 100, vehicleName: "",
  });

  useEffect(() => { profilesRef.current = allProfiles; }, [allProfiles]);
  useEffect(() => { vehicleRef.current = vehicle; }, [vehicle]);
  useEffect(() => { recordHistoryRef.current = recordHistory; }, [recordHistory]);

  const resetDriveScoreState = () => {
    setDriveScore(INITIAL_DRIVE_SCORE);
    prevDriveRef.current = { ...INITIAL_PREV_DRIVE };
  };
  const resetPerfRun = () => setPerfTimer(INITIAL_PERF_TIMER);

  const addAnomaly = (level, text, ruleId) => {
    const normLevel = normalizeSeverity(level);
    const now = Date.now();
    const key = ruleId || text;
    if (now - (anomalyCooldownRef.current[key] || 0) < 15000) return;
    anomalyCooldownRef.current[key] = now;
    setAnomalies((prev) => [{ ts: new Date().toLocaleTimeString(), level: normLevel, text }, ...prev].slice(0, 50));
  };

  const applyDtcSnapshot = (d, vehicleId) => {
    setDtcData(d);
    const allCodes = [...(d.dtcs || []), ...(d.pending_dtcs || []), ...(d.permanent_dtcs || [])];
    if (allCodes.length > 0) {
      const entry = {
        ts: new Date().toLocaleString(),
        vehicle: vehicleId,
        codes: [...new Set(allCodes)],
        dist: d.dist_since_clear_km ?? null,
      };
      setDtcHistory((prev) => {
        const next = [entry, ...prev].slice(0, 20);
        try { localStorage.setItem("obd_dtc_history", JSON.stringify(next)); } catch {}
        return next;
      });
    }
  };

  useEffect(() => {
    if (status.connected) {
      if (!prevConnectedRef.current) {
        liveDriveRef.current = {
          startedAt: Date.now(), sampleCount: 0, tripKm: 0, tripCostInr: 0, tripAvgKml: null,
          driveScore: 100, vehicleName: allProfiles[vehicle]?.name || vehicle,
        };
      }
      liveDriveRef.current.sampleCount = Math.max(liveDriveRef.current.sampleCount, history.labels?.length || 0);
      if (metrics.trip_km != null) liveDriveRef.current.tripKm = metrics.trip_km;
      if (metrics.trip_cost_inr != null) liveDriveRef.current.tripCostInr = metrics.trip_cost_inr;
      if (metrics.trip_avg_kml != null) liveDriveRef.current.tripAvgKml = metrics.trip_avg_kml;
      liveDriveRef.current.driveScore = driveScore.score;
      liveDriveRef.current.vehicleName = allProfiles[vehicle]?.name || vehicle;
    } else if (prevConnectedRef.current) {
      const snap = { ...liveDriveRef.current };
      if (snap.sampleCount > 0) {
        const durationS = snap.startedAt ? Math.max(1, Math.round((Date.now() - snap.startedAt) / 1000)) : 0;
        setDriveStoryModal({
          vehicleName: snap.vehicleName || "Vehicle",
          durationS,
          sampleCount: snap.sampleCount,
          tripKm: snap.tripKm,
          tripCostInr: snap.tripCostInr,
          tripAvgKml: snap.tripAvgKml,
          driveScore: snap.driveScore,
        });
      }
    }
    prevConnectedRef.current = Boolean(status.connected);
  }, [status.connected, metrics.trip_km, metrics.trip_cost_inr, metrics.trip_avg_kml, driveScore.score, history.labels, vehicle, allProfiles]);

  useEffect(() => {
    fetch("/api/vehicles")
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load vehicles (${r.status})`);
        return r.json();
      })
      .then((d) => {
        const profs = d.profiles || {};
        profilesRef.current = profs;
        setProfiles(profs);
        const basePids = d.pids || [];
        const existingKeys = new Set(basePids.map((p) => p.key));
        setPidCatalog([...basePids, ...EXTRA_PIDS.filter((p) => !existingKeys.has(p.key))]);
      })
      .catch((e) => setErrorMsg(e.message));

    let ws;
    let retry;
    let closed = false;
    const connectWS = () => {
      if (closed) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      ws = new WebSocket(`${proto}://${location.host}/ws/live`);
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.status) {
          setStatus(msg.status);
          if (msg.status.connected) {
            if (msg.status.vehicle) {
              vehicleRef.current = msg.status.vehicle;
              setVehicle(msg.status.vehicle);
            }
            if (msg.status.petrol_price_inr != null) {
              setConfirmedPetrolPrice(msg.status.petrol_price_inr);
              if (document.activeElement !== petrolInputRef.current) setPetrolPrice(msg.status.petrol_price_inr);
            }
          }
        }
        if (msg.type === "error") {
          setErrorMsg(msg.message);
          addAnomaly("error", msg.message, "ws_error");
        }
        if (msg.type === "dtcs" && msg.data) {
          applyDtcSnapshot(msg.data, msg.status?.vehicle || vehicleRef.current);
        }
        if (msg.type === "telemetry" && msg.metrics) {
          const m = msg.metrics;
          liveDriveRef.current.sampleCount += 1;
          setMetrics((prev) => ({ ...prev, ...m }));

          setStats((prev) => {
            const next = { ...prev };
            for (const [k, v] of Object.entries(m)) {
              if (typeof v !== "number" || !Number.isFinite(v) || CUMULATIVE_STATS_KEYS.has(k)) continue;
              const cur = next[k] || { min: v, max: v };
              next[k] = { min: Math.min(cur.min, v), max: Math.max(cur.max, v) };
            }
            return next;
          });

          if (recordHistoryRef.current) {
            setHistory((prev) => {
              const nowMs = Date.now();
              const lbl = new Date(nowMs).toLocaleTimeString([], { minute: "2-digit", second: "2-digit" });
              const prevLabels = prev.labels || [];
              const prevTimestamps = prev.timestamps || [];
              const prevLen = prevLabels.length;
              const timestamps = [...prevTimestamps, nowMs];
              const labels = [...prevLabels, lbl];
              const cutoff = nowMs - MAX_CHART_WINDOW_SEC * 1000;
              let start = 0;
              while (start < timestamps.length && timestamps[start] < cutoff) start++;
              if (timestamps.length - start > MAX_HISTORY_POINTS) {
                start = timestamps.length - MAX_HISTORY_POINTS;
              }
              const trim = (arr) => (start > 0 ? arr.slice(start) : arr);
              const align = (existing) => {
                if (!Array.isArray(existing)) return Array(prevLen).fill(null);
                if (existing.length < prevLen) return [...Array(prevLen - existing.length).fill(null), ...existing];
                if (existing.length > prevLen) return existing.slice(existing.length - prevLen);
                return existing;
              };
              const next = {
                ...prev,
                labels: trim(labels),
                timestamps: trim(timestamps),
              };
              const seen = new Set();
              for (const [k, v] of Object.entries(m)) {
                if (typeof v !== "number" || !Number.isFinite(v) || k === "timestamp") continue;
                seen.add(k);
                next[k] = trim([...align(prev[k]), v]);
              }
              for (const k of Object.keys(prev)) {
                if (k === "labels" || k === "timestamps" || seen.has(k)) continue;
                next[k] = trim([...align(prev[k]), null]);
              }
              return next;
            });
          }

          const activeVid = msg.status?.vehicle || vehicleRef.current;
          const profNow = profilesRef.current[activeVid] || {};
          if (Array.isArray(m.alerts)) {
            setBackendAlerts(m.alerts);
            if (!Array.isArray(m.fault_timeline)) {
              for (const a of m.alerts) {
                const id = a.id || a.rule_id || a.title || a.text || a.message;
                addAnomaly(normalizeSeverity(a.severity || a.level || "warn"), a.title || a.text || a.message || "Alert", id);
              }
            }
          } else {
            setBackendAlerts([]);
          }

          if (Array.isArray(m.fault_timeline) && m.fault_timeline.length > 0) {
            setAnomalies((prev) => {
              const seen = new Set(prev.map((x) => x.id || `${x.ts}|${x.text}`));
              const incoming = m.fault_timeline
                .map((e) => {
                  const dedupId = `${e.timestamp}|${e.id || e.title}|${e.event || ""}`;
                  const ts = typeof e.timestamp === "number" && Number.isFinite(e.timestamp)
                    ? new Date(e.timestamp * 1000).toLocaleTimeString()
                    : (e.ts || e.time || "");
                  const baseText = e.text || (e.title ? (e.detail ? `${e.title}: ${e.detail}` : e.title) : (e.message || String(e)));
                  const isResolved = e.event === "resolved";
                  return {
                    id: dedupId,
                    ts,
                    level: isResolved ? "info" : normalizeSeverity(e.severity || e.level || "warn"),
                    text: isResolved ? `[RESOLVED] ${baseText}` : baseText,
                  };
                })
                .filter((e) => {
                  if (seen.has(e.id)) return false;
                  seen.add(e.id);
                  return true;
                });
              incoming.reverse();
              return incoming.length > 0 ? [...incoming, ...prev].slice(0, 50) : prev;
            });
          }

          const nowMs = Date.now();
          setDriveScore((ds) => {
            const res = stepDriveScore(ds, prevDriveRef.current, m, profNow, nowMs);
            prevDriveRef.current = res.prevDriveState;
            return res.changed ? res.driveScore : ds;
          });
          if (m.speed != null) {
            setPerfTimer((pt) => stepPerfTimer(pt, m.speed, nowMs));
          }
        }
      };
      ws.onclose = () => {
        if (!closed) retry = setTimeout(connectWS, 1500);
      };
    };
    connectWS();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, []);

  return {
    profiles, pidCatalog, status, setStatus, metrics, setMetrics,
    stats, setStats, history, setHistory, dtcData, setDtcData,
    dtcHistory, anomalies, setAnomalies, anomalyCooldownRef,
    petrolPrice, setPetrolPrice, confirmedPetrolPrice, setConfirmedPetrolPrice,
    backendAlerts, setBackendAlerts, driveScore, perfTimer,
    applyDtcSnapshot, resetDriveScoreState, resetPerfRun,
  };
}
