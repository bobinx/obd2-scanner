(() => {
  // static/src/domain/constants.js
  var MAX_POINTS = 120;
  var PID_GUIDE = {
    rpm: "Engine speed. Warm idle is 750\u2013950 rpm.",
    speed: "Road speed from VSS/ABS.",
    coolant_temp: "Engine coolant temp. Normal warm is 85\u201398 \xB0C; >103 \xB0C is overheating.",
    throttle: "Throttle plate opening (%). Closed idle is ~12\u201317%.",
    accel_pedal: "Driver pedal sensor (%).",
    engine_load: "Calculated air/torque load (%). Idle is ~12\u201328%.",
    intake_temp: "Air temp entering intake. High >65 \xB0C means heat soak.",
    map_kpa: "Manifold pressure. Idle vacuum ~25\u201335 kPa; >baro means turbo boost.",
    baro_kpa: "Local atmospheric pressure (~92 kPa in Bengaluru, ~101 kPa sea level).",
    maf_gps: "Measured intake air mass flow (g/s).",
    rail_pressure_kpa: "GDI high-pressure fuel rail (~7,500\u20139,500 kPa at idle).",
    timing_adv: "Ignition spark advance before TDC (\xB0).",
    stft: "Short-term fuel correction. Healthy is within \xB15%.",
    ltft: "Long-term learned fuel correction. >\xB110% flags lean/rich mixture.",
    o2_b1s1: "Upstream O2 sensor (pre-cat). Should oscillate 0.1\u20130.85 V in closed loop.",
    o2_b1s1_wb_lambda: "Wideband upstream O2 equivalence ratio (0124/0134). ~1.000 at stoich; <1.000 rich under boost.",
    o2_b1s1_wb_v: "Wideband upstream O2 sensor voltage (0124).",
    o2_b1s1_wb_ma: "Wideband upstream O2 pump current (0134, mA). ~0 mA at stoich; negative rich, positive lean.",
    o2_b1s2: "Post-cat O2 sensor. Steady ~0.6\u20130.7 V means cat is working; 1.275 V = no signal.",
    abs_load_pct: "Absolute engine load (0143, %). Can exceed 100% under turbo boost.",
    rel_throttle_pct: "Relative throttle position above closed-stop (0145, %). ~0\u20135% at idle.",
    equiv_ratio: "Commanded lambda (1.0 = stoich 14.7:1, <1.0 = rich under boost).",
    cat_temp_b1s1: "Catalytic converter temp. Needs >350 \xB0C to light off for PUC.",
    ambient_temp: "Outside air temperature.",
    oil_temp: "Engine oil temperature.",
    fuel_status: "Fuel system loop status (Open loop vs Closed loop O2 feedback).",
    fuel_level_pct: "Fuel tank level from ECU (012F, %). Some ECUs do not expose this PID.",
    ctrl_mod_v: "ECU control module supply voltage (0142); running ~13.5\u201314.5 V.",
    run_time_s: "Seconds since engine started.",
    mil_dist_km: "Distance driven with Check Engine Light on.",
    warmups_since_clear: "Warm-up cycles since fault codes were last cleared.",
    dist_since_clear_km: "Distance driven since fault codes were last cleared.",
    boost_psi: "Turbo boost above atmospheric pressure (MAP minus Baro).",
    battery_v: "Charging voltage. Engine off ~12.4 V; running ~13.5\u201314.5 V.",
    fuel_lph: "Estimated fuel burn rate (L/h).",
    inst_kml: "Instantaneous fuel economy (km/L).",
    trip_km: "Distance covered in this session.",
    trip_fuel_l: "Fuel consumed in this session.",
    trip_avg_kml: "Session average fuel economy (km/L).",
    trip_cost_inr: "Estimated fuel spend in \u20B9 for this session."
  };
  function normalizeSeverity(sev) {
    const s = String(sev || "warn").toLowerCase();
    if (s === "critical" || s === "error") return "error";
    if (s === "info") return "info";
    return "warn";
  }
  var SEVERITY_STYLES = {
    error: "bg-rose-950/50 border-rose-700/70 text-rose-100",
    warn: "bg-amber-950/40 border-amber-800/60 text-amber-100",
    info: "bg-sky-950/40 border-sky-800/60 text-sky-100"
  };
  var EXTRA_PIDS = [
    {
      pid: "0103",
      key: "fuel_status",
      label: "Fuel System Status",
      unit: ""
    },
    {
      pid: "0124",
      key: "o2_b1s1_wb_lambda",
      label: "O2 B1S1 (\u03BB)",
      unit: "\u03BB"
    },
    {
      pid: "0124",
      key: "o2_b1s1_wb_v",
      label: "O2 B1S1 WB (V)",
      unit: "V"
    },
    {
      pid: "012F",
      key: "fuel_level_pct",
      label: "Fuel Level",
      unit: "%"
    },
    {
      pid: "0134",
      key: "o2_b1s1_wb_ma",
      label: "O2 B1S1 WB (mA)",
      unit: "mA"
    },
    {
      pid: "0142",
      key: "ctrl_mod_v",
      label: "Control Module Voltage",
      unit: "V"
    },
    {
      pid: "0143",
      key: "abs_load_pct",
      label: "Absolute Load",
      unit: "%"
    },
    {
      pid: "0145",
      key: "rel_throttle_pct",
      label: "Relative Throttle",
      unit: "%"
    },
    {
      pid: "0151",
      key: "fuel_type",
      label: "Fuel Type",
      unit: ""
    }
  ];
  var CUMULATIVE_STATS_KEYS = /* @__PURE__ */ new Set([
    "timestamp",
    "run_time_s",
    "mil_dist_km",
    "warmups_since_clear",
    "dist_since_clear_km",
    "trip_km",
    "trip_fuel_l",
    "trip_cost_inr"
  ]);
  function formatPidValue(key, val) {
    if (val == null) return "--";
    if (typeof val === "string") return val;
    if (typeof val !== "number" || !Number.isFinite(val)) return "--";
    if ([
      "rpm",
      "speed",
      "coolant_temp",
      "intake_temp",
      "ambient_temp",
      "oil_temp",
      "map_kpa",
      "baro_kpa",
      "rail_pressure_kpa",
      "run_time_s",
      "mil_dist_km",
      "warmups_since_clear",
      "dist_since_clear_km"
    ].includes(key)) {
      return String(Math.round(val));
    }
    if ([
      "o2_b1s1",
      "o2_b1s2",
      "o2_b1s1_wb_lambda",
      "o2_b1s1_wb_v",
      "equiv_ratio"
    ].includes(key)) return Number(val).toFixed(3);
    if ([
      "fuel_lph",
      "trip_km",
      "trip_cost_inr"
    ].includes(key)) return Number(val).toFixed(2);
    if (key === "trip_fuel_l") return Number(val).toFixed(3);
    return Number(val).toFixed(1);
  }
  function getPidGuide(key, profile) {
    const sp = profile?.specs || {};
    if (key === "rpm" && sp.idle_rpm_min && sp.idle_rpm_max) {
      return `Engine speed. Warm idle ${sp.idle_rpm_min}\u2013${sp.idle_rpm_max} rpm; redline ${profile.redline_rpm || 6e3} rpm.`;
    }
    if (key === "coolant_temp" && sp.coolant_max) {
      return `Engine coolant temp. Normal warm ${sp.coolant_normal_min || 85}\u2013${sp.coolant_max} \xB0C; >${sp.coolant_max} \xB0C is overheating.`;
    }
    if (key === "intake_temp" && sp.iat_warn_c) {
      return `Air temp entering intake. Warn >${sp.iat_warn_c} \xB0C (${sp.aspiration || "engine"} limit).`;
    }
    if (key === "map_kpa") {
      return profile?.has_turbo ? `Manifold pressure. Turbo idle \u2264${sp.idle_map_max_kpa || 50} kPa; >baro indicates boost.` : `Manifold pressure. NA idle \u2264${sp.idle_map_max_kpa || 42} kPa; higher suggests vacuum leak.`;
    }
    if (key === "boost_psi" && sp.max_boost_psi) {
      return `Turbo boost above atmospheric pressure. Stock max ~${sp.max_boost_psi} psi.`;
    }
    if (key === "rail_pressure_kpa" && sp.rail_idle_min_kpa) {
      return `GDI high-pressure fuel rail. Normal ${sp.rail_idle_min_kpa.toLocaleString()}\u2013${sp.rail_max_kpa.toLocaleString()} kPa.`;
    }
    if (key === "stft" || key === "ltft") {
      const lim = sp.fuel_trim_warn_pct ?? 10;
      return key === "stft" ? `Short-term fuel correction. Normal within \xB1${lim}%.` : `Long-term learned fuel correction. Warn >\xB1${lim}%.`;
    }
    return PID_GUIDE[key] || "";
  }
  function isClosedLoopFuel(metrics) {
    if (metrics.fuel_status != null) {
      const fs = String(metrics.fuel_status).trim().toLowerCase();
      if (fs.startsWith("ol") || fs.includes("open")) return false;
      return fs === "cl" || fs === "cl-fault" || fs.startsWith("cl") || fs.includes("closed");
    }
    return (metrics.coolant_temp ?? 80) >= 60 && (metrics.rpm ?? 0) > 400;
  }
  var CHART_GROUPS = {
    o2_cat: {
      label: "O2 & Catalyst",
      subtitle: "Healthy cat: B1S1 oscillates 0.1\u20130.9 V (or ~1.0 \u03BB wideband) while B1S2 stays steady ~0.45\u20130.7 V.",
      yMin: 0,
      yMax: 1.05,
      yLabel: "V",
      y1Min: 0.6,
      y1Max: 1.5,
      y1Label: "\u03BB",
      series: [
        {
          key: "o2_b1s1",
          label: "O2 B1S1 (V)",
          color: "#22c55e",
          yAxisID: "y"
        },
        {
          key: "o2_b1s2",
          label: "O2 B1S2 (V)",
          color: "#fb7185",
          yAxisID: "y",
          hideIfAbove: 1.26
        },
        {
          key: "o2_b1s1_wb_lambda",
          label: "O2 B1S1 (\u03BB)",
          color: "#38bdf8",
          yAxisID: "y1"
        }
      ]
    },
    fuel_trims: {
      label: "Fuel Trims & Rail",
      yLabel: "%",
      y1Label: "kPa",
      series: [
        {
          key: "stft",
          label: "STFT (%)",
          color: "#38bdf8",
          yAxisID: "y"
        },
        {
          key: "ltft",
          label: "LTFT (%)",
          color: "#a855f7",
          yAxisID: "y"
        },
        {
          key: "rail_pressure_kpa",
          label: "Rail (kPa)",
          color: "#f59e0b",
          yAxisID: "y1"
        }
      ]
    },
    drive: {
      label: "Drive",
      series: [
        {
          key: "rpm",
          label: "RPM",
          color: "#38bdf8",
          yAxisID: "y"
        },
        {
          key: "speed",
          label: "Speed (km/h)",
          color: "#22c55e",
          yAxisID: "y1"
        },
        {
          key: "timing_adv",
          label: "Timing (\xB0)",
          color: "#f59e0b",
          yAxisID: "y1"
        }
      ]
    },
    air: {
      label: "Turbo & Air",
      series: [
        {
          key: "boost_psi",
          label: "Boost (PSI)",
          color: "#fb7185",
          yAxisID: "y",
          onlyTurbo: true
        },
        {
          key: "map_kpa",
          label: "MAP (kPa)",
          color: "#38bdf8",
          yAxisID: "y",
          onlyNA: true
        },
        {
          key: "throttle",
          label: "Throttle (%)",
          color: "#22c55e",
          yAxisID: "y1"
        },
        {
          key: "accel_pedal",
          label: "Pedal (%)",
          color: "#f59e0b",
          yAxisID: "y1"
        },
        {
          key: "engine_load",
          label: "Load (%)",
          color: "#a855f7",
          yAxisID: "y1"
        },
        {
          key: "abs_load_pct",
          label: "Abs Load (%)",
          color: "#22d3ee",
          yAxisID: "y1"
        }
      ]
    },
    temps: {
      label: "Temperatures",
      yLabel: "\xB0C",
      y1Label: "Cat \xB0C",
      series: [
        {
          key: "coolant_temp",
          label: "Coolant (\xB0C)",
          color: "#f59e0b",
          yAxisID: "y"
        },
        {
          key: "oil_temp",
          label: "Oil (\xB0C)",
          color: "#fb7185",
          yAxisID: "y"
        },
        {
          key: "intake_temp",
          label: "Intake (\xB0C)",
          color: "#38bdf8",
          yAxisID: "y"
        },
        {
          key: "ambient_temp",
          label: "Ambient (\xB0C)",
          color: "#94a3b8",
          yAxisID: "y"
        },
        {
          key: "cat_temp_b1s1",
          label: "Catalyst (\xB0C)",
          color: "#22c55e",
          yAxisID: "y1"
        }
      ]
    },
    economy: {
      label: "Fuel Economy",
      series: [
        {
          key: "inst_kml",
          label: "Efficiency (km/L)",
          color: "#22c55e",
          yAxisID: "y"
        },
        {
          key: "speed",
          label: "Speed (km/h)",
          color: "#38bdf8",
          yAxisID: "y"
        },
        {
          key: "fuel_lph",
          label: "Burn Rate (L/h)",
          color: "#fb7185",
          yAxisID: "y1"
        }
      ]
    },
    voltage: {
      label: "Voltage",
      yLabel: "V",
      series: [
        {
          key: "battery_v",
          label: "Battery (V)",
          color: "#a855f7",
          yAxisID: "y"
        },
        {
          key: "ctrl_mod_v",
          label: "ECU Module (V)",
          color: "#22d3ee",
          yAxisID: "y"
        }
      ]
    }
  };
  var CUSTOM_PALETTE = [
    "#38bdf8",
    "#22c55e",
    "#fb7185",
    "#f59e0b",
    "#a855f7",
    "#22d3ee",
    "#e879f9",
    "#facc15"
  ];
  var CUSTOM_CARS_KEY = "obd2_custom_cars_v1";
  function loadCustomCars() {
    try {
      const raw = JSON.parse(localStorage.getItem(CUSTOM_CARS_KEY) || "[]");
      return Array.isArray(raw) ? raw : [];
    } catch {
      return [];
    }
  }
  function saveCustomCars(list) {
    try {
      localStorage.setItem(CUSTOM_CARS_KEY, JSON.stringify(list));
    } catch {
    }
  }
  function customCarToProfile(c) {
    const dispL = Number((Number(c.displacement_cc || 1e3) / 1e3).toFixed(2));
    const isDiesel = c.fuel === "diesel";
    const hasTurbo = Boolean(c.has_turbo);
    return {
      id: c.id,
      name: c.name || "Custom Car",
      isCustom: true,
      customData: c,
      displacement_l: dispL,
      has_turbo: hasTurbo,
      redline_rpm: Number(c.redline_rpm) || (isDiesel ? 4800 : 6500),
      specs: {
        cylinders: Number(c.cylinders) || 4,
        aspiration: hasTurbo ? "Turbo" : "NA",
        injection: isDiesel ? "CRDi" : hasTurbo ? "GDI/MPFi" : "MPFi",
        fuel: c.fuel || "petrol",
        idle_rpm_min: isDiesel ? 700 : 680,
        idle_rpm_max: 950,
        coolant_max: 103,
        coolant_normal_min: 75,
        iat_warn_c: hasTurbo ? 72 : 60,
        max_boost_psi: hasTurbo ? Number(c.max_boost_psi) || 18 : null,
        idle_map_max_kpa: hasTurbo ? 45 : 40,
        fuel_trim_warn_pct: 10
      }
    };
  }

  // static/src/domain/faults.js
  var DTC_DICT = {
    C0300: "Rear speed sensor / chassis speed signal circuit fault (check ABS/wheel speed sensor).",
    P0171: "System too lean (Bank 1). Check vacuum/PCV leaks, fuel pressure, or O2 sensor.",
    P0172: "System too rich (Bank 1). Check air filter, leaky injector, or O2 sensor.",
    P0420: "Catalyst system efficiency below threshold (aged cat or rear O2 issue; fails PUC).",
    P0130: "O2 sensor circuit malfunction (Bank 1 Sensor 1).",
    P0133: "O2 sensor slow response (Bank 1 Sensor 1).",
    P0136: "Post-cat O2 sensor circuit malfunction (Bank 1 Sensor 2).",
    P0141: "Post-cat O2 sensor heater circuit malfunction (Bank 1 Sensor 2).",
    P0105: "MAP / Barometric pressure circuit malfunction.",
    P0113: "Intake Air Temp (IAT) sensor high input / open circuit.",
    P0115: "Engine Coolant Temp (ECT) sensor circuit malfunction.",
    P0120: "Throttle Position Sensor (TPS) circuit malfunction.",
    P0234: "Turbocharger overboost condition.",
    P0299: "Turbocharger underboost condition (check boost/intercooler hoses).",
    P0300: "Random/multiple cylinder misfire detected.",
    P0301: "Cylinder 1 misfire detected.",
    P0302: "Cylinder 2 misfire detected.",
    P0303: "Cylinder 3 misfire detected.",
    P0304: "Cylinder 4 misfire detected.",
    P0500: "Vehicle Speed Sensor (VSS) malfunction."
  };
  function explainDTC(code) {
    if (DTC_DICT[code]) return DTC_DICT[code];
    const prefix = code?.[0];
    if (prefix === "P") return "Powertrain (engine/transmission/emissions) fault code.";
    if (prefix === "C") return "Chassis (ABS/wheel speed/steering) fault code.";
    if (prefix === "B") return "Body (airbag/climate/interior) fault code.";
    if (prefix === "U") return "Network (CAN bus communication) fault code.";
    return "OBD2 diagnostic trouble code.";
  }
  function evaluateDtcFlags(dtcData, _profile) {
    const flags = [];
    if (!dtcData) return flags;
    if (dtcData.mil_on) {
      flags.push({
        id: "mil_on",
        key: "mil",
        severity: "error",
        title: "Check Engine Light (MIL) is ON",
        description: "ECU has illuminated the Malfunction Indicator Lamp. Inspect stored fault codes.",
        logText: "Check Engine Light (MIL) is ON"
      });
    }
    if (dtcData.dtcs?.length) {
      flags.push({
        id: "stored_dtcs",
        key: "dtc",
        severity: "error",
        title: `Stored Fault Codes: ${dtcData.dtcs.join(", ")}`,
        description: dtcData.dtcs.map((c) => `${c}: ${explainDTC(c)}`).join(" | "),
        logText: `Stored Fault Codes: ${dtcData.dtcs.join(", ")}`
      });
    }
    if (dtcData.pending_dtcs?.length) {
      flags.push({
        id: "pending_dtcs",
        key: "dtc",
        severity: "warn",
        title: `Pending Fault Codes: ${dtcData.pending_dtcs.join(", ")}`,
        description: dtcData.pending_dtcs.map((c) => `${c}: ${explainDTC(c)}`).join(" | "),
        logText: `Pending Fault Codes: ${dtcData.pending_dtcs.join(", ")}`
      });
    }
    if (dtcData.permanent_dtcs?.length) {
      flags.push({
        id: "permanent_dtcs",
        key: "dtc",
        severity: "error",
        title: `Permanent Fault Codes: ${dtcData.permanent_dtcs.join(", ")}`,
        description: dtcData.permanent_dtcs.map((c) => `${c}: ${explainDTC(c)}`).join(" | "),
        logText: `Permanent Fault Codes: ${dtcData.permanent_dtcs.join(", ")}`
      });
    }
    if (dtcData.monitors?.some((m) => m.name === "Catalyst" && !m.ready)) {
      flags.push({
        id: "cat_incomplete",
        key: "monitors",
        severity: "info",
        title: "Catalyst readiness monitor: Incomplete",
        description: "ECU has not completed its catalytic converter check yet (relevant for PUC).",
        logText: "Catalyst readiness monitor incomplete"
      });
    }
    return flags;
  }
  function buildSeverityMap(redFlags) {
    const map = /* @__PURE__ */ new Map();
    if (!Array.isArray(redFlags)) return map;
    for (const flag of redFlags) {
      const key = flag?.key || flag?.pid_key;
      if (!key) continue;
      const sev = normalizeSeverity(flag.severity || flag.level);
      if (sev === "error") {
        map.set(key, "error");
      } else if (sev === "warn" && map.get(key) !== "error") {
        map.set(key, "warn");
      }
    }
    return map;
  }

  // static/src/domain/healthPassport.js
  function evaluateHealthPassport({ status, metrics, dtcData, mode06Data, profile }) {
    const hasLive = Boolean(status?.connected) || Object.keys(metrics || {}).length > 0;
    const hasScan = Boolean(dtcData) || Boolean(mode06Data);
    if (!hasLive && !hasScan) {
      return {
        verdict: "WAITING FOR DATA",
        badgeCls: "bg-slate-800 border-slate-600 text-slate-300",
        summary: "Connect to a vehicle or run a Demo scan to evaluate vehicle health checks.",
        groups: [],
        checks: []
      };
    }
    const sp = profile?.specs || {};
    const trimLim = sp.fuel_trim_warn_pct ?? 10;
    const coolantMax = sp.coolant_max ?? 102;
    const coolantMin = sp.coolant_normal_min ?? 75;
    const tamperFaultChecks = [];
    const dist = dtcData?.dist_since_clear_km ?? metrics?.dist_since_clear_km;
    const warm = dtcData?.warmups_since_clear ?? metrics?.warmups_since_clear;
    const monitors = dtcData?.monitors || [];
    const incompleteCount = monitors.filter((m) => !m.ready).length;
    if (dist != null && dist < 50 && incompleteCount > 0) {
      tamperFaultChecks.push({
        label: "Code-Clear Tamper (0131)",
        status: "RED FLAG",
        detail: `${dist} km since clear with ${incompleteCount} incomplete readiness monitor(s) \u2014 codes may have been cleared right before sale.`
      });
    } else if (dist != null && dist < 50) {
      tamperFaultChecks.push({
        label: "Code-Clear Tamper (0131)",
        status: "CAUTION",
        detail: `Only ${dist} km (${warm ?? "?"} warm-ups) since last code clear. Drive 50+ km to confirm no hidden faults return.`
      });
    } else if (dist != null) {
      tamperFaultChecks.push({
        label: "Code-Clear Tamper (0131)",
        status: "PASS",
        detail: `${dist} km and ${warm ?? "?"} warm-up(s) since last code clear.`
      });
    } else {
      tamperFaultChecks.push({
        label: "Code-Clear Tamper (0131)",
        status: "CAUTION",
        detail: "Tap Read codes (safe) below to inspect 0131 distance since clear and readiness."
      });
    }
    const stored = dtcData?.dtcs || [];
    const pending = dtcData?.pending_dtcs || [];
    const perm = dtcData?.permanent_dtcs || [];
    if (dtcData?.mil_on || stored.length > 0 || perm.length > 0) {
      const all = [
        .../* @__PURE__ */ new Set([
          ...stored,
          ...perm
        ])
      ];
      tamperFaultChecks.push({
        label: "Fault Codes (03 / 0A / MIL)",
        status: "RED FLAG",
        detail: `${dtcData?.mil_on ? "MIL ON \xB7 " : ""}${all.length ? all.join(", ") : "Active fault(s) present"}.`
      });
    } else if (pending.length > 0) {
      tamperFaultChecks.push({
        label: "Fault Codes (07 Pending)",
        status: "CAUTION",
        detail: `Pending DTC(s): ${pending.join(", ")}.`
      });
    } else if (dtcData) {
      tamperFaultChecks.push({
        label: "Fault Codes (03 / 07 / 0A)",
        status: "PASS",
        detail: "MIL OFF \xB7 0 stored, 0 pending, 0 permanent DTCs."
      });
    } else {
      tamperFaultChecks.push({
        label: "Fault Codes (03 / 07 / 0A)",
        status: "CAUTION",
        detail: "Fault codes not scanned yet \u2014 tap Read codes (safe) below."
      });
    }
    const m6Tests = Array.isArray(mode06Data) ? mode06Data : mode06Data?.tests || [];
    const m6Failed = m6Tests.filter((t) => t.passed === false || t.status === "fail");
    const m6Passed = m6Tests.filter((t) => t.passed === true || t.status === "pass");
    if (m6Failed.length > 0) {
      tamperFaultChecks.push({
        label: "Mode 06 Component Tests",
        status: "RED FLAG",
        detail: `${m6Failed.length} test(s) failed (${m6Failed.map((t) => `${t.mid || ""}/${t.tid || "?"}`).slice(0, 3).join(", ")}).`
      });
    } else if (mode06Data?.status === "unsupported") {
      tamperFaultChecks.push({
        label: "Mode 06 Component Tests",
        status: "PASS",
        detail: `Mode 06 not supported by this ECU${mode06Data.nrc ? ` (NRC ${mode06Data.nrc})` : ""}.`
      });
    } else if (m6Tests.length > 0) {
      tamperFaultChecks.push({
        label: "Mode 06 Component Tests",
        status: "PASS",
        detail: `${m6Passed.length} passed, 0 failed across ${m6Tests.length} test(s).`
      });
    } else {
      tamperFaultChecks.push({
        label: "Mode 06 Component Tests",
        status: "CAUTION",
        detail: "Mode 06 not run yet \u2014 tap Mode 06 On-Board Tests below."
      });
    }
    const emissionsChecks = [];
    const catMon = monitors.find((m) => /cat/i.test(m.name || ""));
    if (!dtcData) {
      emissionsChecks.push({
        label: "Catalyst Readiness (0101)",
        status: "CAUTION",
        detail: "Tap Read codes (safe) below to verify 0101 Catalyst monitor."
      });
    } else if (!catMon) {
      emissionsChecks.push({
        label: "Catalyst Readiness (0101)",
        status: "PASS",
        detail: "Catalyst monitor not listed / N/A on this ECU."
      });
    } else if (catMon.ready) {
      emissionsChecks.push({
        label: "Catalyst Readiness (0101)",
        status: "PASS",
        detail: `${catMon.name}: Ready.`
      });
    } else {
      emissionsChecks.push({
        label: "Catalyst Readiness (0101)",
        status: "RED FLAG",
        detail: `${catMon.name}: Incomplete \u2014 complete a drive cycle before PUC test.`
      });
    }
    if (metrics?.fuel_status == null) {
      emissionsChecks.push({
        label: "Closed-Loop Fuel (0103)",
        status: "CAUTION",
        detail: "Waiting for 0103 fuel system status."
      });
    } else if (isClosedLoopFuel(metrics)) {
      emissionsChecks.push({
        label: "Closed-Loop Fuel (0103)",
        status: "PASS",
        detail: `${metrics.fuel_status}.`
      });
    } else {
      emissionsChecks.push({
        label: "Closed-Loop Fuel (0103)",
        status: "CAUTION",
        detail: `${metrics.fuel_status} \u2014 warm engine to operating temp for closed-loop lambda control.`
      });
    }
    const catT = metrics?.cat_temp_b1s1;
    if (catT == null) {
      emissionsChecks.push({
        label: "Catalyst Temp (013C)",
        status: "CAUTION",
        detail: "013C not reported by ECU yet."
      });
    } else if (catT > 900) {
      emissionsChecks.push({
        label: "Catalyst Temp (013C)",
        status: "RED FLAG",
        detail: `${Math.round(catT)} \xB0C \u2014 catalyst over-temperature.`
      });
    } else if (catT < 350) {
      emissionsChecks.push({
        label: "Catalyst Temp (013C)",
        status: "CAUTION",
        detail: `${Math.round(catT)} \xB0C \u2014 catalyst not yet at light-off (\u2265350 \xB0C).`
      });
    } else {
      emissionsChecks.push({
        label: "Catalyst Temp (013C)",
        status: "PASS",
        detail: `${Math.round(catT)} \xB0C \u2014 active light-off range.`
      });
    }
    const stft = metrics?.stft;
    const ltft = metrics?.ltft;
    if (stft == null && ltft == null) {
      emissionsChecks.push({
        label: "Fuel Trims (STFT / LTFT)",
        status: "CAUTION",
        detail: "Waiting for STFT / LTFT readings."
      });
    } else if (ltft != null && Math.abs(ltft) > 20 || stft != null && Math.abs(stft) > 20) {
      emissionsChecks.push({
        label: "Fuel Trims (STFT / LTFT)",
        status: "RED FLAG",
        detail: `STFT ${stft != null ? stft.toFixed(1) + "%" : "--"} \xB7 LTFT ${ltft != null ? ltft.toFixed(1) + "%" : "--"} (severe mixture fault >\xB120%).`
      });
    } else if (ltft != null && Math.abs(ltft) > trimLim || stft != null && Math.abs(stft) > trimLim) {
      emissionsChecks.push({
        label: "Fuel Trims (STFT / LTFT)",
        status: "CAUTION",
        detail: `STFT ${stft != null ? stft.toFixed(1) + "%" : "--"} \xB7 LTFT ${ltft != null ? ltft.toFixed(1) + "%" : "--"} (elevated >\xB1${trimLim}%).`
      });
    } else {
      emissionsChecks.push({
        label: "Fuel Trims (STFT / LTFT)",
        status: "PASS",
        detail: `STFT ${stft != null ? stft.toFixed(1) + "%" : "--"} \xB7 LTFT ${ltft != null ? ltft.toFixed(1) + "%" : "--"} (within \xB1${trimLim}%).`
      });
    }
    const o1 = metrics?.o2_b1s1;
    const o1Wb = metrics?.o2_b1s1_wb_lambda;
    const o2 = metrics?.o2_b1s2;
    if (o1 == null && o1Wb == null && o2 == null) {
      emissionsChecks.push({
        label: "O2 Sensors (B1S1 / B1S2)",
        status: "CAUTION",
        detail: "Waiting for O2 readings."
      });
    } else {
      const b1s2Note = o2 == null ? "B1S2 not reported" : o2 >= 1.26 ? `B1S2 ${o2.toFixed(3)} V (0xFF no signal / single-O2 calibration)` : `B1S2 ${o2.toFixed(3)} V`;
      if (o1 != null && (o1 < 0.05 || o1 > 1.1)) {
        emissionsChecks.push({
          label: "O2 Sensors (B1S1 / B1S2)",
          status: "CAUTION",
          detail: `B1S1 ${o1.toFixed(3)} V (check switching) \xB7 ${b1s2Note}.`
        });
      } else if (o1 == null && o1Wb != null) {
        emissionsChecks.push({
          label: "O2 Sensors (B1S1 / B1S2)",
          status: "PASS",
          detail: `Wideband B1S1 ${o1Wb.toFixed(3)} \u03BB \xB7 ${b1s2Note}.`
        });
      } else {
        emissionsChecks.push({
          label: "O2 Sensors (B1S1 / B1S2)",
          status: "PASS",
          detail: `B1S1 ${o1 != null ? o1.toFixed(3) + " V" : "--"} \xB7 ${b1s2Note}.`
        });
      }
    }
    const electricalThermalChecks = [];
    const volt = metrics?.ctrl_mod_v ?? metrics?.battery_v;
    const rpm = metrics?.rpm;
    if (volt == null) {
      electricalThermalChecks.push({
        label: "12V Battery & Alternator",
        status: "CAUTION",
        detail: "Waiting for 12V voltage reading."
      });
    } else if (rpm != null && rpm > 400 && (volt < 13 || volt > 15) || volt < 11.8) {
      electricalThermalChecks.push({
        label: "12V Battery & Alternator",
        status: "RED FLAG",
        detail: `${volt.toFixed(2)} V${rpm > 400 ? " while running (expected 13.5\u201314.8 V)" : " resting (low battery)"}.`
      });
    } else if (rpm != null && rpm > 400 && volt < 13.4) {
      electricalThermalChecks.push({
        label: "12V Battery & Alternator",
        status: "CAUTION",
        detail: `${volt.toFixed(2)} V while running \u2014 marginal alternator output.`
      });
    } else {
      electricalThermalChecks.push({
        label: "12V Battery & Alternator",
        status: "PASS",
        detail: `${volt.toFixed(2)} V${rpm > 400 ? " (charging normal)" : " (resting normal)"}.`
      });
    }
    const coolant = metrics?.coolant_temp;
    if (coolant == null) {
      electricalThermalChecks.push({
        label: "Coolant Temp (0105)",
        status: "CAUTION",
        detail: "Waiting for coolant temperature reading."
      });
    } else if (coolant >= coolantMax) {
      electricalThermalChecks.push({
        label: "Coolant Temp (0105)",
        status: "RED FLAG",
        detail: `${Math.round(coolant)} \xB0C \u2014 overheating (max ${coolantMax} \xB0C).`
      });
    } else if ((metrics?.run_time_s ?? 0) > 420 && coolant < coolantMin - 10) {
      electricalThermalChecks.push({
        label: "Coolant Temp (0105)",
        status: "CAUTION",
        detail: `${Math.round(coolant)} \xB0C after 7+ min \u2014 slow warm-up (thermostat may be stuck open).`
      });
    } else if (coolant < coolantMin) {
      electricalThermalChecks.push({
        label: "Coolant Temp (0105)",
        status: "CAUTION",
        detail: `${Math.round(coolant)} \xB0C \u2014 warming up (normal \u2265${coolantMin} \xB0C).`
      });
    } else {
      electricalThermalChecks.push({
        label: "Coolant Temp (0105)",
        status: "PASS",
        detail: `${Math.round(coolant)} \xB0C \u2014 normal operating range.`
      });
    }
    const groups = [
      {
        id: "tamper_faults",
        title: "Tamper & Faults",
        checks: tamperFaultChecks
      },
      {
        id: "emissions_puc",
        title: "Emissions & PUC",
        checks: emissionsChecks
      },
      {
        id: "electrical_thermal",
        title: "12V & Thermal",
        checks: electricalThermalChecks
      }
    ];
    const checks = groups.flatMap((g) => g.checks);
    const hasRed = checks.some((c) => c.status === "RED FLAG");
    const hasCaution = checks.some((c) => c.status === "CAUTION");
    if (hasRed) {
      return {
        verdict: "RED FLAG",
        badgeCls: "bg-rose-950/80 border-rose-600 text-rose-200",
        summary: "One or more high-risk findings detected. Inspect tamper, fault, emissions, or thermal details.",
        groups,
        checks
      };
    }
    if (hasCaution) {
      return {
        verdict: "CAUTION",
        badgeCls: "bg-amber-950/80 border-amber-600 text-amber-200",
        summary: "Some checks need attention or haven't been scanned yet.",
        groups,
        checks
      };
    }
    return {
      verdict: "PASS",
      badgeCls: "bg-emerald-950/80 border-emerald-600 text-emerald-200",
      summary: "All tamper, fault, emissions, 12V, and thermal checks look healthy.",
      groups,
      checks
    };
  }

  // static/src/domain/shareSnapshot.js
  async function buildAndShareSnapshot({ vehicle, activeProfile, status, pidCatalog, metrics, stats, dtcData, mode06Data, onToast, onError }) {
    const rawPids = pidCatalog.filter((p) => p.pid !== "CALC" && p.key !== "dist_since_clear_km" && p.key !== "warmups_since_clear" && metrics[p.key] != null);
    const mode06Tests = Array.isArray(mode06Data) ? mode06Data : mode06Data?.tests || [];
    const mode06Errors = mode06Data?.parse_errors || [];
    const mode06Passed = mode06Tests.filter((t) => t.passed === true);
    const mode06Failed = mode06Tests.filter((t) => t.passed === false);
    const mode06NA = mode06Tests.filter((t) => t.passed !== true && t.passed !== false);
    const distVal = dtcData?.dist_since_clear_km ?? metrics.dist_since_clear_km;
    const distEcu = dtcData?.dist_since_clear_ecu ?? metrics.dist_since_clear_ecu;
    const distByEcu = dtcData?.dist_since_clear_by_ecu || metrics.dist_since_clear_by_ecu || {};
    const warmVal = dtcData?.warmups_since_clear ?? metrics.warmups_since_clear;
    const warmEcu = dtcData?.warmups_since_clear_ecu ?? metrics.warmups_since_clear_ecu;
    const warmByEcu = dtcData?.warmups_since_clear_by_ecu || metrics.warmups_since_clear_by_ecu || {};
    const fmtByEcu = (mapObj, unit) => Object.keys(mapObj).length > 1 ? ` [${Object.entries(mapObj).sort().map(([e, v]) => `${e}=${v}${unit}`).join(", ")}]` : "";
    const lines = [
      `# OBD2 Raw Telemetry Snapshot`,
      `- Vehicle: ${activeProfile.name} (${activeProfile.displacement_l || "?"} L)`,
      ...status.capabilities ? [
        `- ECU Capabilities: ${[
          status.capabilities.ignition ? `ignition=${status.capabilities.ignition}` : null,
          status.capabilities.fuel_type ? `fuel=${status.capabilities.fuel_type}` : null,
          status.capabilities.direct_injection ? "DI=yes" : null,
          status.capabilities.turbo_detected ? "boost=yes" : null
        ].filter(Boolean).join(", ") || "N/A"}`
      ] : [],
      `- Timestamp: ${(/* @__PURE__ */ new Date()).toISOString()}`,
      `- Connection: ${status.connected ? `${status.mode.toUpperCase()} | ${status.elm_version || "ELM327"} | ${status.protocol || "Auto"}` : "Disconnected"}`,
      `- Supported PIDs (${status.supported_pid_count || 0}): ${(status.supported_pids || []).join(", ") || "N/A"}`,
      ``,
      `## ECU Readings (Raw PIDs)`,
      ...rawPids.length ? rawPids.map((p) => {
        const st = stats[p.key];
        const rng = st ? ` (min ${st.min}, max ${st.max})` : "";
        return `- ${p.pid} ${p.label}: ${metrics[p.key]} ${p.unit}${rng}`;
      }) : [
        "- No live readings captured yet."
      ],
      ``,
      `## Faults & Readiness (Raw ECU)`
    ];
    if (dtcData?.captured_at) {
      lines.push(`- Snapshot captured: ${new Date(dtcData.captured_at * 1e3).toISOString()}`);
    }
    if (distVal != null) {
      const ecuNote = distEcu ? ` (ECU ${distEcu})` : "";
      lines.push(`- Distance since codes cleared (0131): ${distVal} km${ecuNote}${fmtByEcu(distByEcu, " km")}`);
    }
    if (warmVal != null) {
      const ecuNote = warmEcu ? ` (ECU ${warmEcu})` : "";
      lines.push(`- Warm-ups since codes cleared (0130): ${warmVal}${ecuNote}${fmtByEcu(warmByEcu, "")}`);
    }
    if (dtcData) {
      lines.push(`- MIL (0101): ${dtcData.mil_on ? "ON" : "OFF"}`);
      lines.push(`- Stored DTCs (03): ${dtcData.dtcs?.length ? dtcData.dtcs.join(", ") : "None"}`);
      lines.push(`- Pending DTCs (07): ${dtcData.pending_dtcs?.length ? dtcData.pending_dtcs.join(", ") : "None"}`);
      lines.push(`- Permanent DTCs (0A): ${dtcData.permanent_dtcs?.length ? dtcData.permanent_dtcs.join(", ") : "None"}`);
      if (dtcData.monitors?.length) {
        lines.push(`- Readiness monitors (0101): ${dtcData.monitors.map((m) => `${m.name}=${m.ready ? "Ready" : "Incomplete"}`).join(", ")}`);
      }
      if (dtcData.freeze_frame && dtcData.freeze_frame.dtc) {
        const ffPairs = Object.entries(dtcData.freeze_frame).map(([k, v]) => `${k}=${v}`).join(", ");
        lines.push(`- Freeze frame (02): ${ffPairs}`);
      }
    } else {
      lines.push(`- Fault codes not queried yet in this session.`);
    }
    if (mode06Data) {
      const protoMode = mode06Data.protocol_mode || "unknown";
      lines.push(`- Mode 06 On-Board Tests (${protoMode}): ${mode06Tests.length} total (${mode06Passed.length} pass, ${mode06Failed.length} fail, ${mode06NA.length} incomplete/unknown)`);
      if (mode06Data.status === "unsupported") {
        lines.push(`  - Unsupported${mode06Data.nrc ? ` (NRC ${mode06Data.nrc})` : ""}`);
      }
      for (const t of [
        ...mode06Failed,
        ...mode06NA
      ]) {
        const label = t.status ? String(t.status).toUpperCase() : t.passed === false ? "FAIL" : "N/A";
        const ecu = t.ecu_id ? `ECU ${t.ecu_id} ` : "";
        const midTid = t.mid ? `${t.mid}/${t.tid || "?"}` : `TID ${t.tid || "?"}`;
        const unitStr = t.unit ? ` ${t.unit}` : t.uasid ? ` (raw, UASID ${t.uasid})` : " (raw)";
        const rawStr = t.raw_hex ? ` [${t.raw_hex}]` : "";
        lines.push(`  - ${label} ${ecu}${midTid}: val=${t.value ?? "?"}${unitStr} (min ${t.min ?? "?"}, max ${t.max ?? "?"})${rawStr}`);
      }
      for (const e of mode06Errors) {
        lines.push(`  - PARSE_ERROR ${e.ecu_id ? `ECU ${e.ecu_id} ` : ""}${e.mid || "?"}: ${e.reason} [${e.raw_hex || ""}]`);
      }
    }
    const report = lines.join("\n");
    if (window.webkit?.messageHandlers?.obdBridge) {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          text: report
        })
      });
      if (res.ok) onToast("Opened iOS share sheet");
      else onError("Share failed");
      return;
    }
    try {
      await navigator.clipboard.writeText(report);
      onToast("Snapshot copied to clipboard");
    } catch {
      const blob = new Blob([
        report
      ], {
        type: "text/markdown"
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `obd2_snapshot_${vehicle}.md`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1e3);
      onToast("Downloaded snapshot .md");
    }
  }

  // static/src/domain/driveMetrics.js
  var INITIAL_DRIVE_SCORE = {
    score: 100,
    smoothness: 100,
    eco: 100,
    smoothnessRaw: 100,
    ecoRaw: 100,
    harshAccel: 0,
    hardBrake: 0,
    highRpm: 0
  };
  var INITIAL_PREV_DRIVE = {
    t: null,
    accelT: null,
    accelSpeed: null,
    accelThrottle: null,
    smoothSpeed: null,
    lastHarshTs: 0,
    lastBrakeTs: 0,
    lastHighRpmTs: 0
  };
  var INITIAL_PERF_TIMER = {
    state: "idle",
    startTs: null,
    t60: null,
    t100: null,
    lastT60: null,
    lastT100: null,
    best60: null,
    best100: null,
    prevSpd: null,
    prevTs: null,
    peakSpd: 0,
    progressPeakSpd: 0,
    lastProgressTs: null
  };
  function stepDriveScore(ds, prevD, m, profNow, nowMs) {
    const nextPrev = {
      ...prevD
    };
    const spd = m.speed;
    const rpmVal = m.rpm;
    const thr = m.throttle;
    const dtStep = nextPrev.t != null ? Math.min(2, Math.max(0, (nowMs - nextPrev.t) / 1e3)) : 0;
    nextPrev.t = nowMs;
    let harshAccelEvent = 0;
    let hardBrakeEvent = 0;
    let highRpmEvent = 0;
    const highRpmThresh = (profNow?.redline_rpm || 6e3) * 0.65;
    const isHighRpmNow = rpmVal != null && rpmVal > highRpmThresh;
    if (isHighRpmNow && nowMs - nextPrev.lastHighRpmTs >= 5e3) {
      nextPrev.lastHighRpmTs = nowMs;
      highRpmEvent = 1;
    }
    if (spd != null) {
      const smoothSpd = nextPrev.smoothSpeed == null ? spd : nextPrev.smoothSpeed * 0.6 + spd * 0.4;
      nextPrev.smoothSpeed = smoothSpd;
      if (nextPrev.accelT == null) {
        nextPrev.accelT = nowMs;
        nextPrev.accelSpeed = smoothSpd;
        nextPrev.accelThrottle = thr ?? null;
      } else {
        const dtAccel = (nowMs - nextPrev.accelT) / 1e3;
        if (dtAccel >= 0.4 && dtAccel < 5) {
          const accelMs2 = (smoothSpd - nextPrev.accelSpeed) / 3.6 / dtAccel;
          const thrRate = thr != null && nextPrev.accelThrottle != null ? (thr - nextPrev.accelThrottle) / dtAccel : 0;
          if ((accelMs2 > 2.8 || thrRate > 35) && nowMs - nextPrev.lastHarshTs >= 3e3) {
            nextPrev.lastHarshTs = nowMs;
            harshAccelEvent = 1;
          }
          if (accelMs2 < -3.2 && nowMs - nextPrev.lastBrakeTs >= 3e3) {
            nextPrev.lastBrakeTs = nowMs;
            hardBrakeEvent = 1;
          }
          nextPrev.accelT = nowMs;
          nextPrev.accelSpeed = smoothSpd;
          nextPrev.accelThrottle = thr ?? nextPrev.accelThrottle;
        } else if (dtAccel >= 5) {
          nextPrev.accelT = nowMs;
          nextPrev.accelSpeed = smoothSpd;
          nextPrev.accelThrottle = thr ?? null;
        }
      }
    }
    if (dtStep <= 0 && !harshAccelEvent && !hardBrakeEvent && !highRpmEvent) {
      return {
        driveScore: ds,
        prevDriveState: nextPrev,
        changed: false
      };
    }
    let sm = ds.smoothnessRaw ?? ds.smoothness;
    let ec = ds.ecoRaw ?? ds.eco;
    if (harshAccelEvent) {
      sm -= 6;
      ec -= 4;
    }
    if (hardBrakeEvent) {
      sm -= 7;
    }
    if (isHighRpmNow) {
      ec -= 2.5 * dtStep;
    }
    if ((spd ?? 0) > 5 && !harshAccelEvent && !hardBrakeEvent && !isHighRpmNow) {
      sm = Math.min(100, sm + 0.4 * dtStep);
      ec = Math.min(100, ec + 0.4 * dtStep);
    }
    sm = Math.max(0, Math.min(100, sm));
    ec = Math.max(0, Math.min(100, ec));
    const smoothness = Math.round(sm);
    const eco = Math.round(ec);
    const score = Math.round(sm * 0.6 + ec * 0.4);
    return {
      driveScore: {
        score,
        smoothness,
        eco,
        smoothnessRaw: sm,
        ecoRaw: ec,
        harshAccel: ds.harshAccel + harshAccelEvent,
        hardBrake: ds.hardBrake + hardBrakeEvent,
        highRpm: ds.highRpm + highRpmEvent
      },
      prevDriveState: nextPrev,
      changed: true
    };
  }
  function interpCross(pSpd, pTs, cSpd, cTs, target) {
    if (pSpd != null && pTs != null && cSpd > pSpd && pSpd < target && cSpd >= target) {
      return pTs + (target - pSpd) / (cSpd - pSpd) * (cTs - pTs);
    }
    return cTs;
  }
  function stepPerfTimer(pt, spd, nowMs) {
    if (spd == null) return pt;
    if (spd <= 1) {
      if (pt.state === "armed") {
        return {
          ...pt,
          prevSpd: spd,
          prevTs: nowMs
        };
      }
      return {
        ...pt,
        state: "armed",
        startTs: null,
        t60: null,
        t100: null,
        lastT60: pt.t60 ?? pt.lastT60,
        lastT100: pt.t100 ?? pt.lastT100,
        prevSpd: spd,
        prevTs: nowMs,
        peakSpd: 0,
        progressPeakSpd: 0,
        lastProgressTs: null
      };
    }
    if (spd > 1 && pt.state === "armed") {
      const startTs = interpCross(pt.prevSpd, pt.prevTs, spd, nowMs, 1);
      return {
        ...pt,
        state: "running",
        startTs,
        t60: null,
        t100: null,
        prevSpd: spd,
        prevTs: nowMs,
        peakSpd: spd,
        progressPeakSpd: spd,
        lastProgressTs: nowMs
      };
    }
    if (pt.state === "running" && pt.startTs != null) {
      const nextPeak = Math.max(pt.peakSpd || 0, spd);
      const advanced = spd > (pt.progressPeakSpd || 0) + 1;
      const nextProgressPeak = advanced ? spd : pt.progressPeakSpd || 0;
      const nextProgressTs = advanced ? nowMs : pt.lastProgressTs || pt.startTs;
      const stalled = nowMs - nextProgressTs > 15e3 || nowMs - pt.startTs > 45e3;
      const dropped = spd < nextPeak - 10;
      if (stalled || dropped) {
        return {
          ...pt,
          state: "idle",
          startTs: null,
          t60: null,
          t100: null,
          lastT60: pt.t60 ?? pt.lastT60,
          lastT100: pt.t100 ?? pt.lastT100,
          prevSpd: spd,
          prevTs: nowMs,
          peakSpd: 0,
          progressPeakSpd: 0,
          lastProgressTs: null
        };
      }
      let t60 = pt.t60;
      if (t60 == null && spd >= 60) {
        const c60 = interpCross(pt.prevSpd, pt.prevTs, spd, nowMs, 60);
        t60 = Math.round((c60 - pt.startTs) / 1e3 * 100) / 100;
      }
      let t100 = pt.t100;
      if (t100 == null && spd >= 100) {
        const c100 = interpCross(pt.prevSpd, pt.prevTs, spd, nowMs, 100);
        t100 = Math.round((c100 - pt.startTs) / 1e3 * 100) / 100;
      }
      const best60 = t60 != null ? pt.best60 == null ? t60 : Math.min(pt.best60, t60) : pt.best60;
      const best100 = t100 != null ? pt.best100 == null ? t100 : Math.min(pt.best100, t100) : pt.best100;
      const nextState = t100 != null ? "done" : "running";
      return {
        ...pt,
        state: nextState,
        t60,
        t100,
        lastT60: t100 != null ? t60 : pt.lastT60,
        lastT100: t100 != null ? t100 : pt.lastT100,
        best60,
        best100,
        prevSpd: spd,
        prevTs: nowMs,
        peakSpd: nextPeak,
        progressPeakSpd: nextProgressPeak,
        lastProgressTs: nextProgressTs
      };
    }
    return {
      ...pt,
      prevSpd: spd,
      prevTs: nowMs
    };
  }
  function formatDuration(sec) {
    if (sec == null || !Number.isFinite(Number(sec)) || Number(sec) < 0) return "--";
    const total = Math.floor(Number(sec));
    const h = Math.floor(total / 3600);
    const m = Math.floor(total % 3600 / 60);
    const s = total % 60;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  }

  // static/src/hooks/useObdSocket.js
  var { useState, useEffect, useRef } = React;
  function useObdSocket({ vehicle, setVehicle, allProfiles, petrolInputRef, setErrorMsg, setDriveStoryModal }) {
    const [profiles, setProfiles] = useState({});
    const [pidCatalog, setPidCatalog] = useState([]);
    const [status, setStatus] = useState({
      connected: false,
      mode: "disconnected"
    });
    const [metrics, setMetrics] = useState({});
    const [stats, setStats] = useState({});
    const [history, setHistory] = useState({
      labels: []
    });
    const [dtcData, setDtcData] = useState(null);
    const [anomalies, setAnomalies] = useState([]);
    const [petrolPrice, setPetrolPrice] = useState(115);
    const [confirmedPetrolPrice, setConfirmedPetrolPrice] = useState(115);
    const [backendAlerts, setBackendAlerts] = useState([]);
    const [dtcHistory, setDtcHistory] = useState(() => {
      try {
        return JSON.parse(localStorage.getItem("obd_dtc_history") || "[]");
      } catch {
        return [];
      }
    });
    const [driveScore, setDriveScore] = useState(INITIAL_DRIVE_SCORE);
    const [perfTimer, setPerfTimer] = useState(INITIAL_PERF_TIMER);
    const prevDriveRef = useRef({
      ...INITIAL_PREV_DRIVE
    });
    const anomalyCooldownRef = useRef({});
    const profilesRef = useRef({});
    const vehicleRef = useRef(vehicle);
    const prevConnectedRef = useRef(false);
    const liveDriveRef = useRef({
      startedAt: null,
      sampleCount: 0,
      tripKm: 0,
      tripCostInr: 0,
      tripAvgKml: null,
      driveScore: 100,
      vehicleName: ""
    });
    useEffect(() => {
      profilesRef.current = allProfiles;
    }, [
      allProfiles
    ]);
    useEffect(() => {
      vehicleRef.current = vehicle;
    }, [
      vehicle
    ]);
    const resetDriveScoreState = () => {
      setDriveScore(INITIAL_DRIVE_SCORE);
      prevDriveRef.current = {
        ...INITIAL_PREV_DRIVE
      };
    };
    const resetPerfRun = () => setPerfTimer(INITIAL_PERF_TIMER);
    const addAnomaly = (level, text, ruleId) => {
      const normLevel = normalizeSeverity(level);
      const now = Date.now();
      const key = ruleId || text;
      if (now - (anomalyCooldownRef.current[key] || 0) < 15e3) return;
      anomalyCooldownRef.current[key] = now;
      setAnomalies((prev) => [
        {
          ts: (/* @__PURE__ */ new Date()).toLocaleTimeString(),
          level: normLevel,
          text
        },
        ...prev
      ].slice(0, 50));
    };
    const applyDtcSnapshot = (d, vehicleId) => {
      setDtcData(d);
      const allCodes = [
        ...d.dtcs || [],
        ...d.pending_dtcs || [],
        ...d.permanent_dtcs || []
      ];
      if (allCodes.length > 0) {
        const entry = {
          ts: (/* @__PURE__ */ new Date()).toLocaleString(),
          vehicle: vehicleId,
          codes: [
            ...new Set(allCodes)
          ],
          dist: d.dist_since_clear_km ?? null
        };
        setDtcHistory((prev) => {
          const next = [
            entry,
            ...prev
          ].slice(0, 20);
          try {
            localStorage.setItem("obd_dtc_history", JSON.stringify(next));
          } catch {
          }
          return next;
        });
      }
    };
    useEffect(() => {
      if (status.connected) {
        if (!prevConnectedRef.current) {
          liveDriveRef.current = {
            startedAt: Date.now(),
            sampleCount: 0,
            tripKm: 0,
            tripCostInr: 0,
            tripAvgKml: null,
            driveScore: 100,
            vehicleName: allProfiles[vehicle]?.name || vehicle
          };
        }
        liveDriveRef.current.sampleCount = Math.max(liveDriveRef.current.sampleCount, history.labels?.length || 0);
        if (metrics.trip_km != null) liveDriveRef.current.tripKm = metrics.trip_km;
        if (metrics.trip_cost_inr != null) liveDriveRef.current.tripCostInr = metrics.trip_cost_inr;
        if (metrics.trip_avg_kml != null) liveDriveRef.current.tripAvgKml = metrics.trip_avg_kml;
        liveDriveRef.current.driveScore = driveScore.score;
        liveDriveRef.current.vehicleName = allProfiles[vehicle]?.name || vehicle;
      } else if (prevConnectedRef.current) {
        const snap = {
          ...liveDriveRef.current
        };
        if (snap.sampleCount > 0) {
          const durationS = snap.startedAt ? Math.max(1, Math.round((Date.now() - snap.startedAt) / 1e3)) : 0;
          setDriveStoryModal({
            vehicleName: snap.vehicleName || "Vehicle",
            durationS,
            sampleCount: snap.sampleCount,
            tripKm: snap.tripKm,
            tripCostInr: snap.tripCostInr,
            tripAvgKml: snap.tripAvgKml,
            driveScore: snap.driveScore
          });
        }
      }
      prevConnectedRef.current = Boolean(status.connected);
    }, [
      status.connected,
      metrics.trip_km,
      metrics.trip_cost_inr,
      metrics.trip_avg_kml,
      driveScore.score,
      history.labels,
      vehicle,
      allProfiles
    ]);
    useEffect(() => {
      fetch("/api/vehicles").then((r) => {
        if (!r.ok) throw new Error(`Failed to load vehicles (${r.status})`);
        return r.json();
      }).then((d) => {
        const profs = d.profiles || {};
        profilesRef.current = profs;
        setProfiles(profs);
        const basePids = d.pids || [];
        const existingKeys = new Set(basePids.map((p) => p.key));
        setPidCatalog([
          ...basePids,
          ...EXTRA_PIDS.filter((p) => !existingKeys.has(p.key))
        ]);
      }).catch((e) => setErrorMsg(e.message));
      let ws;
      let retry;
      let closed = false;
      const connectWS = () => {
        if (closed) return;
        const proto = location.protocol === "https:" ? "wss" : "ws";
        ws = new WebSocket(`${proto}://${location.host}/ws/live`);
        ws.onmessage = (ev) => {
          let msg;
          try {
            msg = JSON.parse(ev.data);
          } catch {
            return;
          }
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
            setMetrics((prev) => ({
              ...prev,
              ...m
            }));
            setStats((prev) => {
              const next = {
                ...prev
              };
              for (const [k, v] of Object.entries(m)) {
                if (typeof v !== "number" || !Number.isFinite(v) || CUMULATIVE_STATS_KEYS.has(k)) continue;
                const cur = next[k] || {
                  min: v,
                  max: v
                };
                next[k] = {
                  min: Math.min(cur.min, v),
                  max: Math.max(cur.max, v)
                };
              }
              return next;
            });
            setHistory((prev) => {
              const lbl = (/* @__PURE__ */ new Date()).toLocaleTimeString([], {
                minute: "2-digit",
                second: "2-digit"
              });
              const next = {
                ...prev,
                labels: [
                  ...prev.labels || [],
                  lbl
                ].slice(-MAX_POINTS)
              };
              const seen = /* @__PURE__ */ new Set();
              for (const [k, v] of Object.entries(m)) {
                if (typeof v !== "number" || !Number.isFinite(v) || k === "timestamp") continue;
                seen.add(k);
                next[k] = [
                  ...prev[k] || [],
                  v
                ].slice(-MAX_POINTS);
              }
              for (const k of Object.keys(prev)) {
                if (k === "labels" || seen.has(k)) continue;
                next[k] = [
                  ...prev[k],
                  null
                ].slice(-MAX_POINTS);
              }
              return next;
            });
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
                const incoming = m.fault_timeline.map((e) => {
                  const dedupId = `${e.timestamp}|${e.id || e.title}|${e.event || ""}`;
                  const ts = typeof e.timestamp === "number" && Number.isFinite(e.timestamp) ? new Date(e.timestamp * 1e3).toLocaleTimeString() : e.ts || e.time || "";
                  const baseText = e.text || (e.title ? e.detail ? `${e.title}: ${e.detail}` : e.title : e.message || String(e));
                  const isResolved = e.event === "resolved";
                  return {
                    id: dedupId,
                    ts,
                    level: isResolved ? "info" : normalizeSeverity(e.severity || e.level || "warn"),
                    text: isResolved ? `[RESOLVED] ${baseText}` : baseText
                  };
                }).filter((e) => {
                  if (seen.has(e.id)) return false;
                  seen.add(e.id);
                  return true;
                });
                incoming.reverse();
                return incoming.length > 0 ? [
                  ...incoming,
                  ...prev
                ].slice(0, 50) : prev;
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
      profiles,
      pidCatalog,
      status,
      setStatus,
      metrics,
      setMetrics,
      stats,
      setStats,
      history,
      setHistory,
      dtcData,
      setDtcData,
      dtcHistory,
      anomalies,
      setAnomalies,
      anomalyCooldownRef,
      petrolPrice,
      setPetrolPrice,
      confirmedPetrolPrice,
      setConfirmedPetrolPrice,
      backendAlerts,
      setBackendAlerts,
      driveScore,
      perfTimer,
      applyDtcSnapshot,
      resetDriveScoreState,
      resetPerfRun
    };
  }

  // static/src/hooks/useObdConnection.js
  var { useState: useState2, useEffect: useEffect2 } = React;
  function useObdConnection({ vehicle, setVehicle, allProfiles, petrolInputRef, setMobileTab, setErrorMsg, setDriveStoryModal }) {
    const sock = useObdSocket({
      vehicle,
      setVehicle,
      allProfiles,
      petrolInputRef,
      setErrorMsg,
      setDriveStoryModal
    });
    const [devices, setDevices] = useState2([]);
    const [selectedDevice, setSelectedDevice] = useState2("");
    const [scanning, setScanning] = useState2(false);
    const [connecting, setConnecting] = useState2(false);
    const [rawCmd, setRawCmd] = useState2("ATRV");
    const [rawLog, setRawLog] = useState2([]);
    const [mode06Data, setMode06Data] = useState2(null);
    const [loadingMode06, setLoadingMode06] = useState2(false);
    const [adapterTest, setAdapterTest] = useState2({
      running: false,
      results: null,
      error: null
    });
    const scanDevices = async () => {
      setScanning(true);
      setErrorMsg("");
      try {
        const res = await fetch("/api/devices?scan_ble=true");
        const data = await res.json();
        const all = [
          ...data.ble || [],
          ...data.serial || []
        ];
        setDevices(all);
        const obdDev = all.find((d) => d.likely_obd);
        setSelectedDevice(obdDev ? JSON.stringify({
          mode: obdDev.mode,
          address: obdDev.address
        }) : "");
        if (data.ble_error) setErrorMsg("BLE scan note: " + data.ble_error);
      } catch (e) {
        setErrorMsg("Scan failed: " + e.message);
      } finally {
        setScanning(false);
      }
    };
    useEffect2(() => {
      scanDevices();
    }, []);
    const doConnect = async (payload) => {
      setErrorMsg("");
      setConnecting(true);
      try {
        const res = await fetch("/api/connect", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Connection failed");
        sock.setMetrics({});
        sock.setStatus(data);
        sock.setDtcData(null);
        sock.setStats({});
        sock.setHistory({
          labels: []
        });
        sock.setAnomalies([]);
        sock.anomalyCooldownRef.current = {};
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
      if (prof?.isCustom) {
        return {
          ...base,
          vehicle,
          custom_profile: {
            name: prof.name,
            displacement_l: prof.displacement_l,
            has_turbo: prof.has_turbo,
            redline_rpm: prof.redline_rpm,
            specs: {
              cylinders: prof.specs.cylinders,
              fuel: prof.specs.fuel,
              max_boost_psi: prof.specs.max_boost_psi
            }
          }
        };
      }
      return {
        ...base,
        vehicle
      };
    };
    const connectSelected = () => {
      if (!selectedDevice) return setErrorMsg("Select a Bluetooth device first.");
      const { mode, address } = JSON.parse(selectedDevice);
      doConnect(buildConnectPayload({
        mode,
        address,
        baudrate: 38400
      }));
    };
    const connectSim = () => doConnect(buildConnectPayload({
      mode: "sim",
      address: "",
      baudrate: 38400
    }));
    const disconnect = async () => {
      try {
        const res = await fetch("/api/disconnect", {
          method: "POST"
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Disconnect failed");
        sock.setStatus(data);
        sock.setMetrics({});
        sock.setDtcData(null);
        setMode06Data(null);
        sock.setBackendAlerts([]);
      } catch (e) {
        setErrorMsg("Disconnect error: " + e.message);
      }
    };
    const readDTCs = async () => {
      setErrorMsg("");
      try {
        const res = await fetch("/api/dtcs");
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || "Failed to read DTCs");
        sock.applyDtcSnapshot(d, vehicle);
      } catch (e) {
        setErrorMsg(e.message);
      }
    };
    const clearDTCs = async () => {
      try {
        const res = await fetch("/api/dtcs/clear", {
          method: "POST"
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || "Failed to clear DTCs");
        await readDTCs();
        return true;
      } catch (e) {
        setErrorMsg(e.message);
        return false;
      }
    };
    const readMode06 = async () => {
      setErrorMsg("");
      setLoadingMode06(true);
      try {
        const res = await fetch("/api/mode06");
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || "Failed to read Mode 06 tests");
        setMode06Data(d);
      } catch (e) {
        setErrorMsg(e.message);
      } finally {
        setLoadingMode06(false);
      }
    };
    const sendRaw = async (cmdToSend) => {
      const cmd = (cmdToSend || rawCmd).trim().toUpperCase();
      if (!cmd) return;
      const safeAT = /* @__PURE__ */ new Set([
        "ATRV",
        "ATDP",
        "ATDPN",
        "ATI",
        "AT@1",
        "AT@2"
      ]);
      const safeHex = /^(03|07|0A|(01|02|03|06|07|09|0A|21|22)[0-9A-F]{2,8})$/.test(cmd);
      if (!safeAT.has(cmd) && !safeHex) {
        setErrorMsg("Console is strict read-only. Allowed: modes 01/02/03/06/07/09/0A/21/22 or read-only AT info (ATRV, ATDP, ATI).");
        return;
      }
      try {
        const res = await fetch("/api/raw", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            cmd
          })
        });
        const d = await res.json();
        if (!res.ok) throw new Error(d.detail || "Command failed");
        setRawLog((prev) => [
          {
            ts: (/* @__PURE__ */ new Date()).toLocaleTimeString(),
            ...d
          },
          ...prev
        ].slice(0, 40));
      } catch (e) {
        setRawLog((prev) => [
          {
            ts: (/* @__PURE__ */ new Date()).toLocaleTimeString(),
            cmd,
            response: "ERR: " + e.message,
            ms: 0
          },
          ...prev
        ]);
      }
    };
    const testAdapter = async () => {
      if (!sock.status.connected) return;
      setAdapterTest({
        running: true,
        results: null,
        error: null
      });
      const out = [];
      try {
        for (const cmd of [
          "ATI",
          "ATDP",
          "0100"
        ]) {
          const res = await fetch("/api/raw", {
            method: "POST",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              cmd
            })
          });
          const d = await res.json();
          if (!res.ok) throw new Error(d.detail || `${cmd} failed`);
          out.push(d);
        }
        setAdapterTest({
          running: false,
          results: out,
          error: null
        });
      } catch (e) {
        setAdapterTest({
          running: false,
          results: out.length ? out : null,
          error: e.message || "Adapter test failed"
        });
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
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            petrol_price_inr: num
          })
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
        const res = await fetch("/api/trip/reset", {
          method: "POST"
        });
        if (!res.ok) throw new Error("Failed to reset trip");
        sock.setMetrics((prev) => ({
          ...prev,
          trip_km: 0,
          trip_fuel_l: 0,
          trip_avg_kml: 0,
          trip_cost_inr: 0
        }));
        sock.resetDriveScoreState();
      } catch (e) {
        setErrorMsg(e.message);
      }
    };
    const resetPeaks = () => {
      sock.setStats({});
      sock.setHistory({
        labels: []
      });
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
      petrolPrice: sock.petrolPrice,
      setPetrolPrice: sock.setPetrolPrice,
      confirmedPetrolPrice: sock.confirmedPetrolPrice,
      mode06Data,
      loadingMode06,
      backendAlerts: sock.backendAlerts,
      adapterTest,
      setAdapterTest,
      driveScore: sock.driveScore,
      perfTimer: sock.perfTimer,
      scanDevices,
      connectSelected,
      connectSim,
      disconnect,
      readDTCs,
      clearDTCs,
      readMode06,
      sendRaw,
      testAdapter,
      updatePetrolPrice,
      resetTrip,
      resetPeaks,
      resetPerfRun: sock.resetPerfRun
    };
  }

  // static/src/hooks/useSessions.js
  var { useState: useState3, useEffect: useEffect3 } = React;
  function useSessions({ connected, mobileTab, onToast, onError }) {
    const [sessions, setSessions] = useState3([]);
    const [sessionsLoading, setSessionsLoading] = useState3(false);
    const [sessionsError, setSessionsError] = useState3(null);
    const [pendingDeleteId, setPendingDeleteId] = useState3(null);
    const fetchSessions = async () => {
      setSessionsLoading(true);
      setSessionsError(null);
      try {
        const res = await fetch("/api/sessions");
        const data = await res.json();
        if (!res.ok) throw new Error(data.detail || `Failed to load sessions (${res.status})`);
        setSessions(Array.isArray(data) ? data : data.sessions || []);
      } catch (e) {
        setSessionsError(e.message || "Failed to load sessions");
      } finally {
        setSessionsLoading(false);
      }
    };
    useEffect3(() => {
      fetchSessions();
    }, [
      connected
    ]);
    useEffect3(() => {
      if (mobileTab === "trips") fetchSessions();
    }, [
      mobileTab
    ]);
    const exportSession = async (s) => {
      if (!s || s.sample_count === 0) return;
      const url = `/api/sessions/${s.id}/export`;
      if (window.webkit?.messageHandlers?.obdBridge) {
        try {
          const res = await fetch(url);
          if (!res.ok) {
            let detail = `Export failed (${res.status})`;
            try {
              const err = await res.json();
              if (err?.detail) detail = err.detail;
            } catch {
            }
            throw new Error(detail);
          }
          onToast("Opened iOS share sheet");
        } catch (e) {
          onError(e.message || "Export failed");
        }
        return;
      }
      const a = document.createElement("a");
      a.href = url;
      a.download = "";
      document.body.appendChild(a);
      a.click();
      a.remove();
    };
    const deleteSession = async (id) => {
      try {
        const res = await fetch(`/api/sessions/${id}`, {
          method: "DELETE"
        });
        if (!res.ok) {
          let detail = `Delete failed (${res.status})`;
          try {
            const err = await res.json();
            if (err?.detail) detail = err.detail;
          } catch {
          }
          throw new Error(detail);
        }
        setPendingDeleteId(null);
        await fetchSessions();
        onToast("Session deleted");
      } catch (e) {
        setPendingDeleteId(null);
        onError(e.message || "Delete failed");
      }
    };
    return {
      sessions,
      sessionsLoading,
      sessionsError,
      pendingDeleteId,
      setSessionsError,
      setPendingDeleteId,
      fetchSessions,
      exportSession,
      deleteSession
    };
  }

  // static/src/components/HeaderBar.jsx
  function HeaderBar({ isMobileLandscape, status, activeProfile, metrics, theme, onToggleTheme, onShareSnapshot }) {
    return /* @__PURE__ */ React.createElement("header", {
      className: `${isMobileLandscape ? "hidden" : "sticky"} top-0 z-30 bg-slatebg/95 backdrop-blur px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] lg:px-0 py-2 lg:py-3 pt-[calc(0.5rem+env(safe-area-inset-top))] lg:pt-3 flex items-center justify-between gap-2 border-b border-borderc`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2 min-w-0 flex-1"
    }, /* @__PURE__ */ React.createElement("span", {
      role: "status",
      title: status.connected ? `Connected (${status.mode.toUpperCase()})` : "Disconnected",
      className: "inline-flex items-center justify-center w-5 h-5 rounded-full bg-panel border border-borderc flex-shrink-0"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "sr-only"
    }, status.connected ? "Connected" : "Disconnected"), /* @__PURE__ */ React.createElement("span", {
      className: `w-2.5 h-2.5 rounded-full ${status.connected ? "bg-emerald-400 animate-pulse" : "bg-rose-500"}`
    })), /* @__PURE__ */ React.createElement("div", {
      className: "min-w-0 flex-1"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-1.5 min-w-0"
    }, /* @__PURE__ */ React.createElement("h1", {
      className: "text-sm lg:text-xl font-bold tracking-tight text-white truncate"
    }, status.connected ? activeProfile.name : "OBD2 Monitor"), status.connected && /* @__PURE__ */ React.createElement("span", {
      className: "lg:hidden px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase bg-emerald-950/70 border border-emerald-700/60 text-emerald-300 flex-shrink-0"
    }, status.mode === "demo" ? "Demo" : status.mode.toUpperCase())), /* @__PURE__ */ React.createElement("p", {
      className: "hidden lg:block text-xs text-slate-400 mt-0.5 truncate"
    }, status.connected ? `${status.elm_version} \xB7 ${status.protocol} \xB7 ${status.supported_pid_count} PIDs` : "Disconnected. Select an adapter to connect."))), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-1 flex-shrink-0"
    }, status.connected && /* @__PURE__ */ React.createElement("span", {
      className: "px-2 py-1 rounded-full text-[11px] font-mono bg-sky-950/70 border border-sky-700/50 text-sky-300"
    }, metrics.hz != null ? metrics.hz.toFixed(1) : "--", " Hz"), /* @__PURE__ */ React.createElement("button", {
      onClick: onToggleTheme,
      title: theme === "light" ? "Switch to AMOLED dark theme" : "Switch to light theme",
      "aria-label": theme === "light" ? "Switch to AMOLED dark theme" : "Switch to light theme",
      className: "inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg border border-slate-700/80 bg-slate-900/60 hover:bg-slate-800 text-slate-300 hover:text-white"
    }, theme === "light" ? /* @__PURE__ */ React.createElement("svg", {
      "aria-hidden": "true",
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "2",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className: "w-4 h-4"
    }, /* @__PURE__ */ React.createElement("path", {
      d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"
    })) : /* @__PURE__ */ React.createElement("svg", {
      "aria-hidden": "true",
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "2",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className: "w-4 h-4"
    }, /* @__PURE__ */ React.createElement("circle", {
      cx: "12",
      cy: "12",
      r: "4"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "M12 2v2"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "M12 20v2"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "m4.93 4.93 1.41 1.41"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "m17.66 17.66 1.41 1.41"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "M2 12h2"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "M20 12h2"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "m6.34 17.66-1.41 1.41"
    }), /* @__PURE__ */ React.createElement("path", {
      d: "m19.07 4.93-1.41 1.41"
    }))), /* @__PURE__ */ React.createElement("button", {
      onClick: onShareSnapshot,
      title: "Share raw telemetry snapshot",
      "aria-label": "Share raw telemetry snapshot",
      className: "inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg bg-transparent hover:bg-slate-800/60 text-slate-300 hover:text-white"
    }, /* @__PURE__ */ React.createElement("svg", {
      "aria-hidden": "true",
      xmlns: "http://www.w3.org/2000/svg",
      viewBox: "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      strokeWidth: "2",
      strokeLinecap: "round",
      strokeLinejoin: "round",
      className: "w-4 h-4"
    }, /* @__PURE__ */ React.createElement("path", {
      d: "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"
    }), /* @__PURE__ */ React.createElement("polyline", {
      points: "16 6 12 2 8 6"
    }), /* @__PURE__ */ React.createElement("line", {
      x1: "12",
      y1: "2",
      x2: "12",
      y2: "15"
    })))));
  }

  // static/src/components/GaragePanel.jsx
  function GaragePanel({ isMobileLandscape, mobileTab, vehicle, allProfiles, activeProfile, status, connecting, scanning, devices, selectedDevice, adapterTest, petrolPrice, confirmedPetrolPrice, petrolInputRef, onSelectVehicle, onOpenAddCar, onOpenEditCar, onDeleteCustomCar, onSelectDevice, onScanDevices, onConnectSelected, onDisconnect, onConnectSim, onTestAdapter, onCloseAdapterTest, onResetPeaks, onPetrolPriceChange, onUpdatePetrolPrice }) {
    return /* @__PURE__ */ React.createElement("section", {
      "aria-label": "Garage and adapter setup",
      className: `${!isMobileLandscape && mobileTab === "garage" ? "block" : "hidden"} lg:block bg-panel border border-borderc rounded-xl p-4 lg:p-3.5 space-y-4 lg:space-y-3`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-1 lg:grid-cols-[minmax(220px,280px)_1fr_auto] gap-4 lg:gap-3 lg:items-end"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "space-y-1.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("label", {
      htmlFor: "vehicle-select",
      className: "text-[11px] font-semibold uppercase tracking-wide text-slate-400"
    }, "My Vehicles"), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-1.5"
    }, /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: onOpenAddCar,
      disabled: status.connected || connecting,
      className: "text-[11px] font-medium text-sky-300 hover:text-sky-200 px-1.5 py-0.5 rounded border border-sky-800/70 bg-sky-950/50 disabled:opacity-40"
    }, "+ Add Car"), allProfiles[vehicle]?.isCustom && /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: () => onOpenEditCar(allProfiles[vehicle].customData),
      disabled: status.connected || connecting,
      className: "text-[11px] text-slate-300 hover:text-white px-1.5 py-0.5 rounded border border-slate-700 disabled:opacity-40"
    }, "Edit"), /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: () => onDeleteCustomCar(vehicle),
      disabled: status.connected || connecting,
      className: "text-[11px] text-rose-300 hover:text-rose-200 px-1.5 py-0.5 rounded border border-rose-800/70 disabled:opacity-40"
    }, "Delete")))), /* @__PURE__ */ React.createElement("select", {
      id: "vehicle-select",
      value: vehicle,
      disabled: status.connected || connecting,
      onChange: (e) => onSelectVehicle(e.target.value),
      className: "bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 w-full disabled:opacity-60 min-h-[42px] lg:min-h-[38px]"
    }, Object.keys(allProfiles).length > 0 ? Object.values(allProfiles).map((p) => /* @__PURE__ */ React.createElement("option", {
      key: p.id,
      value: p.id
    }, p.name, p.isCustom ? " (Custom)" : "")) : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("option", {
      value: "i20_turbo_dct"
    }, "i20 Turbo DCT (1.0L T-GDi)"), /* @__PURE__ */ React.createElement("option", {
      value: "alto800"
    }, "Alto 800 (0.8L F8D)"), /* @__PURE__ */ React.createElement("option", {
      value: "generic"
    }, "Generic OBD2 (Auto-Discover)")))), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-1.5 pt-3 border-t border-slate-800/80 lg:pt-0 lg:border-t-0"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between lg:justify-start gap-2"
    }, /* @__PURE__ */ React.createElement("label", {
      htmlFor: "adapter-select",
      className: "text-[11px] font-semibold uppercase tracking-wide text-slate-400"
    }, "OBD2 Adapter"), /* @__PURE__ */ React.createElement("span", {
      className: "text-[11px] text-slate-400 font-mono"
    }, scanning ? "Searching..." : devices.length > 0 ? `${devices.length} found` : "Tap Scan")), /* @__PURE__ */ React.createElement("div", {
      className: "flex gap-2 items-center"
    }, /* @__PURE__ */ React.createElement("select", {
      id: "adapter-select",
      value: selectedDevice,
      onChange: (e) => onSelectDevice(e.target.value),
      className: "bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-base sm:text-sm text-slate-100 flex-1 min-w-0 min-h-[42px] lg:min-h-[38px]"
    }, /* @__PURE__ */ React.createElement("option", {
      value: ""
    }, devices.length === 0 ? "No adapters found" : "Select adapter..."), devices.map((d) => /* @__PURE__ */ React.createElement("option", {
      key: `${d.mode}:${d.address}`,
      value: JSON.stringify({
        mode: d.mode,
        address: d.address
      })
    }, d.name, " [", d.mode.toUpperCase(), d.rssi != null ? ` ${d.rssi} dBm` : "", d.likely_obd ? ", OBD" : "", "]"))), /* @__PURE__ */ React.createElement("button", {
      onClick: onScanDevices,
      disabled: scanning,
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2 text-sm font-medium text-slate-100 min-h-[42px] lg:min-h-[38px] shrink-0 whitespace-nowrap disabled:opacity-50"
    }, scanning ? "Scanning..." : "Scan"))), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-2 lg:space-y-1.5 pt-3 border-t border-slate-800/80 lg:pt-0 lg:border-t-0"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "hidden lg:block text-[11px] font-semibold uppercase tracking-wide text-slate-400"
    }, "Actions"), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-2 lg:space-y-0 lg:flex lg:items-center lg:gap-2"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 gap-2 lg:flex lg:gap-2"
    }, /* @__PURE__ */ React.createElement("button", {
      onClick: onConnectSelected,
      disabled: status.connected || connecting,
      className: "bg-sky-700 hover:bg-sky-600 text-white font-semibold rounded-lg px-4 py-2 text-sm min-h-[42px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40"
    }, connecting ? "Connecting..." : "Connect"), /* @__PURE__ */ React.createElement("button", {
      onClick: onDisconnect,
      disabled: !status.connected,
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3.5 py-2 text-sm text-slate-100 min-h-[42px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40"
    }, "Disconnect")), /* @__PURE__ */ React.createElement("div", {
      className: `grid ${!window.webkit?.messageHandlers?.obdBridge ? "grid-cols-3" : "grid-cols-2"} gap-2 lg:flex lg:gap-2`
    }, !window.webkit?.messageHandlers?.obdBridge && /* @__PURE__ */ React.createElement("button", {
      onClick: onConnectSim,
      disabled: connecting,
      className: `border rounded-lg px-3 py-2 text-sm min-h-[40px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40 ${status.connected && status.mode === "sim" ? "bg-emerald-950/70 border-emerald-600/70 text-emerald-200" : "bg-slate-800/70 hover:bg-slate-700 border-slate-700 text-slate-200"}`
    }, status.connected && status.mode === "sim" ? "Demo (ON)" : "Demo"), /* @__PURE__ */ React.createElement("button", {
      onClick: onTestAdapter,
      disabled: !status.connected || adapterTest.running,
      className: "bg-slate-800/70 hover:bg-slate-700 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 min-h-[40px] lg:min-h-[38px] whitespace-nowrap disabled:opacity-40"
    }, adapterTest.running ? "Testing..." : "Test Adapter"), /* @__PURE__ */ React.createElement("button", {
      onClick: onResetPeaks,
      className: "bg-slate-800/70 hover:bg-slate-700 border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-200 min-h-[40px] lg:min-h-[38px] whitespace-nowrap"
    }, "Reset stats"))))), (adapterTest.results || adapterTest.error) && /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg/90 border border-slate-700/80 rounded-lg p-2.5 text-xs font-mono space-y-1"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-[11px] font-sans font-semibold text-sky-300"
    }, "Adapter Self-Test (ATI / ATDP / 0100)"), /* @__PURE__ */ React.createElement("button", {
      onClick: onCloseAdapterTest,
      className: "text-[11px] text-slate-400 hover:text-slate-200"
    }, "Close")), adapterTest.error && /* @__PURE__ */ React.createElement("div", {
      className: "text-rose-300"
    }, adapterTest.error), adapterTest.results?.map((r, i) => /* @__PURE__ */ React.createElement("div", {
      key: i,
      className: "text-slate-300 break-all"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-sky-400"
    }, r.cmd), ": ", /* @__PURE__ */ React.createElement("span", {
      className: "text-emerald-300"
    }, r.response || "(empty)"), " ", /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-500"
    }, "(", r.ms, "ms)")))), activeProfile.specs && /* @__PURE__ */ React.createElement("div", {
      className: "pt-3 border-t border-slate-800/80 space-y-1.5 lg:space-y-0 lg:flex lg:items-center lg:gap-2"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "block lg:inline text-[10px] font-semibold uppercase tracking-wide text-slate-400 shrink-0"
    }, "Engine Specs"), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 md:grid-cols-3 gap-1.5 lg:flex-1 lg:flex lg:flex-wrap lg:gap-2"
    }, [
      {
        k: "Engine",
        v: `${activeProfile.specs.cylinders}-cyl \xB7 ${activeProfile.displacement_l}L`
      },
      {
        k: "Setup",
        v: `${activeProfile.specs.aspiration} ${activeProfile.specs.injection}`
      },
      {
        k: "Idle",
        v: `${activeProfile.specs.idle_rpm_min}\u2013${activeProfile.specs.idle_rpm_max} rpm`
      },
      {
        k: "Coolant",
        v: `\u2264${activeProfile.specs.coolant_max}\xB0C`
      },
      {
        k: "IAT warn",
        v: `>${activeProfile.specs.iat_warn_c}\xB0C`
      },
      ...activeProfile.has_turbo && activeProfile.specs.max_boost_psi ? [
        {
          k: "Max boost",
          v: `${activeProfile.specs.max_boost_psi} psi`
        }
      ] : [
        {
          k: "Idle MAP",
          v: `\u2264${activeProfile.specs.idle_map_max_kpa} kPa`
        }
      ]
    ].map((s) => /* @__PURE__ */ React.createElement("div", {
      key: s.k,
      className: "min-w-0 bg-slatebg/80 border border-slate-800 rounded-lg px-2.5 py-1.5 lg:px-3 lg:py-1 font-mono flex flex-col items-start gap-0.5 lg:flex-row lg:items-center lg:justify-between lg:flex-1 lg:whitespace-nowrap lg:gap-2"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-[10px] lg:text-[11px] font-sans lg:font-mono text-slate-400 leading-none"
    }, s.k), /* @__PURE__ */ React.createElement("span", {
      className: "text-[11px] text-slate-200 font-medium leading-tight tabular-nums"
    }, s.v))))), /* @__PURE__ */ React.createElement("div", {
      className: "pt-3 border-t border-slate-800/80 flex items-center justify-between lg:justify-start gap-3"
    }, /* @__PURE__ */ React.createElement("label", {
      htmlFor: "petrol-price",
      className: "text-[11px] font-semibold uppercase tracking-wide text-slate-400"
    }, "Fuel Price (\u20B9/L)"), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2"
    }, /* @__PURE__ */ React.createElement("input", {
      ref: petrolInputRef,
      id: "petrol-price",
      type: "number",
      min: "1",
      step: "0.5",
      value: petrolPrice,
      onChange: (e) => onPetrolPriceChange(e.target.value),
      onBlur: (e) => onUpdatePetrolPrice(e.target.value),
      onKeyDown: (e) => e.key === "Enter" && onUpdatePetrolPrice(e.target.value),
      className: "w-24 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-slate-100 text-base sm:text-sm min-h-[40px] lg:min-h-[36px]"
    }), /* @__PURE__ */ React.createElement("span", {
      className: "text-[11px] font-mono text-slate-400"
    }, "Active: \u20B9", confirmedPetrolPrice, "/L"))), status.connected && (status.capabilities?.ignition || status.capabilities?.fuel_type || status.capabilities?.direct_injection || status.capabilities?.turbo_detected) && /* @__PURE__ */ React.createElement("div", {
      className: "pt-2.5 border-t border-slate-800/70 flex flex-wrap items-center gap-1.5 text-[11px] font-mono"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-[10px] font-sans font-semibold uppercase tracking-wide text-slate-400 mr-1"
    }, "Detected"), status.capabilities?.ignition && /* @__PURE__ */ React.createElement("span", {
      className: "px-2 py-0.5 rounded bg-slatebg border border-slate-800 text-slate-300"
    }, status.capabilities.ignition === "compression" ? "Diesel (CI)" : "Spark (SI)"), status.capabilities?.fuel_type && /* @__PURE__ */ React.createElement("span", {
      className: "px-2 py-0.5 rounded bg-slatebg border border-slate-800 text-slate-300"
    }, status.capabilities.fuel_type), status.capabilities?.direct_injection && /* @__PURE__ */ React.createElement("span", {
      className: "px-2 py-0.5 rounded bg-slatebg border border-slate-800 text-slate-300"
    }, "Direct Inj"), status.capabilities?.turbo_detected && /* @__PURE__ */ React.createElement("span", {
      className: "px-2 py-0.5 rounded bg-emerald-950/60 border border-emerald-700/60 text-emerald-200"
    }, "Boost detected")));
  }

  // static/src/components/BlockGauge.jsx
  function BlockGauge({ value, min = 0, max = 100, segments = 10, getColor }) {
    const hasVal = typeof value === "number" && Number.isFinite(value);
    const rawPct = hasVal && max > min ? (value - min) / (max - min) : 0;
    const pct = Math.max(0, Math.min(1, rawPct));
    const activeCount = hasVal ? Math.round(pct * segments) : 0;
    const activeColor = hasVal ? getColor ? getColor(pct, value) : "bg-sky-400" : "";
    return /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-1 mt-1.5",
      "aria-hidden": "true"
    }, Array.from({
      length: segments
    }, (_, idx) => /* @__PURE__ */ React.createElement("span", {
      key: idx,
      className: `h-2 rounded-[2px] flex-1 transition-colors duration-150 ${idx < activeCount ? activeColor : "bg-slate-200 dark:bg-slate-800/80"}`
    })));
  }

  // static/src/charts/LineChartCanvas.jsx
  var { useEffect: useEffect4, useRef: useRef2 } = React;
  function filterActiveSeries(series, history, hasTurbo) {
    return series.filter((s) => {
      if (s.onlyTurbo && !hasTurbo) return false;
      if (s.onlyNA && hasTurbo) return false;
      const arr = history[s.key];
      if (!arr || !arr.some((v) => typeof v === "number" && Number.isFinite(v))) return false;
      if (s.hideIfAbove != null) {
        const finite = arr.filter((v) => typeof v === "number" && Number.isFinite(v));
        if (finite.length > 0 && finite.every((v) => v >= s.hideIfAbove)) return false;
      }
      return true;
    });
  }
  function getChartThemeColors(theme) {
    const isLight = theme === "light";
    return {
      tick: isLight ? "#475569" : "#94a3b8",
      grid: isLight ? "#e2e8f0" : "#1c2430",
      legend: isLight ? "#334155" : "#94a3b8"
    };
  }
  function applyChartTheme(chart, theme) {
    if (!chart) return;
    const c = getChartThemeColors(theme);
    if (chart.options.plugins?.legend?.labels) {
      chart.options.plugins.legend.labels.color = c.legend;
    }
    const { x, y, y1 } = chart.options.scales || {};
    if (x) {
      if (x.ticks) x.ticks.color = c.tick;
      if (x.grid) x.grid.color = c.grid;
    }
    if (y) {
      if (y.ticks) y.ticks.color = c.tick;
      if (y.grid) y.grid.color = c.grid;
      if (y.title) y.title.color = c.tick;
    }
    if (y1) {
      if (y1.ticks) y1.ticks.color = c.tick;
      if (y1.title) y1.title.color = c.tick;
    }
    chart.update("none");
  }
  function LineChartCanvas({ mode = "group", history, chartGroup, selectedKeys = [], normalize = false, paused, label, hasTurbo, pidCatalog = [], theme }) {
    const canvasRef = useRef2(null);
    const chartRef = useRef2(null);
    const rawMapRef = useRef2({});
    const isCustom = mode === "custom";
    useEffect4(() => {
      const ctx = canvasRef.current.getContext("2d");
      const grp = !isCustom ? CHART_GROUPS[chartGroup] || CHART_GROUPS.drive : null;
      const c = getChartThemeColors(theme);
      const plugins = {
        legend: {
          labels: {
            color: c.legend,
            boxWidth: 12,
            font: {
              size: 11
            }
          }
        }
      };
      if (isCustom) {
        plugins.tooltip = {
          callbacks: {
            label: (ctxItem) => {
              const ds = ctxItem.dataset;
              const raw = rawMapRef.current[ds.key]?.[ctxItem.dataIndex];
              const unit = ds.unit ? ` ${ds.unit}` : "";
              if (raw == null || !Number.isFinite(raw)) return `${ds.label}: --`;
              return `${ds.label}: ${Number(raw).toFixed(2).replace(/\.00$/, "")}${unit}`;
            }
          }
        };
      }
      chartRef.current = new Chart(ctx, {
        type: "line",
        data: {
          labels: [],
          datasets: []
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          animation: false,
          interaction: {
            mode: "index",
            intersect: false
          },
          plugins,
          scales: {
            x: {
              ticks: {
                color: c.tick,
                maxTicksLimit: 8,
                font: {
                  size: 10
                }
              },
              grid: {
                color: c.grid
              }
            },
            y: {
              type: "linear",
              position: "left",
              min: grp?.yMin,
              max: grp?.yMax,
              title: grp?.yLabel ? {
                display: true,
                text: grp.yLabel,
                color: c.tick,
                font: {
                  size: 10
                }
              } : {
                display: false
              },
              ticks: {
                color: c.tick,
                font: {
                  size: 10
                }
              },
              grid: {
                color: c.grid
              }
            },
            y1: {
              type: "linear",
              position: "right",
              display: false,
              min: grp?.y1Min,
              max: grp?.y1Max,
              title: grp?.y1Label ? {
                display: true,
                text: grp.y1Label,
                color: c.tick,
                font: {
                  size: 10
                }
              } : {
                display: false
              },
              ticks: {
                color: c.tick,
                font: {
                  size: 10
                }
              },
              grid: {
                drawOnChartArea: false
              }
            }
          }
        }
      });
      return () => chartRef.current?.destroy();
    }, [
      isCustom ? "custom" : chartGroup
    ]);
    useEffect4(() => {
      applyChartTheme(chartRef.current, theme);
    }, [
      theme,
      isCustom ? "custom" : chartGroup
    ]);
    useEffect4(() => {
      if (paused || !chartRef.current) return;
      const labels = history.labels || [];
      if (!isCustom) {
        const grp = CHART_GROUPS[chartGroup] || CHART_GROUPS.drive;
        const activeSeries = filterActiveSeries(grp.series, history, hasTurbo);
        const hasY1 = activeSeries.some((s) => s.yAxisID === "y1");
        chartRef.current.options.scales.y1.display = hasY1;
        chartRef.current.data.labels = labels;
        chartRef.current.data.datasets = activeSeries.map((s) => ({
          label: s.label,
          data: history[s.key] || [],
          borderColor: s.color,
          backgroundColor: s.color + "22",
          borderWidth: 2,
          pointRadius: 0,
          spanGaps: true,
          tension: 0.2,
          yAxisID: s.yAxisID
        }));
        chartRef.current.update("none");
        return;
      }
      const activeMeta = selectedKeys.filter((k) => Array.isArray(history[k]) && history[k].some((v) => typeof v === "number" && Number.isFinite(v))).map((k, idx) => {
        const p = pidCatalog.find((x) => x.key === k);
        return {
          key: k,
          label: p ? `${p.label}${p.unit ? ` (${p.unit})` : ""}` : k,
          unit: p?.unit || "",
          color: CUSTOM_PALETTE[idx % CUSTOM_PALETTE.length]
        };
      });
      const unitOrder = [];
      for (const m of activeMeta) {
        if (!unitOrder.includes(m.unit)) unitOrder.push(m.unit);
      }
      const rawMap = {};
      const datasets = activeMeta.map((m) => {
        const arr = history[m.key] || [];
        rawMap[m.key] = arr;
        let data = arr;
        let yAxisID = "y";
        if (normalize) {
          const finite = arr.filter((v) => typeof v === "number" && Number.isFinite(v));
          const mn = Math.min(...finite);
          const mx = Math.max(...finite);
          const span = mx - mn;
          data = arr.map((v) => typeof v === "number" && Number.isFinite(v) ? span > 0 ? (v - mn) / span * 100 : 50 : null);
        } else {
          yAxisID = unitOrder.indexOf(m.unit) === 0 ? "y" : "y1";
        }
        return {
          key: m.key,
          unit: m.unit,
          label: m.label,
          data,
          borderColor: m.color,
          backgroundColor: m.color + "22",
          borderWidth: 2,
          pointRadius: 0,
          spanGaps: true,
          tension: 0.2,
          yAxisID
        };
      });
      rawMapRef.current = rawMap;
      const tickColor = getChartThemeColors(theme).tick;
      const ySc = chartRef.current.options.scales.y;
      const y1Sc = chartRef.current.options.scales.y1;
      if (normalize) {
        ySc.min = 0;
        ySc.max = 100;
        ySc.title = {
          display: true,
          text: "%",
          color: tickColor,
          font: {
            size: 10
          }
        };
        y1Sc.display = false;
      } else {
        ySc.min = void 0;
        ySc.max = void 0;
        ySc.title = unitOrder[0] ? {
          display: true,
          text: unitOrder[0],
          color: tickColor,
          font: {
            size: 10
          }
        } : {
          display: false
        };
        const hasY1 = datasets.some((d) => d.yAxisID === "y1");
        y1Sc.display = hasY1;
        y1Sc.title = unitOrder[1] ? {
          display: true,
          text: unitOrder[1],
          color: tickColor,
          font: {
            size: 10
          }
        } : {
          display: false
        };
      }
      chartRef.current.data.labels = labels;
      chartRef.current.data.datasets = datasets;
      chartRef.current.update("none");
    }, [
      history,
      isCustom,
      chartGroup,
      selectedKeys,
      normalize,
      paused,
      hasTurbo,
      pidCatalog,
      theme
    ]);
    return /* @__PURE__ */ React.createElement("div", {
      className: isCustom ? "h-56 md:h-60 w-full" : "h-52 md:h-56 w-full"
    }, /* @__PURE__ */ React.createElement("canvas", {
      ref: canvasRef,
      role: "img",
      "aria-label": isCustom ? "Custom compare chart" : `${label || "Telemetry"} chart`
    }));
  }

  // static/src/components/LiveChartsPanel.jsx
  function LiveChartsPanel({ liveSubTab, history, chartPaused, onToggleChartPaused, customOpen, onToggleCustomOpen, customKeys, onToggleCustomKey, customNorm, onToggleCustomNorm, pidCatalog, activeProfile, theme }) {
    const availKeys = Object.keys(history).filter((k) => k !== "labels" && Array.isArray(history[k]) && history[k].some((v) => typeof v === "number" && Number.isFinite(v)));
    const selectedActive = customKeys.filter((k) => availKeys.includes(k));
    const distinctUnits = new Set(selectedActive.map((k) => pidCatalog.find((p) => p.key === k)?.unit || ""));
    const visibleGroups = Object.entries(CHART_GROUPS).filter(([, g]) => filterActiveSeries(g.series, history, activeProfile.has_turbo).length > 0);
    return /* @__PURE__ */ React.createElement("div", {
      className: `${liveSubTab === "charts" ? "block" : "hidden"} lg:block lg:col-span-7 space-y-3`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-borderc rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-xs font-semibold text-slate-200"
    }, "Live charts"), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2"
    }, /* @__PURE__ */ React.createElement("button", {
      "aria-expanded": customOpen,
      onClick: onToggleCustomOpen,
      className: `px-3 py-1.5 rounded-lg text-xs border min-h-[36px] ${customOpen ? "bg-sky-900/60 border-sky-500 text-sky-200" : "border-slate-700 bg-slatebg text-slate-300"}`
    }, "Custom compare"), /* @__PURE__ */ React.createElement("button", {
      "aria-pressed": chartPaused,
      onClick: onToggleChartPaused,
      className: `px-3 py-1.5 rounded-lg text-xs border min-h-[36px] ${chartPaused ? "bg-amber-950/60 border-amber-600 text-amber-200" : "border-slate-700 bg-slatebg text-slate-300"}`
    }, chartPaused ? "Resume" : "Pause"))), customOpen && /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-sky-800/70 rounded-xl p-3.5 space-y-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-xs font-semibold text-sky-200"
    }, "Custom compare"), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2"
    }, distinctUnits.size > 2 && !customNorm && /* @__PURE__ */ React.createElement("span", {
      className: "text-[11px] text-amber-300"
    }, "3+ units: normalize recommended"), /* @__PURE__ */ React.createElement("button", {
      "aria-pressed": customNorm,
      onClick: onToggleCustomNorm,
      className: `px-2.5 py-1 rounded-md text-[11px] font-medium border min-h-[30px] ${customNorm ? "bg-sky-900/60 border-sky-500 text-sky-200" : "bg-slatebg border-slate-700 text-slate-300"}`
    }, "Normalize 0\u2013100%"))), availKeys.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-slate-400"
    }, "Connect and poll to pick active metrics.") : /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap gap-1.5"
    }, availKeys.map((k) => {
      const p = pidCatalog.find((x) => x.key === k);
      const active = customKeys.includes(k);
      return /* @__PURE__ */ React.createElement("button", {
        key: k,
        "aria-pressed": active,
        onClick: () => onToggleCustomKey(k),
        className: `px-2.5 py-1 rounded-md text-[11px] font-mono border min-h-[30px] ${active ? "bg-sky-800/70 border-sky-500 text-white" : "bg-slatebg border-slate-700 text-slate-400 hover:text-slate-200"}`
      }, p ? p.label : k);
    })), selectedActive.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-slate-400"
    }, "Select one or more metrics above to plot.") : /* @__PURE__ */ React.createElement(LineChartCanvas, {
      mode: "custom",
      history,
      selectedKeys: selectedActive,
      normalize: customNorm,
      paused: chartPaused,
      pidCatalog,
      theme
    }))), visibleGroups.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-borderc rounded-xl p-4 text-xs text-slate-400"
    }, "No chart data yet. Connect and start polling to plot active metrics.") : visibleGroups.map(([key, g]) => {
      let b1s2Note = null;
      if (key === "o2_cat") {
        const b1s2Arr = (history.o2_b1s2 || []).filter((v) => typeof v === "number" && Number.isFinite(v));
        if (b1s2Arr.length === 0) {
          b1s2Note = "O2 B1S2 (0115): not reported by ECU";
        } else if (b1s2Arr.every((v) => v >= 1.26)) {
          const last = b1s2Arr[b1s2Arr.length - 1];
          b1s2Note = `O2 B1S2 (0115) hidden: ${last.toFixed(3)} V (0xFF no signal / single-O2 calibration)`;
        }
      }
      return /* @__PURE__ */ React.createElement("div", {
        key,
        className: "bg-panel border border-borderc rounded-xl p-3.5 space-y-2"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "flex flex-wrap items-baseline justify-between gap-2"
      }, /* @__PURE__ */ React.createElement("span", {
        className: "text-xs font-semibold text-slate-200"
      }, g.label), g.subtitle && /* @__PURE__ */ React.createElement("span", {
        className: "text-[11px] text-slate-400"
      }, g.subtitle)), b1s2Note && /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] font-mono text-amber-300 bg-amber-950/40 border border-amber-800/50 rounded-md px-2.5 py-1"
      }, b1s2Note), /* @__PURE__ */ React.createElement(LineChartCanvas, {
        mode: "group",
        history,
        chartGroup: key,
        paused: chartPaused,
        label: g.label,
        hasTurbo: activeProfile.has_turbo,
        theme
      }));
    }));
  }

  // static/src/components/MechanicWorkbench.jsx
  function MechanicWorkbench({ liveSubTab, rightTab, onSelectRightTab, visiblePids, showUnsupported, onToggleShowUnsupported, metrics, stats, severityMap, activeProfile, redFlags, anomalies, rawCmd, rawLog, onRawCmdChange, onSendRaw }) {
    return /* @__PURE__ */ React.createElement("div", {
      className: `${liveSubTab === "mechanic" ? "flex" : "hidden"} lg:flex lg:col-span-5 lg:sticky lg:top-4 bg-panel border border-borderc rounded-xl p-3.5 md:p-4 flex-col`
    }, /* @__PURE__ */ React.createElement("div", {
      role: "tablist",
      "aria-label": "Debug views",
      className: "flex flex-wrap gap-1.5 border-b border-borderc pb-2.5 mb-3"
    }, [
      {
        id: "pids",
        label: "PIDs"
      },
      {
        id: "anomalies",
        label: `Alerts (${redFlags.length + anomalies.length})`
      },
      {
        id: "console",
        label: "Console"
      }
    ].map((t) => /* @__PURE__ */ React.createElement("button", {
      key: t.id,
      role: "tab",
      "aria-selected": rightTab === t.id,
      onClick: () => onSelectRightTab(t.id),
      className: `px-3 py-1.5 rounded-lg text-xs font-medium border min-h-[36px] ${rightTab === t.id ? "bg-sky-900/60 border-sky-500 text-sky-200" : "bg-slatebg border-slate-700 text-slate-400"}`
    }, t.label))), rightTab === "pids" && /* @__PURE__ */ React.createElement("div", {
      className: "flex-1 lg:overflow-auto lg:max-h-[calc(100vh-12rem)]"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex justify-between items-center mb-2 text-xs text-slate-400"
    }, /* @__PURE__ */ React.createElement("span", null, "Showing ", visiblePids.length, " PIDs"), /* @__PURE__ */ React.createElement("label", {
      className: "inline-flex items-center gap-2 py-1 cursor-pointer"
    }, /* @__PURE__ */ React.createElement("input", {
      type: "checkbox",
      checked: showUnsupported,
      onChange: (e) => onToggleShowUnsupported(e.target.checked),
      className: "w-4 h-4 accent-sky-500"
    }), "Show unsupported")), /* @__PURE__ */ React.createElement("div", {
      className: "lg:hidden space-y-2"
    }, visiblePids.map((p) => {
      const v = metrics[p.key];
      const st = stats[p.key];
      const sev = v != null ? severityMap.get(p.key) : null;
      const valColor = sev === "error" ? "text-rose-400" : sev === "warn" ? "text-amber-400" : "text-sky-300";
      const guide = getPidGuide(p.key, activeProfile);
      return /* @__PURE__ */ React.createElement("div", {
        key: p.key,
        className: "bg-slatebg border border-borderc rounded-lg p-2.5"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "flex justify-between items-baseline gap-2"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "text-xs font-semibold text-slate-100"
      }, p.label, " ", /* @__PURE__ */ React.createElement("span", {
        className: "font-mono text-[10px] text-slate-400"
      }, p.pid)), /* @__PURE__ */ React.createElement("div", {
        className: `font-mono text-sm font-bold whitespace-nowrap ${valColor}`
      }, v != null ? `${formatPidValue(p.key, v)} ${p.unit}` : "--")), /* @__PURE__ */ React.createElement("div", {
        className: "flex justify-between items-baseline gap-2 mt-1"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] text-slate-400 leading-tight"
      }, guide), /* @__PURE__ */ React.createElement("div", {
        className: "font-mono text-[10px] text-slate-400 whitespace-nowrap"
      }, st ? `${formatPidValue(p.key, st.min)} / ${formatPidValue(p.key, st.max)}` : "--")));
    })), /* @__PURE__ */ React.createElement("table", {
      className: "hidden lg:table w-full text-xs font-mono"
    }, /* @__PURE__ */ React.createElement("thead", {
      className: "text-slate-400 border-b border-borderc"
    }, /* @__PURE__ */ React.createElement("tr", null, /* @__PURE__ */ React.createElement("th", {
      className: "text-left py-1.5 pr-3 whitespace-nowrap"
    }, "PID"), /* @__PURE__ */ React.createElement("th", {
      className: "text-left py-1.5 pr-2"
    }, "Metric"), /* @__PURE__ */ React.createElement("th", {
      className: "text-right py-1.5 pl-3 whitespace-nowrap"
    }, "Val"), /* @__PURE__ */ React.createElement("th", {
      className: "text-right py-1.5 pl-3 whitespace-nowrap"
    }, "Min / Max"))), /* @__PURE__ */ React.createElement("tbody", {
      className: "divide-y divide-slate-800/70"
    }, visiblePids.map((p) => {
      const v = metrics[p.key];
      const st = stats[p.key];
      const sev = v != null ? severityMap.get(p.key) : null;
      const valColor = sev === "error" ? "text-rose-400" : sev === "warn" ? "text-amber-400" : "text-sky-300";
      const guide = getPidGuide(p.key, activeProfile);
      return /* @__PURE__ */ React.createElement("tr", {
        key: p.key,
        className: "hover:bg-slate-800/40 align-top"
      }, /* @__PURE__ */ React.createElement("td", {
        className: "py-2 pr-3 text-slate-400 whitespace-nowrap"
      }, p.pid), /* @__PURE__ */ React.createElement("td", {
        className: "py-2 font-sans text-slate-200 pr-2"
      }, /* @__PURE__ */ React.createElement("div", null, p.label), guide && /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] text-slate-400 leading-tight"
      }, guide)), /* @__PURE__ */ React.createElement("td", {
        className: `py-2 pl-3 text-right font-semibold whitespace-nowrap ${valColor}`
      }, v != null ? `${formatPidValue(p.key, v)} ${p.unit}` : "--"), /* @__PURE__ */ React.createElement("td", {
        className: "py-2 pl-3 text-right text-slate-400 whitespace-nowrap"
      }, st ? `${formatPidValue(p.key, st.min)} / ${formatPidValue(p.key, st.max)}` : "--"));
    })))), rightTab === "anomalies" && /* @__PURE__ */ React.createElement("div", {
      className: "flex-1 lg:overflow-auto lg:max-h-[calc(100vh-12rem)] space-y-2 text-xs"
    }, redFlags.length > 0 && /* @__PURE__ */ React.createElement("div", {
      className: "space-y-1.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-amber-300 font-semibold"
    }, "Active red flags"), redFlags.map((f, idx) => /* @__PURE__ */ React.createElement("div", {
      key: idx,
      className: `px-2.5 py-1.5 rounded-lg border ${SEVERITY_STYLES[normalizeSeverity(f.severity)] || SEVERITY_STYLES.warn}`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "font-semibold"
    }, f.title), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] opacity-90"
    }, f.description)))), anomalies.length === 0 && redFlags.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400"
    }, "No red flags or alerts.") : /* @__PURE__ */ React.createElement("div", {
      className: "space-y-1 font-mono"
    }, anomalies.map((a, idx) => {
      const lvl = normalizeSeverity(a.level);
      return /* @__PURE__ */ React.createElement("div", {
        key: a.id || idx,
        className: "px-2.5 py-1.5 rounded-lg bg-slatebg border border-borderc flex gap-2"
      }, /* @__PURE__ */ React.createElement("span", {
        className: "text-slate-400"
      }, a.ts), /* @__PURE__ */ React.createElement("span", {
        className: lvl === "error" ? "text-rose-400" : lvl === "warn" ? "text-amber-400" : "text-sky-400"
      }, "[", lvl.toUpperCase(), "]"), /* @__PURE__ */ React.createElement("span", {
        className: "text-slate-200"
      }, a.text));
    }))), rightTab === "console" && /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-col gap-2.5 text-xs"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex gap-1.5 flex-wrap"
    }, [
      "ATRV",
      "ATDP",
      "0100",
      "0120",
      "0140",
      "0101",
      "0902"
    ].map((c) => /* @__PURE__ */ React.createElement("button", {
      key: c,
      onClick: () => {
        onRawCmdChange(c);
        onSendRaw(c);
      },
      className: "px-2.5 py-1.5 rounded-md bg-slatebg border border-slate-700 font-mono text-slate-300 hover:border-sky-500 min-h-[34px]"
    }, c))), /* @__PURE__ */ React.createElement("div", {
      className: "flex gap-2"
    }, /* @__PURE__ */ React.createElement("input", {
      "aria-label": "Raw AT or OBD hex command",
      value: rawCmd,
      onChange: (e) => onRawCmdChange(e.target.value),
      onKeyDown: (e) => e.key === "Enter" && onSendRaw(),
      placeholder: "AT or OBD hex (e.g. 010C, 2101)",
      className: "flex-1 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-base sm:text-xs text-slate-100 min-h-[38px]"
    }), /* @__PURE__ */ React.createElement("button", {
      onClick: () => onSendRaw(),
      className: "bg-sky-700 hover:bg-sky-600 text-white px-3.5 py-1.5 rounded-lg font-medium min-h-[38px]"
    }, "Send")), /* @__PURE__ */ React.createElement("div", {
      className: "lg:overflow-auto lg:max-h-[calc(100vh-18rem)] space-y-1 font-mono bg-slatebg border border-borderc rounded-lg p-2"
    }, rawLog.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400"
    }, "Type a read-only AT or OBD hex command (e.g. ATRV, 010C, 2101).") : rawLog.map((item, idx) => /* @__PURE__ */ React.createElement("div", {
      key: idx,
      className: "border-b border-slate-800/60 pb-1"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-400"
    }, item.ts), " ", /* @__PURE__ */ React.createElement("span", {
      className: "text-sky-400"
    }, "> ", item.cmd), " ", /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-400"
    }, "(", item.ms, "ms)"), /* @__PURE__ */ React.createElement("div", {
      className: "text-emerald-300 break-all"
    }, item.response || "(empty)"))))));
  }

  // static/src/components/LiveView.jsx
  function LiveView({ isMobileLandscape, mobileTab, liveSubTab, onSelectLiveSubTab, status, connecting, activeProfile, metrics, stats, confirmedPetrolPrice, driveScore, perfTimer, redFlags, anomalies, history, chartPaused, onToggleChartPaused, customOpen, onToggleCustomOpen, customKeys, onToggleCustomKey, customNorm, onToggleCustomNorm, pidCatalog, theme, rightTab, onSelectRightTab, visiblePids, showUnsupported, onToggleShowUnsupported, severityMap, rawCmd, rawLog, onRawCmdChange, onSendRaw, onGoToGarage, onConnectSim, onResetTrip, onResetPerfRun }) {
    const kpiCards = [
      {
        key: "rpm",
        label: "Engine RPM",
        unit: "rpm",
        fmt: (v) => Math.round(v),
        color: "text-sky-400",
        min: 0,
        max: activeProfile.redline_rpm || 6500,
        getColor: (pct) => pct > 0.9 ? "bg-rose-500" : pct > 0.78 ? "bg-amber-400" : "bg-sky-400"
      },
      {
        key: "speed",
        label: "Speed",
        unit: "km/h",
        fmt: (v) => Math.round(v),
        color: "text-emerald-400",
        min: 0,
        max: 160,
        getColor: () => "bg-emerald-400"
      },
      ...activeProfile.has_turbo ? [
        {
          key: "boost_psi",
          label: "Boost",
          unit: "psi",
          fmt: (v) => v.toFixed(1),
          color: "text-rose-400",
          min: -10,
          max: activeProfile.specs?.max_boost_psi || 18,
          getColor: (pct) => pct > 0.85 ? "bg-rose-500" : pct > 0.65 ? "bg-amber-400" : "bg-rose-400"
        }
      ] : [
        {
          key: "engine_load",
          label: "Load",
          unit: "%",
          fmt: (v) => Math.round(v),
          color: "text-rose-400",
          min: 0,
          max: 100,
          getColor: (pct) => pct > 0.85 ? "bg-rose-500" : pct > 0.65 ? "bg-amber-400" : "bg-rose-400"
        }
      ],
      {
        key: "coolant_temp",
        label: "Coolant",
        unit: "\xB0C",
        fmt: (v) => Math.round(v),
        color: "text-amber-400",
        min: 40,
        max: 115,
        getColor: (_, v) => v > 103 ? "bg-rose-500" : v < 70 ? "bg-sky-400" : "bg-emerald-400"
      },
      {
        key: "battery_v",
        label: "Battery",
        unit: "V",
        fmt: (v) => v.toFixed(1),
        color: "text-purple-400",
        min: 11.5,
        max: 15,
        getColor: (_, v) => v < 12.1 ? "bg-rose-500" : v > 14.7 ? "bg-amber-400" : v >= 13 && v <= 14.6 ? "bg-emerald-400" : "bg-sky-400"
      },
      {
        key: "fuel_lph",
        label: "Burn rate",
        unit: "L/h",
        fmt: (v) => v.toFixed(2),
        color: "text-cyan-400",
        min: 0,
        max: 12,
        getColor: (pct) => pct > 0.8 ? "bg-rose-500" : pct > 0.5 ? "bg-amber-400" : "bg-cyan-400"
      }
    ];
    return /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement("div", {
      className: `${isMobileLandscape || mobileTab === "live" ? "block" : "hidden"} lg:block space-y-3 md:space-y-4`
    }, !status.connected && /* @__PURE__ */ React.createElement("div", {
      className: "bg-sky-950/50 border border-sky-700/60 rounded-xl p-2.5 md:p-3 flex flex-wrap items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-sky-100 min-w-0"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "font-semibold text-white"
    }, activeProfile.name), /* @__PURE__ */ React.createElement("span", {
      className: "text-sky-200/80"
    }, " \xB7 Connect Adapter / Try Demo")), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2 shrink-0"
    }, /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: onGoToGarage,
      className: "lg:hidden bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-100 text-xs font-semibold px-3 py-1.5 rounded-lg min-h-[34px]"
    }, "Connect Adapter"), /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: onConnectSim,
      disabled: connecting,
      className: "bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold px-3 py-1.5 rounded-lg min-h-[34px] disabled:opacity-40"
    }, "Try Demo"))), /* @__PURE__ */ React.createElement("div", {
      role: "tablist",
      "aria-label": "Live views",
      className: `${isMobileLandscape ? "hidden" : "lg:hidden"} grid grid-cols-3 gap-1 bg-panel border border-borderc rounded-xl p-1`
    }, [
      {
        id: "overview",
        label: "Overview"
      },
      {
        id: "charts",
        label: "Charts"
      },
      {
        id: "mechanic",
        label: redFlags.length + anomalies.length > 0 ? `Mechanic\xB7${redFlags.length + anomalies.length}` : "Mechanic"
      }
    ].map((st) => /* @__PURE__ */ React.createElement("button", {
      key: st.id,
      role: "tab",
      "aria-selected": liveSubTab === st.id,
      onClick: () => onSelectLiveSubTab(st.id),
      className: `py-1 text-[11px] rounded-lg font-semibold transition ${liveSubTab === st.id ? "bg-sky-800 text-white" : "text-slate-400 hover:text-slate-200"}`
    }, st.label))), /* @__PURE__ */ React.createElement("div", {
      className: `${isMobileLandscape || liveSubTab === "overview" ? "block" : "hidden"} lg:block space-y-3 md:space-y-4`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2.5 md:gap-3"
    }, kpiCards.map((k) => {
      const val = metrics[k.key];
      const st = stats[k.key];
      return /* @__PURE__ */ React.createElement("div", {
        key: k.key,
        className: "bg-panel border border-borderc rounded-xl p-3"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] text-slate-400"
      }, k.label), /* @__PURE__ */ React.createElement("div", {
        className: `text-xl md:text-2xl font-bold font-mono mt-0.5 ${k.color}`
      }, val != null ? k.fmt(val) : "--", " ", /* @__PURE__ */ React.createElement("span", {
        className: "text-[11px] font-normal text-slate-400"
      }, k.unit)), /* @__PURE__ */ React.createElement(BlockGauge, {
        value: val,
        min: k.min,
        max: k.max,
        segments: 10,
        getColor: k.getColor
      }), /* @__PURE__ */ React.createElement("div", {
        className: "text-[10px] font-mono text-slate-400 mt-1"
      }, st ? `min ${k.fmt(st.min)} / max ${k.fmt(st.max)}` : "min -- / max --"));
    })), /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-borderc rounded-xl p-3.5 space-y-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 md:grid-cols-4 gap-3 items-center"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "Fuel economy"), /* @__PURE__ */ React.createElement("div", {
      className: "text-lg md:text-xl font-bold font-mono text-emerald-400"
    }, metrics.inst_kml != null ? metrics.inst_kml.toFixed(1) : "--", " ", /* @__PURE__ */ React.createElement("span", {
      className: "text-xs font-normal text-slate-400"
    }, "km/L")), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] font-mono text-slate-400"
    }, "avg ", metrics.trip_avg_kml != null ? metrics.trip_avg_kml.toFixed(1) : "--", " km/L")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "Distance"), /* @__PURE__ */ React.createElement("div", {
      className: "text-lg md:text-xl font-bold font-mono text-sky-400"
    }, metrics.trip_km != null ? metrics.trip_km.toFixed(2) : "0.00", " ", /* @__PURE__ */ React.createElement("span", {
      className: "text-xs font-normal text-slate-400"
    }, "km")), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] font-mono text-slate-400"
    }, "used ", metrics.trip_fuel_l != null ? metrics.trip_fuel_l.toFixed(3) : "0.000", " L")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "Fuel cost"), /* @__PURE__ */ React.createElement("div", {
      className: "text-lg md:text-xl font-bold font-mono text-rose-400"
    }, "\u20B9 ", metrics.trip_cost_inr != null ? metrics.trip_cost_inr.toFixed(2) : "0.00"), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] font-mono text-slate-400"
    }, "at \u20B9", confirmedPetrolPrice, "/L")), /* @__PURE__ */ React.createElement("div", {
      className: "min-w-[110px]"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "Fuel level"), /* @__PURE__ */ React.createElement("div", {
      className: `text-lg md:text-xl font-bold font-mono ${metrics.fuel_level_pct == null ? "text-slate-400" : metrics.fuel_level_pct < 15 ? "text-rose-400" : metrics.fuel_level_pct < 25 ? "text-amber-400" : "text-emerald-400"}`
    }, metrics.fuel_level_pct != null ? Math.round(metrics.fuel_level_pct) : "--", metrics.fuel_level_pct != null && /* @__PURE__ */ React.createElement("span", {
      className: "text-xs font-normal text-slate-400"
    }, " %")), /* @__PURE__ */ React.createElement(BlockGauge, {
      value: metrics.fuel_level_pct,
      min: 0,
      max: 100,
      segments: 10,
      getColor: (_, v) => v < 15 ? "bg-rose-500" : v < 25 ? "bg-amber-400" : "bg-emerald-400"
    }), metrics.fuel_level_pct == null && /* @__PURE__ */ React.createElement("div", {
      className: "text-[10px] font-mono text-slate-400 mt-1"
    }, "N/A"))), /* @__PURE__ */ React.createElement("div", {
      className: "pt-3 border-t border-borderc flex flex-wrap items-center justify-between gap-3"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "Driving score"), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-baseline gap-2 mt-0.5"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-xl font-bold font-mono text-white"
    }, driveScore.score), /* @__PURE__ */ React.createElement("span", {
      className: "text-xs text-slate-400"
    }, "/ 100"), /* @__PURE__ */ React.createElement("span", {
      className: `px-2 py-0.5 rounded text-[11px] font-semibold border ${driveScore.score >= 90 ? "bg-amber-950/70 border-amber-500 text-amber-300" : driveScore.score >= 75 ? "bg-slate-800 border-slate-400 text-slate-200" : driveScore.score >= 60 ? "bg-orange-950/70 border-orange-600 text-orange-300" : "bg-rose-950/70 border-rose-700 text-rose-300"}`
    }, driveScore.score >= 90 ? "Gold" : driveScore.score >= 75 ? "Silver" : driveScore.score >= 60 ? "Bronze" : "Needs work")), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] font-mono text-slate-400 mt-0.5"
    }, "Smoothness ", driveScore.smoothness, " \xB7 Eco ", driveScore.eco)), /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap gap-x-4 gap-y-1 text-[11px] font-mono text-slate-400"
    }, /* @__PURE__ */ React.createElement("div", null, "Harsh accel: ", /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-200"
    }, driveScore.harshAccel)), /* @__PURE__ */ React.createElement("div", null, "Hard brake: ", /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-200"
    }, driveScore.hardBrake)), /* @__PURE__ */ React.createElement("div", null, "High RPM: ", /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-200"
    }, driveScore.highRpm)))), /* @__PURE__ */ React.createElement("div", {
      className: "pt-2 border-t border-borderc flex justify-end"
    }, /* @__PURE__ */ React.createElement("button", {
      onClick: onResetTrip,
      className: "w-full lg:w-auto bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-4 py-2 text-xs text-slate-200 min-h-[38px]"
    }, "Reset trip"))), /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-borderc rounded-xl p-3.5 flex items-center justify-between gap-3"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-slate-400"
    }, "Acceleration timer"), /* @__PURE__ */ React.createElement("div", {
      className: "flex gap-6 mt-1 font-mono"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "0\u201360 km/h"), /* @__PURE__ */ React.createElement("div", {
      className: "text-xl font-bold text-sky-400"
    }, (perfTimer.t60 ?? (perfTimer.state === "running" ? null : perfTimer.lastT60)) != null ? `${(perfTimer.t60 ?? perfTimer.lastT60).toFixed(2)}s` : "--"), perfTimer.best60 != null && /* @__PURE__ */ React.createElement("div", {
      className: "text-[10px] text-slate-400"
    }, "Best ", perfTimer.best60.toFixed(2), "s")), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] text-slate-400"
    }, "0\u2013100 km/h"), /* @__PURE__ */ React.createElement("div", {
      className: "text-xl font-bold text-emerald-400"
    }, (perfTimer.t100 ?? (perfTimer.state === "running" ? null : perfTimer.lastT100)) != null ? `${(perfTimer.t100 ?? perfTimer.lastT100).toFixed(2)}s` : "--"), perfTimer.best100 != null && /* @__PURE__ */ React.createElement("div", {
      className: "text-[10px] text-slate-400"
    }, "Best ", perfTimer.best100.toFixed(2), "s"))), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] font-mono text-slate-400 mt-1"
    }, "State: ", perfTimer.state, " (arms at 0 km/h)")), /* @__PURE__ */ React.createElement("button", {
      onClick: onResetPerfRun,
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 rounded-lg px-3 py-2 text-xs text-slate-200 min-h-[38px]"
    }, "Reset run")), redFlags.length > 0 && /* @__PURE__ */ React.createElement("div", {
      className: `bg-panel border rounded-xl p-3.5 space-y-2 ${redFlags.some((f) => normalizeSeverity(f.severity) === "error") ? "border-rose-700/70" : "border-amber-700/60"}`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between"
    }, /* @__PURE__ */ React.createElement("span", {
      className: `text-xs font-semibold ${redFlags.some((f) => normalizeSeverity(f.severity) === "error") ? "text-rose-300" : "text-amber-300"}`
    }, "Out-of-normal readings detected (", redFlags.length, ")")), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-2"
    }, redFlags.map((f, idx) => /* @__PURE__ */ React.createElement("div", {
      key: idx,
      className: `rounded-lg p-2.5 border text-xs flex items-start justify-between gap-2 ${SEVERITY_STYLES[normalizeSeverity(f.severity)] || SEVERITY_STYLES.warn}`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "min-w-0"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "font-semibold"
    }, f.title), /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] opacity-90 mt-0.5"
    }, f.description)))))))), /* @__PURE__ */ React.createElement("div", {
      className: `${!isMobileLandscape && mobileTab === "live" ? "grid" : "hidden"} lg:grid grid-cols-1 lg:grid-cols-12 gap-4 items-start`
    }, /* @__PURE__ */ React.createElement(LiveChartsPanel, {
      liveSubTab,
      history,
      chartPaused,
      onToggleChartPaused,
      customOpen,
      onToggleCustomOpen,
      customKeys,
      onToggleCustomKey,
      customNorm,
      onToggleCustomNorm,
      pidCatalog,
      activeProfile,
      theme
    }), /* @__PURE__ */ React.createElement(MechanicWorkbench, {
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
      onRawCmdChange,
      onSendRaw
    })));
  }

  // static/src/components/PassportView.jsx
  var EMPTY_PASSPORT = {
    verdict: "WAITING FOR DATA",
    badgeCls: "bg-slate-800 border-slate-600 text-slate-300",
    summary: "Connect to a vehicle or run a Demo scan to evaluate vehicle health checks.",
    groups: [],
    checks: []
  };
  function PassportView({ isMobileLandscape, mobileTab, healthPassport, status, dtcData, dtcHistory, mode06Data, loadingMode06, onShareSnapshot, onReadDTCs, onReadMode06 }) {
    const passport = healthPassport || EMPTY_PASSPORT;
    const statusMeta = (t) => {
      const st = t.status || (t.passed === true ? "pass" : t.passed === false ? "fail" : "unknown");
      if (st === "pass") return {
        label: "PASS",
        cls: "bg-emerald-950 border-emerald-700 text-emerald-300"
      };
      if (st === "fail") return {
        label: "FAIL",
        cls: "bg-rose-950 border-rose-700 text-rose-300"
      };
      if (st === "incomplete") return {
        label: "INCOMPLETE",
        cls: "bg-slate-800 border-slate-600 text-slate-300"
      };
      if (st === "no_limits") return {
        label: "NO LIMITS",
        cls: "bg-slate-800 border-slate-600 text-slate-300"
      };
      if (st === "invalid_limits") return {
        label: "INVALID",
        cls: "bg-amber-950 border-amber-700 text-amber-300"
      };
      if (st === "legacy_raw") return {
        label: "RAW",
        cls: "bg-slate-800 border-slate-600 text-slate-300"
      };
      return {
        label: "UNKNOWN",
        cls: "bg-amber-950 border-amber-700 text-amber-300"
      };
    };
    return /* @__PURE__ */ React.createElement("div", {
      className: `${!isMobileLandscape && mobileTab === "passport" ? "block" : "hidden"} lg:block space-y-3 md:space-y-4`
    }, /* @__PURE__ */ React.createElement("section", {
      "aria-label": "Vehicle health",
      className: "bg-panel border border-borderc rounded-xl p-3.5 md:p-4 space-y-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center justify-between gap-2.5 border-b border-borderc pb-2.5"
    }, /* @__PURE__ */ React.createElement("h2", {
      className: "text-sm font-semibold text-white"
    }, "Vehicle health"), /* @__PURE__ */ React.createElement("button", {
      onClick: onShareSnapshot,
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px]"
    }, "Share report")), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2.5 min-w-0"
    }, /* @__PURE__ */ React.createElement("span", {
      className: `px-2.5 py-1 rounded-md text-xs font-bold border shrink-0 ${passport.badgeCls}`
    }, passport.verdict), /* @__PURE__ */ React.createElement("span", {
      className: "text-xs text-slate-300"
    }, passport.summary)), passport.groups.length > 0 && /* @__PURE__ */ React.createElement("div", {
      className: "space-y-3"
    }, passport.groups.map((group) => /* @__PURE__ */ React.createElement("div", {
      key: group.id,
      className: "space-y-2"
    }, /* @__PURE__ */ React.createElement("h3", {
      className: "text-[11px] font-semibold uppercase tracking-wide text-slate-400"
    }, group.title), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-1 md:grid-cols-2 gap-2"
    }, group.checks.map((c, idx) => {
      const cls = c.status === "RED FLAG" ? "bg-rose-950/50 border-rose-800/70 text-rose-200" : c.status === "CAUTION" ? "bg-amber-950/40 border-amber-800/60 text-amber-200" : "bg-emerald-950/40 border-emerald-800/60 text-emerald-200";
      const pillCls = c.status === "RED FLAG" ? "bg-rose-900/80 border-rose-600 text-rose-200" : c.status === "CAUTION" ? "bg-amber-900/70 border-amber-600 text-amber-200" : "bg-emerald-900/70 border-emerald-600 text-emerald-200";
      return /* @__PURE__ */ React.createElement("div", {
        key: idx,
        className: `rounded-lg border p-2.5 text-xs space-y-1 ${cls}`
      }, /* @__PURE__ */ React.createElement("div", {
        className: "flex items-center justify-between gap-2"
      }, /* @__PURE__ */ React.createElement("span", {
        className: "font-semibold"
      }, c.label), /* @__PURE__ */ React.createElement("span", {
        className: `px-1.5 py-0.5 rounded text-[10px] font-bold border ${pillCls}`
      }, c.status)), /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] opacity-90"
      }, c.detail));
    })))))), /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-borderc rounded-xl p-3.5 md:p-4 space-y-4"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center justify-between gap-2 border-b border-borderc pb-2.5"
    }, /* @__PURE__ */ React.createElement("h2", {
      className: "text-sm font-semibold text-white"
    }, "Fault codes"), /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap gap-2"
    }, /* @__PURE__ */ React.createElement("button", {
      onClick: onReadDTCs,
      disabled: !status.connected,
      className: "bg-sky-700 hover:bg-sky-600 text-white px-3.5 py-2 rounded-lg text-xs font-medium min-h-[38px] disabled:opacity-40"
    }, "Read codes"))), dtcData ? /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-1 md:grid-cols-2 gap-4 text-xs"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "space-y-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap gap-2"
    }, /* @__PURE__ */ React.createElement("span", {
      className: `px-2.5 py-1 rounded border ${dtcData.mil_on ? "bg-rose-950 border-rose-700 text-rose-300" : "bg-emerald-950 border-emerald-700 text-emerald-300"}`
    }, "MIL: ", dtcData.mil_on ? "ON" : "OFF"), /* @__PURE__ */ React.createElement("span", {
      className: "px-2.5 py-1 rounded bg-slatebg border border-borderc"
    }, "Stored: ", dtcData.dtcs?.length || 0, " | Pending: ", dtcData.pending_dtcs?.length || 0, " | Perm: ", dtcData.permanent_dtcs?.length || 0)), (dtcData.dist_since_clear_km != null || dtcData.warmups_since_clear != null) && /* @__PURE__ */ React.createElement("div", {
      className: "px-3 py-2 rounded bg-slatebg border border-borderc text-slate-300 space-y-0.5"
    }, /* @__PURE__ */ React.createElement("div", null, "Last cleared: ", /* @__PURE__ */ React.createElement("strong", null, dtcData.dist_since_clear_km ?? "?", " km"), " ago (", dtcData.warmups_since_clear ?? "?", " warm-ups)", dtcData.dist_since_clear_ecu && /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-400 font-mono text-[11px] ml-1.5"
    }, "[", dtcData.dist_since_clear_ecu, "]")), dtcData.dist_since_clear_by_ecu && Object.keys(dtcData.dist_since_clear_by_ecu).length > 1 && /* @__PURE__ */ React.createElement("div", {
      className: "text-[11px] font-mono text-amber-300"
    }, "Per-ECU 0131: ", Object.entries(dtcData.dist_since_clear_by_ecu).sort().map(([e, v]) => `${e}=${v} km`).join(" \xB7 "))), [
      {
        title: "Stored codes (03)",
        list: dtcData.dtcs || [],
        style: "bg-rose-950/60 border-rose-800/70 text-rose-200"
      },
      {
        title: "Pending codes (07)",
        list: dtcData.pending_dtcs || [],
        style: "bg-amber-950/40 border-amber-800/60 text-amber-200"
      },
      {
        title: "Permanent codes (0A)",
        list: dtcData.permanent_dtcs || [],
        style: "bg-rose-950/60 border-rose-800/70 text-rose-200"
      }
    ].map((grp) => grp.list.length > 0 && /* @__PURE__ */ React.createElement("div", {
      key: grp.title
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 mb-1"
    }, grp.title), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-1"
    }, grp.list.map((c) => /* @__PURE__ */ React.createElement("div", {
      key: c,
      className: `px-2.5 py-1.5 rounded-lg border ${grp.style}`
    }, /* @__PURE__ */ React.createElement("span", {
      className: "font-mono font-bold"
    }, c), /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-300 ml-2"
    }, explainDTC(c))))))), dtcHistory.length > 0 && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 mb-1"
    }, "Local scan history"), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-1"
    }, dtcHistory.slice(0, 5).map((h, i) => /* @__PURE__ */ React.createElement("div", {
      key: i,
      className: "px-2.5 py-1 rounded bg-slatebg border border-borderc text-[11px] text-slate-400"
    }, h.ts, " \xB7 ", h.vehicle, " \xB7 ", h.codes.join(", ")))))), /* @__PURE__ */ React.createElement("div", null, dtcData.monitors?.length > 0 && /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 mb-1.5"
    }, "Readiness monitors (0101)"), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 gap-1.5"
    }, dtcData.monitors.map((m) => /* @__PURE__ */ React.createElement("div", {
      key: m.name,
      className: "flex justify-between px-2.5 py-1.5 rounded bg-slatebg border border-borderc"
    }, /* @__PURE__ */ React.createElement("span", null, m.name), /* @__PURE__ */ React.createElement("span", {
      className: m.ready ? "text-emerald-400" : "text-amber-400"
    }, m.ready ? "Ready" : "Incomplete"))))), dtcData.freeze_frame && dtcData.freeze_frame.dtc && /* @__PURE__ */ React.createElement("div", {
      className: "mt-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 mb-1.5"
    }, "Freeze frame snapshot (Mode 02 \xB7 ", dtcData.freeze_frame.dtc, ")"), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 gap-1.5 font-mono"
    }, Object.entries(dtcData.freeze_frame).filter(([k]) => k !== "dtc").map(([k, v]) => /* @__PURE__ */ React.createElement("div", {
      key: k,
      className: "flex justify-between px-2.5 py-1 rounded bg-slatebg border border-borderc"
    }, /* @__PURE__ */ React.createElement("span", {
      className: "text-slate-400"
    }, k), /* @__PURE__ */ React.createElement("span", {
      className: "text-sky-300"
    }, v))))))) : /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-slate-400"
    }, "Not read yet."), /* @__PURE__ */ React.createElement("div", {
      className: "border-t border-borderc pt-3 space-y-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("h3", {
      className: "text-xs font-semibold text-slate-200"
    }, "Mode 06 tests"), /* @__PURE__ */ React.createElement("button", {
      onClick: onReadMode06,
      disabled: !status.connected || loadingMode06,
      className: "bg-sky-800 hover:bg-sky-700 text-white px-3.5 py-2 rounded-lg text-xs font-medium min-h-[38px] disabled:opacity-40"
    }, loadingMode06 ? "Reading Mode 06..." : "Read Mode 06")), mode06Data && (() => {
      const tests = Array.isArray(mode06Data) ? mode06Data : mode06Data.tests || [];
      const parseErrors = mode06Data.parse_errors || [];
      const showEcu = tests.some((t) => t.ecu_id);
      return /* @__PURE__ */ React.createElement("div", {
        className: "space-y-2"
      }, mode06Data.protocol_mode === "legacy_non_can" && /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] text-amber-300 bg-amber-950/40 border border-amber-800/60 rounded-lg px-2.5 py-1.5"
      }, "Non-CAN protocol detected: Mode 06 scaling is OEM-specific, so raw values are shown without pass/fail guessing."), parseErrors.length > 0 && /* @__PURE__ */ React.createElement("div", {
        className: "text-[11px] text-rose-200 bg-rose-950/40 border border-rose-800/60 rounded-lg px-2.5 py-1.5 font-mono space-y-0.5"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "font-sans font-semibold"
      }, "Mode 06 frame warnings (", parseErrors.length, "):"), parseErrors.map((e, i) => /* @__PURE__ */ React.createElement("div", {
        key: i
      }, e.ecu_id ? `[${e.ecu_id}] ` : "", e.mid, ": ", e.reason, " (", e.raw_hex, ")"))), tests.length > 0 ? /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("div", {
        className: "md:hidden space-y-2"
      }, tests.map((t, idx) => {
        const badge = statusMeta(t);
        const testId = t.mid ? `${t.mid} / ${t.tid || "--"}` : t.tid || t.test_id || "--";
        const unitLabel = t.unit ? `${t.unit}${t.uasid ? ` (${t.uasid})` : ""}` : t.uasid ? `UASID ${t.uasid} (raw)` : t.cid ? `CID ${t.cid} (raw)` : "--";
        return /* @__PURE__ */ React.createElement("div", {
          key: idx,
          className: "rounded-lg bg-slatebg border border-borderc p-2.5 text-xs space-y-1"
        }, /* @__PURE__ */ React.createElement("div", {
          className: "flex items-center justify-between gap-2"
        }, /* @__PURE__ */ React.createElement("span", {
          className: "font-mono font-semibold text-slate-200"
        }, showEcu && t.ecu_id ? `[${t.ecu_id}] ` : "", testId), /* @__PURE__ */ React.createElement("span", {
          className: `px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.cls}`
        }, badge.label)), /* @__PURE__ */ React.createElement("div", {
          className: "flex items-center justify-between gap-2 font-mono text-[11px]"
        }, /* @__PURE__ */ React.createElement("span", {
          className: "font-sans text-slate-400"
        }, unitLabel), /* @__PURE__ */ React.createElement("span", {
          className: "text-sky-300 font-semibold"
        }, t.value ?? t.val ?? "--")), /* @__PURE__ */ React.createElement("div", {
          className: "text-[11px] font-mono text-slate-400"
        }, "Min / Max: ", t.min ?? "--", " / ", t.max ?? "--"));
      })), /* @__PURE__ */ React.createElement("div", {
        className: "hidden md:block overflow-x-auto"
      }, /* @__PURE__ */ React.createElement("table", {
        className: "w-full text-xs font-mono"
      }, /* @__PURE__ */ React.createElement("thead", {
        className: "text-slate-400 border-b border-borderc"
      }, /* @__PURE__ */ React.createElement("tr", null, showEcu && /* @__PURE__ */ React.createElement("th", {
        className: "text-left py-1.5 pr-2 whitespace-nowrap"
      }, "ECU"), /* @__PURE__ */ React.createElement("th", {
        className: "text-left py-1.5 pr-2 whitespace-nowrap"
      }, "MID / TID"), /* @__PURE__ */ React.createElement("th", {
        className: "text-left py-1.5 pr-2"
      }, "Unit / UASID"), /* @__PURE__ */ React.createElement("th", {
        className: "text-right py-1.5 pr-2 whitespace-nowrap"
      }, "Value"), /* @__PURE__ */ React.createElement("th", {
        className: "text-right py-1.5 pr-2 whitespace-nowrap"
      }, "Min / Max"), /* @__PURE__ */ React.createElement("th", {
        className: "text-right py-1.5 whitespace-nowrap"
      }, "Status"))), /* @__PURE__ */ React.createElement("tbody", {
        className: "divide-y divide-slate-800/70"
      }, tests.map((t, idx) => {
        const badge = statusMeta(t);
        const testId = t.mid ? `${t.mid} / ${t.tid || "--"}` : t.tid || t.test_id || "--";
        const unitLabel = t.unit ? `${t.unit}${t.uasid ? ` (${t.uasid})` : ""}` : t.uasid ? `UASID ${t.uasid} (raw)` : t.cid ? `CID ${t.cid} (raw)` : "--";
        return /* @__PURE__ */ React.createElement("tr", {
          key: idx,
          title: t.raw_hex ? `Raw: ${t.raw_hex}` : void 0,
          className: "hover:bg-slate-800/40"
        }, showEcu && /* @__PURE__ */ React.createElement("td", {
          className: "py-1.5 pr-2 text-slate-400 whitespace-nowrap"
        }, t.ecu_id || "--"), /* @__PURE__ */ React.createElement("td", {
          className: "py-1.5 pr-2 text-slate-300 whitespace-nowrap"
        }, testId), /* @__PURE__ */ React.createElement("td", {
          className: "py-1.5 pr-2 font-sans text-slate-200"
        }, unitLabel), /* @__PURE__ */ React.createElement("td", {
          className: "py-1.5 pr-2 text-right text-sky-300 whitespace-nowrap"
        }, t.value ?? t.val ?? "--"), /* @__PURE__ */ React.createElement("td", {
          className: "py-1.5 pr-2 text-right text-slate-400 whitespace-nowrap"
        }, t.min ?? "--", " / ", t.max ?? "--"), /* @__PURE__ */ React.createElement("td", {
          className: "py-1.5 text-right whitespace-nowrap"
        }, /* @__PURE__ */ React.createElement("span", {
          className: `px-2 py-0.5 rounded text-[10px] font-semibold border ${badge.cls}`
        }, badge.label)));
      }))))) : /* @__PURE__ */ React.createElement("div", {
        className: "text-xs text-slate-400"
      }, mode06Data.status === "unsupported" ? `Mode 06 is not supported by this ECU${mode06Data.nrc ? ` (NRC ${mode06Data.nrc})` : ""}.` : "No Mode 06 test results returned by ECU."));
    })())));
  }

  // static/src/components/TripsView.jsx
  function TripsView({ isMobileLandscape, mobileTab, sessions, sessionsLoading, sessionsError, pendingDeleteId, onRefresh, onDismissError, onOpenStory, onExportSession, onSetPendingDelete, onDeleteSession }) {
    return /* @__PURE__ */ React.createElement("div", {
      className: `${!isMobileLandscape && mobileTab === "trips" ? "block" : "hidden"} lg:block space-y-3 md:space-y-4`
    }, /* @__PURE__ */ React.createElement("section", {
      "aria-label": "Recorded sessions",
      className: "bg-panel border border-borderc rounded-xl p-3.5 md:p-4 space-y-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center justify-between gap-2 border-b border-borderc pb-2.5"
    }, /* @__PURE__ */ React.createElement("h2", {
      className: "text-sm font-semibold text-white"
    }, "Sessions"), /* @__PURE__ */ React.createElement("button", {
      onClick: onRefresh,
      disabled: sessionsLoading,
      "aria-label": "Refresh recorded sessions",
      className: "bg-slate-800 hover:bg-slate-700 border border-borderc text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[36px] disabled:opacity-40"
    }, sessionsLoading ? "Refreshing..." : "Refresh")), sessionsError && /* @__PURE__ */ React.createElement("div", {
      role: "alert",
      className: "bg-rose-950/60 border border-rose-700/70 text-rose-200 px-3 py-2 rounded-lg text-xs flex items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("span", null, sessionsError), /* @__PURE__ */ React.createElement("button", {
      onClick: onDismissError,
      "aria-label": "Dismiss sessions error",
      className: "text-xs underline px-1.5 py-0.5 rounded"
    }, "Dismiss")), sessionsLoading && sessions.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-slate-400 py-2"
    }, "Loading recorded sessions...") : sessions.length === 0 ? /* @__PURE__ */ React.createElement("div", {
      className: "text-xs text-slate-400 py-2"
    }, "No sessions recorded yet.") : /* @__PURE__ */ React.createElement("div", {
      className: "space-y-2"
    }, sessions.map((s) => {
      const startedLabel = s.started_at ? new Date(s.started_at * 1e3).toLocaleString([], {
        dateStyle: "medium",
        timeStyle: "short"
      }) : "--";
      const vehicleLabel = s.vehicle_name || s.vehicle || "Unknown vehicle";
      const modeLabel = s.mode === "sim" ? "DEMO" : String(s.mode || "--").toUpperCase();
      const statusBadge = s.status === "recording" ? {
        label: "RECORDING",
        cls: "bg-emerald-950/80 border-emerald-700 text-emerald-300",
        pulse: true
      } : s.status === "interrupted" ? {
        label: "INTERRUPTED",
        cls: "bg-amber-950/70 border-amber-700 text-amber-300",
        pulse: false
      } : s.status === "completed" ? {
        label: "COMPLETED",
        cls: "bg-slate-800 border-slate-600 text-slate-300",
        pulse: false
      } : {
        label: String(s.status || "UNKNOWN").toUpperCase(),
        cls: "bg-slate-800 border-slate-600 text-slate-300",
        pulse: false
      };
      const isRecording = s.status === "recording";
      const isConfirmingDelete = pendingDeleteId === s.id;
      const sampleCount = s.sample_count ?? 0;
      return /* @__PURE__ */ React.createElement("div", {
        key: s.id,
        className: "flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 bg-slate-900/60 border border-borderc rounded-lg p-3"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "min-w-0 space-y-1"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "flex flex-wrap items-center gap-2"
      }, /* @__PURE__ */ React.createElement("span", {
        className: "text-xs font-semibold text-slate-200"
      }, startedLabel), /* @__PURE__ */ React.createElement("span", {
        className: "text-xs text-slate-300 truncate"
      }, vehicleLabel), /* @__PURE__ */ React.createElement("span", {
        className: "px-1.5 py-0.5 rounded text-[10px] font-semibold bg-slate-800 border border-slate-700 text-slate-300"
      }, modeLabel), /* @__PURE__ */ React.createElement("span", {
        className: `inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-semibold border ${statusBadge.cls}`
      }, statusBadge.pulse && /* @__PURE__ */ React.createElement("span", {
        className: "w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"
      }), statusBadge.label)), /* @__PURE__ */ React.createElement("div", {
        className: "flex flex-wrap items-center gap-3 text-[11px] text-slate-400 font-mono"
      }, /* @__PURE__ */ React.createElement("span", null, formatDuration(s.duration_s)), /* @__PURE__ */ React.createElement("span", null, sampleCount, " samples"))), /* @__PURE__ */ React.createElement("div", {
        className: "flex flex-wrap items-center gap-2 flex-shrink-0"
      }, /* @__PURE__ */ React.createElement("button", {
        onClick: () => onOpenStory({
          vehicleName: s.vehicle_name || s.vehicle || "Unknown vehicle",
          durationS: s.duration_s,
          sampleCount: s.sample_count ?? 0,
          tripKm: s.trip_km ?? null,
          tripCostInr: s.trip_cost_inr ?? null,
          tripAvgKml: s.trip_avg_kml ?? null,
          driveScore: s.drive_score ?? null,
          avgBatteryV: s.avg_battery_v ?? null,
          maxCoolantC: s.max_coolant_temp ?? null
        }),
        className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px]"
      }, "Drive Story"), /* @__PURE__ */ React.createElement("button", {
        onClick: () => onExportSession(s),
        disabled: sampleCount === 0,
        "aria-label": `Export CSV for session ${s.id}`,
        className: "bg-sky-800 hover:bg-sky-700 text-white px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px] disabled:opacity-40"
      }, "Export CSV"), isConfirmingDelete ? /* @__PURE__ */ React.createElement("div", {
        className: "flex items-center gap-1.5"
      }, /* @__PURE__ */ React.createElement("button", {
        onClick: () => onDeleteSession(s.id),
        "aria-label": `Confirm delete session ${s.id}`,
        className: "bg-rose-700 hover:bg-rose-600 text-white px-3 py-1.5 rounded-lg text-xs font-semibold min-h-[34px]"
      }, "Confirm"), /* @__PURE__ */ React.createElement("button", {
        onClick: () => onSetPendingDelete(null),
        "aria-label": `Cancel delete session ${s.id}`,
        className: "bg-slate-800 hover:bg-slate-700 border border-borderc text-slate-200 px-2.5 py-1.5 rounded-lg text-xs font-medium min-h-[34px]"
      }, "Cancel")) : /* @__PURE__ */ React.createElement("button", {
        onClick: () => onSetPendingDelete(s.id),
        disabled: isRecording,
        "aria-label": `Delete session ${s.id}`,
        className: "bg-rose-950 hover:bg-rose-900 border border-rose-700 text-rose-200 px-3 py-1.5 rounded-lg text-xs font-medium min-h-[34px] disabled:opacity-40"
      }, "Delete")));
    }))));
  }

  // static/src/components/EcuWriteSection.jsx
  var { useState: useState4, useEffect: useEffect5 } = React;
  function EcuWriteSection({ unlocked, connected, isMobileLandscape, mobileTab, onClearDTCs, onLock, onError }) {
    const [clearArmed, setClearArmed] = useState4(false);
    const [clearAckChecked, setClearAckChecked] = useState4(false);
    const [clearTyped, setClearTyped] = useState4("");
    useEffect5(() => {
      if (!connected || !unlocked) {
        setClearArmed(false);
        setClearAckChecked(false);
        setClearTyped("");
      }
    }, [
      connected,
      unlocked
    ]);
    if (!unlocked) return null;
    const resetClear = () => {
      setClearArmed(false);
      setClearAckChecked(false);
      setClearTyped("");
    };
    const handleConfirm = async () => {
      if (!clearAckChecked || clearTyped.trim().toUpperCase() !== "CLEAR") {
        onError("Check the acknowledgement box and type CLEAR to proceed.");
        return;
      }
      const ok = await onClearDTCs();
      if (ok) resetClear();
    };
    return /* @__PURE__ */ React.createElement("section", {
      "aria-label": "ECU Write and Maintenance",
      className: `${!isMobileLandscape && mobileTab === "garage" ? "block" : "hidden"} lg:block bg-rose-950/20 border-2 border-rose-800/70 rounded-xl p-3.5 md:p-4 space-y-3`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center justify-between gap-2"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "space-y-0.5"
    }, /* @__PURE__ */ React.createElement("h2", {
      className: "text-sm font-semibold text-rose-200"
    }, "ECU write"), /* @__PURE__ */ React.createElement("p", {
      className: "text-xs text-slate-400"
    }, "Mode 04 clears DTCs, turns off MIL, and resets readiness monitors.")), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2"
    }, /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: () => {
        setClearArmed((v) => !v);
        setClearAckChecked(false);
        setClearTyped("");
      },
      disabled: !connected,
      className: "bg-rose-950 hover:bg-rose-900 border border-rose-700 text-rose-200 px-3.5 py-2 rounded-lg text-xs font-medium min-h-[38px] disabled:opacity-40"
    }, clearArmed ? "Cancel" : "Clear codes (Mode 04)"), /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: () => {
        resetClear();
        onLock();
      },
      title: "Hide ECU Write section",
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 px-3 py-2 rounded-lg text-xs min-h-[38px]"
    }, "Hide"))), clearArmed && /* @__PURE__ */ React.createElement("div", {
      className: "bg-rose-950/40 border border-rose-700/70 rounded-lg p-3.5 space-y-3 text-xs"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-rose-200 font-semibold"
    }, "Double confirmation required before writing to ECU (Mode 04)"), /* @__PURE__ */ React.createElement("p", {
      className: "text-slate-300"
    }, "Clearing codes erases stored/pending DTCs, turns off the Check Engine Light, and resets all emissions readiness monitors (which can affect PUC until driven again)."), /* @__PURE__ */ React.createElement("label", {
      className: "flex items-center gap-2 text-slate-200 cursor-pointer py-1"
    }, /* @__PURE__ */ React.createElement("input", {
      type: "checkbox",
      checked: clearAckChecked,
      onChange: (e) => setClearAckChecked(e.target.checked),
      className: "w-4 h-4 accent-rose-500"
    }), "1. I understand this writes to the ECU and resets readiness monitors."), /* @__PURE__ */ React.createElement("div", {
      className: "flex flex-wrap items-center gap-2"
    }, /* @__PURE__ */ React.createElement("label", {
      htmlFor: "clear-confirm-input",
      className: "text-slate-300"
    }, "2. Type ", /* @__PURE__ */ React.createElement("strong", null, "CLEAR"), " to confirm:"), /* @__PURE__ */ React.createElement("input", {
      id: "clear-confirm-input",
      value: clearTyped,
      onChange: (e) => setClearTyped(e.target.value),
      placeholder: "CLEAR",
      className: "bg-slatebg border border-rose-700 rounded-lg px-2.5 py-1.5 font-mono text-base sm:text-xs text-white w-32 min-h-[38px]"
    }), /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: handleConfirm,
      disabled: !clearAckChecked || clearTyped.trim().toUpperCase() !== "CLEAR",
      className: "bg-rose-600 hover:bg-rose-500 text-white font-semibold px-3.5 py-2 rounded-lg min-h-[38px] disabled:opacity-40"
    }, "Confirm"), /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: resetClear,
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3 py-2 rounded-lg min-h-[38px]"
    }, "Cancel"))));
  }

  // static/src/components/CarBuilderModal.jsx
  var { useState: useState5, useEffect: useEffect6 } = React;
  var DEFAULT_CAR_FORM = {
    name: "",
    displacement_cc: "1200",
    cylinders: "4",
    has_turbo: false,
    fuel: "petrol",
    redline_rpm: "6500",
    max_boost_psi: "15"
  };
  function CarBuilderModal({ open, editingCar, onClose, onSave }) {
    const [carForm, setCarForm] = useState5(DEFAULT_CAR_FORM);
    useEffect6(() => {
      if (!open) return;
      if (editingCar) {
        setCarForm({
          name: editingCar.name || "",
          displacement_cc: String(editingCar.displacement_cc ?? 1200),
          cylinders: String(editingCar.cylinders ?? 4),
          has_turbo: Boolean(editingCar.has_turbo),
          fuel: editingCar.fuel || "petrol",
          redline_rpm: String(editingCar.redline_rpm ?? 6500),
          max_boost_psi: String(editingCar.max_boost_psi ?? 15)
        });
      } else {
        setCarForm(DEFAULT_CAR_FORM);
      }
    }, [
      open,
      editingCar
    ]);
    if (!open) return null;
    const handleSubmit = (e) => {
      e.preventDefault();
      const name = carForm.name.trim();
      if (!name) return;
      const id = editingCar?.id || `custom_${Date.now()}`;
      onSave({
        id,
        name,
        displacement_cc: Math.max(200, Number(carForm.displacement_cc) || 1e3),
        cylinders: Math.max(1, Number(carForm.cylinders) || 4),
        has_turbo: Boolean(carForm.has_turbo),
        fuel: carForm.fuel || "petrol",
        redline_rpm: Math.max(2e3, Number(carForm.redline_rpm) || 6500),
        max_boost_psi: carForm.has_turbo ? Number(carForm.max_boost_psi) || 15 : null
      });
    };
    return /* @__PURE__ */ React.createElement("div", {
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Custom Car Builder",
      className: "fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    }, /* @__PURE__ */ React.createElement("form", {
      onSubmit: handleSubmit,
      className: "bg-panel border border-borderc rounded-xl w-full max-w-md p-4 space-y-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between border-b border-borderc pb-2.5"
    }, /* @__PURE__ */ React.createElement("h3", {
      className: "text-sm font-semibold text-white"
    }, editingCar ? "Edit Custom Car" : "Add Custom Car"), /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: onClose,
      className: "text-xs text-slate-400 hover:text-white px-2 py-1"
    }, "Close")), /* @__PURE__ */ React.createElement("div", {
      className: "space-y-2.5 text-xs"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", {
      className: "block text-slate-400 mb-1"
    }, "Car Name"), /* @__PURE__ */ React.createElement("input", {
      required: true,
      value: carForm.name,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        name: e.target.value
      })),
      placeholder: "e.g. Swift Dzire 1.2 K12",
      className: "w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
    })), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 gap-2.5"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", {
      className: "block text-slate-400 mb-1"
    }, "Displacement (cc)"), /* @__PURE__ */ React.createElement("input", {
      type: "number",
      min: "200",
      max: "8000",
      value: carForm.displacement_cc,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        displacement_cc: e.target.value
      })),
      className: "w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono"
    })), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", {
      className: "block text-slate-400 mb-1"
    }, "Cylinders"), /* @__PURE__ */ React.createElement("input", {
      type: "number",
      min: "1",
      max: "12",
      value: carForm.cylinders,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        cylinders: e.target.value
      })),
      className: "w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono"
    }))), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 gap-2.5"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", {
      className: "block text-slate-400 mb-1"
    }, "Fuel Type"), /* @__PURE__ */ React.createElement("select", {
      value: carForm.fuel,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        fuel: e.target.value
      })),
      className: "w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100"
    }, /* @__PURE__ */ React.createElement("option", {
      value: "petrol"
    }, "Petrol"), /* @__PURE__ */ React.createElement("option", {
      value: "e20"
    }, "E20"), /* @__PURE__ */ React.createElement("option", {
      value: "diesel"
    }, "Diesel"))), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("label", {
      className: "block text-slate-400 mb-1"
    }, "Redline (RPM)"), /* @__PURE__ */ React.createElement("input", {
      type: "number",
      min: "2000",
      max: "12000",
      value: carForm.redline_rpm,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        redline_rpm: e.target.value
      })),
      className: "w-full bg-slatebg border border-slate-700 rounded-lg px-3 py-2 text-sm text-slate-100 font-mono"
    }))), /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between gap-3 pt-1"
    }, /* @__PURE__ */ React.createElement("label", {
      className: "inline-flex items-center gap-2 text-slate-200 cursor-pointer"
    }, /* @__PURE__ */ React.createElement("input", {
      type: "checkbox",
      checked: carForm.has_turbo,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        has_turbo: e.target.checked
      })),
      className: "w-4 h-4 accent-sky-500"
    }), "Turbocharged"), carForm.has_turbo && /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center gap-2"
    }, /* @__PURE__ */ React.createElement("label", {
      className: "text-slate-400"
    }, "Max Boost (psi)"), /* @__PURE__ */ React.createElement("input", {
      type: "number",
      min: "1",
      max: "45",
      step: "0.5",
      value: carForm.max_boost_psi,
      onChange: (e) => setCarForm((f) => ({
        ...f,
        max_boost_psi: e.target.value
      })),
      className: "w-20 bg-slatebg border border-slate-700 rounded-lg px-2.5 py-1.5 text-sm text-slate-100 font-mono"
    })))), /* @__PURE__ */ React.createElement("div", {
      className: "flex justify-end gap-2 pt-2 border-t border-borderc"
    }, /* @__PURE__ */ React.createElement("button", {
      type: "button",
      onClick: onClose,
      className: "bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 px-3.5 py-2 rounded-lg text-xs font-medium"
    }, "Cancel"), /* @__PURE__ */ React.createElement("button", {
      type: "submit",
      className: "bg-sky-700 hover:bg-sky-600 text-white px-4 py-2 rounded-lg text-xs font-semibold"
    }, "Save Car"))));
  }

  // static/src/components/DriveStoryModal.jsx
  function DriveStoryModal({ story, onClose, onDone }) {
    if (!story) return null;
    return /* @__PURE__ */ React.createElement("div", {
      role: "dialog",
      "aria-modal": "true",
      "aria-label": "Drive Story",
      className: "fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "bg-panel border border-borderc rounded-xl w-full max-w-md p-4 space-y-3"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "flex items-center justify-between border-b border-borderc pb-2.5"
    }, /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement("h3", {
      className: "text-sm font-semibold text-white"
    }, "Drive summary"), /* @__PURE__ */ React.createElement("p", {
      className: "text-[11px] text-slate-400"
    }, story.vehicleName)), /* @__PURE__ */ React.createElement("button", {
      onClick: onClose,
      className: "text-xs text-slate-400 hover:text-white px-2 py-1"
    }, "Close")), /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-2 gap-2.5 text-xs"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg border border-borderc rounded-lg p-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 text-[11px]"
    }, "Duration"), /* @__PURE__ */ React.createElement("div", {
      className: "text-base font-bold font-mono text-white mt-0.5"
    }, formatDuration(story.durationS))), /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg border border-borderc rounded-lg p-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 text-[11px]"
    }, "Raw Samples"), /* @__PURE__ */ React.createElement("div", {
      className: "text-base font-bold font-mono text-sky-300 mt-0.5"
    }, story.sampleCount ?? 0)), /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg border border-borderc rounded-lg p-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 text-[11px]"
    }, "Distance"), /* @__PURE__ */ React.createElement("div", {
      className: "text-base font-bold font-mono text-emerald-300 mt-0.5"
    }, story.tripKm != null ? `${Number(story.tripKm).toFixed(2)} km` : "--")), /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg border border-borderc rounded-lg p-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 text-[11px]"
    }, "Fuel Cost"), /* @__PURE__ */ React.createElement("div", {
      className: "text-base font-bold font-mono text-rose-300 mt-0.5"
    }, story.tripCostInr != null ? `\u20B9${Number(story.tripCostInr).toFixed(2)}` : "--")), story.driveScore != null && /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg border border-borderc rounded-lg p-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 text-[11px]"
    }, "Driving Score"), /* @__PURE__ */ React.createElement("div", {
      className: "text-base font-bold font-mono text-amber-300 mt-0.5"
    }, story.driveScore, " / 100")), story.tripAvgKml != null && /* @__PURE__ */ React.createElement("div", {
      className: "bg-slatebg border border-borderc rounded-lg p-2.5"
    }, /* @__PURE__ */ React.createElement("div", {
      className: "text-slate-400 text-[11px]"
    }, "Avg Economy"), /* @__PURE__ */ React.createElement("div", {
      className: "text-base font-bold font-mono text-emerald-300 mt-0.5"
    }, Number(story.tripAvgKml).toFixed(1), " km/L"))), /* @__PURE__ */ React.createElement("div", {
      className: "flex justify-end gap-2 pt-2 border-t border-borderc"
    }, /* @__PURE__ */ React.createElement("button", {
      onClick: onDone,
      className: "bg-sky-700 hover:bg-sky-600 text-white px-4 py-2 rounded-lg text-xs font-semibold"
    }, "Done"))));
  }

  // static/src/components/MobileTabBar.jsx
  function MobileTabBar({ isMobileLandscape, mobileTab, badgeCount, onSelectTab }) {
    const tabs = [
      {
        id: "live",
        label: "Live",
        badge: badgeCount,
        icon: /* @__PURE__ */ React.createElement("svg", {
          "aria-hidden": "true",
          xmlns: "http://www.w3.org/2000/svg",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "2",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          className: "w-4 h-4"
        }, /* @__PURE__ */ React.createElement("path", {
          d: "M22 12h-4l-3 9L9 3l-3 9H2"
        }))
      },
      {
        id: "passport",
        label: "Passport",
        icon: /* @__PURE__ */ React.createElement("svg", {
          "aria-hidden": "true",
          xmlns: "http://www.w3.org/2000/svg",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "2",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          className: "w-4 h-4"
        }, /* @__PURE__ */ React.createElement("path", {
          d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"
        }), /* @__PURE__ */ React.createElement("path", {
          d: "m9 12 2 2 4-4"
        }))
      },
      {
        id: "trips",
        label: "Trips",
        icon: /* @__PURE__ */ React.createElement("svg", {
          "aria-hidden": "true",
          xmlns: "http://www.w3.org/2000/svg",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "2",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          className: "w-4 h-4"
        }, /* @__PURE__ */ React.createElement("circle", {
          cx: "6",
          cy: "19",
          r: "3"
        }), /* @__PURE__ */ React.createElement("path", {
          d: "M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"
        }), /* @__PURE__ */ React.createElement("circle", {
          cx: "18",
          cy: "5",
          r: "3"
        }))
      },
      {
        id: "garage",
        label: "Garage",
        icon: /* @__PURE__ */ React.createElement("svg", {
          "aria-hidden": "true",
          xmlns: "http://www.w3.org/2000/svg",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          strokeWidth: "2",
          strokeLinecap: "round",
          strokeLinejoin: "round",
          className: "w-4 h-4"
        }, /* @__PURE__ */ React.createElement("path", {
          d: "M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"
        }), /* @__PURE__ */ React.createElement("circle", {
          cx: "7",
          cy: "17",
          r: "2"
        }), /* @__PURE__ */ React.createElement("path", {
          d: "M9 17h6"
        }), /* @__PURE__ */ React.createElement("circle", {
          cx: "17",
          cy: "17",
          r: "2"
        }))
      }
    ];
    return /* @__PURE__ */ React.createElement("nav", {
      "aria-label": "Primary sections",
      role: "tablist",
      className: `${isMobileLandscape ? "hidden" : "lg:hidden"} fixed bottom-0 inset-x-0 z-30 bg-panel/95 backdrop-blur border-t border-borderc px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pb-[max(0.25rem,calc(env(safe-area-inset-bottom)-12px))]`
    }, /* @__PURE__ */ React.createElement("div", {
      className: "grid grid-cols-4"
    }, tabs.map((tab) => {
      const active = mobileTab === tab.id;
      return /* @__PURE__ */ React.createElement("button", {
        key: tab.id,
        role: "tab",
        "aria-selected": active,
        onClick: () => onSelectTab(tab.id),
        className: `relative flex flex-col items-center justify-center gap-0.5 pt-1.5 pb-1 leading-none text-[10px] font-medium transition ${active ? "text-sky-400" : "text-slate-400 hover:text-slate-200"}`
      }, /* @__PURE__ */ React.createElement("span", {
        className: "relative"
      }, tab.icon, tab.badge > 0 && /* @__PURE__ */ React.createElement("span", {
        className: "absolute -top-1 -right-2 px-1 min-w-[14px] h-[14px] rounded-full bg-rose-600 text-white text-[9px] font-bold flex items-center justify-center"
      }, tab.badge)), /* @__PURE__ */ React.createElement("span", null, tab.label));
    })));
  }

  // static/src/App.jsx
  var { useState: useState6, useEffect: useEffect7, useRef: useRef3, useMemo } = React;
  function App() {
    const [theme, setTheme] = useState6(() => {
      try {
        return localStorage.getItem("obd2_theme_v1") === "light" ? "light" : "amoled";
      } catch {
        return "amoled";
      }
    });
    useEffect7(() => {
      const isLight = theme === "light";
      document.documentElement.classList.toggle("light", isLight);
      document.documentElement.classList.toggle("dark", !isLight);
      document.documentElement.style.colorScheme = isLight ? "light" : "dark";
      try {
        localStorage.setItem("obd2_theme_v1", theme);
      } catch {
      }
      if (window.webkit?.messageHandlers?.obdBridge) {
        fetch("/api/theme", {
          method: "POST",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            theme
          })
        }).catch(() => {
        });
      }
    }, [
      theme
    ]);
    const [isMobileLandscape, setIsMobileLandscape] = useState6(() => {
      try {
        return window.matchMedia("(max-height: 500px) and (max-width: 1023px)").matches;
      } catch {
        return false;
      }
    });
    const [isDesktopLg, setIsDesktopLg] = useState6(() => {
      try {
        return window.matchMedia("(min-width: 1024px)").matches;
      } catch {
        return false;
      }
    });
    useEffect7(() => {
      if (typeof window.matchMedia !== "function") return;
      const mqLand = window.matchMedia("(max-height: 500px) and (max-width: 1023px)");
      const mqLg = window.matchMedia("(min-width: 1024px)");
      const sync = () => {
        setIsMobileLandscape(mqLand.matches);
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
    const [customCars, setCustomCars] = useState6(loadCustomCars);
    const [carModalOpen, setCarModalOpen] = useState6(false);
    const [editingCar, setEditingCar] = useState6(null);
    const [vehicle, setVehicle] = useState6("i20_turbo_dct");
    const [chartPaused, setChartPaused] = useState6(false);
    const [customOpen, setCustomOpen] = useState6(false);
    const [customKeys, setCustomKeys] = useState6(() => {
      try {
        const saved = JSON.parse(localStorage.getItem("obd_custom_chart_keys") || "null");
        return Array.isArray(saved) && saved.length > 0 ? saved : [
          "o2_b1s1",
          "o2_b1s2",
          "stft",
          "ltft"
        ];
      } catch {
        return [
          "o2_b1s1",
          "o2_b1s2",
          "stft",
          "ltft"
        ];
      }
    });
    const [customNorm, setCustomNorm] = useState6(() => {
      try {
        return localStorage.getItem("obd_custom_chart_norm") === "1";
      } catch {
        return false;
      }
    });
    const [rightTab, setRightTab] = useState6("pids");
    const [showUnsupported, setShowUnsupported] = useState6(false);
    const [errorMsg, setErrorMsg] = useState6("");
    const [shareToast, setShareToast] = useState6("");
    const [ecuWriteUnlocked, setEcuWriteUnlocked] = useState6(() => {
      try {
        return localStorage.getItem("obd2_ecu_write_unlocked") === "1";
      } catch {
        return false;
      }
    });
    const [mobileTab, setMobileTab] = useState6("live");
    const [liveSubTab, setLiveSubTab] = useState6("overview");
    const [driveStoryModal, setDriveStoryModal] = useState6(null);
    const garageTapRef = useRef3({
      count: 0,
      lastAt: 0
    });
    const toastTimerRef = useRef3(null);
    const petrolInputRef = useRef3(null);
    const profilesRef = useRef3({});
    const allProfiles = useMemo(() => {
      const merged = {
        ...profilesRef.current
      };
      for (const c of customCars) merged[c.id] = customCarToProfile(c);
      return merged;
    }, [
      customCars
    ]);
    const obd = useObdConnection({
      vehicle,
      setVehicle,
      allProfiles,
      petrolInputRef,
      setMobileTab,
      setErrorMsg,
      setDriveStoryModal
    });
    const mergedProfiles = useMemo(() => {
      const merged = {
        ...obd.profiles
      };
      for (const c of customCars) merged[c.id] = customCarToProfile(c);
      profilesRef.current = obd.profiles;
      return merged;
    }, [
      obd.profiles,
      customCars
    ]);
    const showToast = (msg) => {
      setShareToast(msg);
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setShareToast(""), 2500);
    };
    useEffect7(() => () => clearTimeout(toastTimerRef.current), []);
    const sess = useSessions({
      connected: obd.status.connected,
      mobileTab,
      onToast: showToast,
      onError: setErrorMsg
    });
    const handleGarageSecretTap = () => {
      if (ecuWriteUnlocked) return;
      const now = Date.now();
      const prev = garageTapRef.current;
      const count = now - prev.lastAt > 1500 ? 1 : prev.count + 1;
      garageTapRef.current = {
        count,
        lastAt: now
      };
      if (count >= 10) {
        garageTapRef.current = {
          count: 0,
          lastAt: 0
        };
        setEcuWriteUnlocked(true);
        try {
          localStorage.setItem("obd2_ecu_write_unlocked", "1");
        } catch {
        }
        showToast("ECU Write / Maintenance unlocked");
      } else if (count >= 7) {
        const rem = 10 - count;
        showToast(`${rem} more ${rem === 1 ? "tap" : "taps"} to unlock ECU Write`);
      }
    };
    const lockEcuWrite = () => {
      setEcuWriteUnlocked(false);
      try {
        localStorage.removeItem("obd2_ecu_write_unlocked");
      } catch {
      }
      showToast("ECU Write hidden");
    };
    const activeProfile = mergedProfiles[vehicle] || {
      name: vehicle,
      has_turbo: true
    };
    const supportedSet = useMemo(() => new Set(obd.status.supported_pids || []), [
      obd.status.supported_pids
    ]);
    const visiblePids = useMemo(() => {
      return obd.pidCatalog.filter((p) => {
        if (showUnsupported) return true;
        if (!obd.status.connected) return true;
        if (p.pid === "CALC" || p.pid === "ATRV") return p.key !== "boost_psi" || activeProfile.has_turbo;
        return supportedSet.has(p.pid) || obd.metrics[p.key] != null;
      });
    }, [
      obd.pidCatalog,
      showUnsupported,
      obd.status.connected,
      supportedSet,
      obd.metrics,
      activeProfile.has_turbo
    ]);
    const redFlags = useMemo(() => {
      const metricFlags = (obd.backendAlerts || []).map((a) => ({
        key: a.key || a.pid_key,
        severity: normalizeSeverity(a.severity || a.level || "warn"),
        title: a.title || a.text || a.message || "Alert",
        description: a.description || a.detail || ""
      }));
      return [
        ...metricFlags,
        ...evaluateDtcFlags(obd.dtcData, activeProfile)
      ];
    }, [
      obd.backendAlerts,
      obd.dtcData,
      activeProfile
    ]);
    const severityMap = useMemo(() => buildSeverityMap(redFlags), [
      redFlags
    ]);
    const passportVisible = isDesktopLg || !isMobileLandscape && mobileTab === "passport";
    const healthPassport = useMemo(() => passportVisible ? evaluateHealthPassport({
      status: obd.status,
      metrics: obd.metrics,
      dtcData: obd.dtcData,
      mode06Data: obd.mode06Data,
      profile: activeProfile
    }) : null, [
      passportVisible,
      obd.status,
      obd.metrics,
      obd.dtcData,
      obd.mode06Data,
      activeProfile
    ]);
    const saveCarForm = (nextCar) => {
      const isEdit = Boolean(editingCar);
      const updated = isEdit ? customCars.map((c) => c.id === nextCar.id ? nextCar : c) : [
        ...customCars,
        nextCar
      ];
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
      if (vehicle === id) setVehicle(Object.keys(obd.profiles)[0] || "i20_turbo_dct");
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
      onError: setErrorMsg
    });
    const toggleCustomKey = (k) => {
      setCustomKeys((prev) => {
        const next = prev.includes(k) ? prev.filter((x) => x !== k) : [
          ...prev,
          k
        ];
        try {
          localStorage.setItem("obd_custom_chart_keys", JSON.stringify(next));
        } catch {
        }
        return next;
      });
    };
    const toggleCustomNorm = () => {
      setCustomNorm((prev) => {
        const next = !prev;
        try {
          localStorage.setItem("obd_custom_chart_norm", next ? "1" : "0");
        } catch {
        }
        return next;
      });
    };
    const hasFaultBanner = redFlags.some((f) => normalizeSeverity(f.severity) === "error") || obd.dtcData?.mil_on || (obd.dtcData?.dtcs?.length || 0) > 0 || (obd.dtcData?.permanent_dtcs?.length || 0) > 0;
    return /* @__PURE__ */ React.createElement("div", {
      className: "max-w-7xl mx-auto lg:px-6 space-y-3 md:space-y-4"
    }, /* @__PURE__ */ React.createElement(HeaderBar, {
      isMobileLandscape,
      status: obd.status,
      activeProfile,
      metrics: obd.metrics,
      theme,
      onToggleTheme: () => setTheme((t) => t === "light" ? "amoled" : "light"),
      onShareSnapshot: shareSnapshot
    }), errorMsg && /* @__PURE__ */ React.createElement("div", {
      role: "alert",
      className: "bg-rose-950/60 border border-rose-700/60 text-rose-200 px-3 py-2 rounded-lg text-xs md:text-sm flex justify-between items-center"
    }, /* @__PURE__ */ React.createElement("span", null, errorMsg), /* @__PURE__ */ React.createElement("button", {
      onClick: () => setErrorMsg(""),
      "aria-label": "Dismiss error",
      className: "text-xs underline ml-3 px-2 py-1 rounded"
    }, "Dismiss")), shareToast && /* @__PURE__ */ React.createElement("div", {
      role: "status",
      "aria-live": "polite",
      className: "bg-emerald-950/70 border border-emerald-700/60 text-emerald-200 px-3 py-2 rounded-lg text-xs md:text-sm"
    }, shareToast), hasFaultBanner && (() => {
      const firstErr = redFlags.find((f) => normalizeSeverity(f.severity) === "error");
      const dtcCount = (obd.dtcData?.dtcs?.length || 0) + (obd.dtcData?.permanent_dtcs?.length || 0);
      return /* @__PURE__ */ React.createElement("div", {
        role: "alert",
        className: "bg-rose-950/80 border border-rose-600/80 text-rose-100 px-3 py-2 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2"
      }, /* @__PURE__ */ React.createElement("div", {
        className: "flex items-center gap-2 min-w-0"
      }, /* @__PURE__ */ React.createElement("span", {
        className: "w-2 h-2 rounded-full bg-rose-400 animate-pulse flex-shrink-0"
      }), /* @__PURE__ */ React.createElement("span", {
        className: "font-semibold truncate"
      }, firstErr ? firstErr.title : obd.dtcData?.mil_on ? "Check Engine Light (MIL) ON" : `${dtcCount} Active Fault Code(s)`)), /* @__PURE__ */ React.createElement("div", {
        className: "flex items-center gap-1.5 flex-shrink-0"
      }, /* @__PURE__ */ React.createElement("button", {
        onClick: () => {
          setMobileTab("live");
          setLiveSubTab("mechanic");
          setRightTab("anomalies");
        },
        className: "px-2.5 py-1 rounded-md bg-rose-900/80 hover:bg-rose-800 border border-rose-600/70 text-[11px] font-medium"
      }, "Debug Alerts"), /* @__PURE__ */ React.createElement("button", {
        onClick: () => setMobileTab("passport"),
        className: "px-2.5 py-1 rounded-md bg-rose-900/80 hover:bg-rose-800 border border-rose-600/70 text-[11px] font-medium"
      }, "Passport")));
    })(), /* @__PURE__ */ React.createElement("main", {
      className: `px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] lg:px-0 ${isMobileLandscape ? "pt-[max(0.5rem,env(safe-area-inset-top))] pb-[max(0.5rem,env(safe-area-inset-bottom))]" : "pb-[calc(5.25rem+env(safe-area-inset-bottom))]"} lg:pb-6 space-y-3 md:space-y-4`
    }, /* @__PURE__ */ React.createElement(GaragePanel, {
      isMobileLandscape,
      mobileTab,
      vehicle,
      allProfiles: mergedProfiles,
      activeProfile,
      status: obd.status,
      connecting: obd.connecting,
      scanning: obd.scanning,
      devices: obd.devices,
      selectedDevice: obd.selectedDevice,
      adapterTest: obd.adapterTest,
      petrolPrice: obd.petrolPrice,
      confirmedPetrolPrice: obd.confirmedPetrolPrice,
      petrolInputRef,
      onSelectVehicle: setVehicle,
      onOpenAddCar: () => {
        setEditingCar(null);
        setCarModalOpen(true);
      },
      onOpenEditCar: (car) => {
        setEditingCar(car);
        setCarModalOpen(true);
      },
      onDeleteCustomCar: deleteCustomCar,
      onSelectDevice: obd.setSelectedDevice,
      onScanDevices: obd.scanDevices,
      onConnectSelected: obd.connectSelected,
      onDisconnect: obd.disconnect,
      onConnectSim: obd.connectSim,
      onTestAdapter: obd.testAdapter,
      onCloseAdapterTest: () => obd.setAdapterTest({
        running: false,
        results: null,
        error: null
      }),
      onResetPeaks: obd.resetPeaks,
      onPetrolPriceChange: obd.setPetrolPrice,
      onUpdatePetrolPrice: obd.updatePetrolPrice
    }), /* @__PURE__ */ React.createElement(LiveView, {
      isMobileLandscape,
      mobileTab,
      liveSubTab,
      onSelectLiveSubTab: setLiveSubTab,
      status: obd.status,
      connecting: obd.connecting,
      activeProfile,
      metrics: obd.metrics,
      stats: obd.stats,
      confirmedPetrolPrice: obd.confirmedPetrolPrice,
      driveScore: obd.driveScore,
      perfTimer: obd.perfTimer,
      redFlags,
      anomalies: obd.anomalies,
      history: obd.history,
      chartPaused,
      onToggleChartPaused: () => setChartPaused((p) => !p),
      customOpen,
      onToggleCustomOpen: () => setCustomOpen((o) => !o),
      customKeys,
      onToggleCustomKey: toggleCustomKey,
      customNorm,
      onToggleCustomNorm: toggleCustomNorm,
      pidCatalog: obd.pidCatalog,
      theme,
      rightTab,
      onSelectRightTab: setRightTab,
      visiblePids,
      showUnsupported,
      onToggleShowUnsupported: setShowUnsupported,
      severityMap,
      rawCmd: obd.rawCmd,
      rawLog: obd.rawLog,
      onRawCmdChange: obd.setRawCmd,
      onSendRaw: obd.sendRaw,
      onGoToGarage: () => setMobileTab("garage"),
      onConnectSim: obd.connectSim,
      onResetTrip: obd.resetTrip,
      onResetPerfRun: obd.resetPerfRun
    }), /* @__PURE__ */ React.createElement(PassportView, {
      isMobileLandscape,
      mobileTab,
      healthPassport,
      status: obd.status,
      dtcData: obd.dtcData,
      dtcHistory: obd.dtcHistory,
      mode06Data: obd.mode06Data,
      loadingMode06: obd.loadingMode06,
      onShareSnapshot: shareSnapshot,
      onReadDTCs: obd.readDTCs,
      onReadMode06: obd.readMode06
    }), /* @__PURE__ */ React.createElement(TripsView, {
      isMobileLandscape,
      mobileTab,
      sessions: sess.sessions,
      sessionsLoading: sess.sessionsLoading,
      sessionsError: sess.sessionsError,
      pendingDeleteId: sess.pendingDeleteId,
      onRefresh: sess.fetchSessions,
      onDismissError: () => sess.setSessionsError(null),
      onOpenStory: setDriveStoryModal,
      onExportSession: sess.exportSession,
      onSetPendingDelete: sess.setPendingDeleteId,
      onDeleteSession: sess.deleteSession
    }), /* @__PURE__ */ React.createElement(EcuWriteSection, {
      unlocked: ecuWriteUnlocked,
      connected: obd.status.connected,
      isMobileLandscape,
      mobileTab,
      onClearDTCs: obd.clearDTCs,
      onLock: lockEcuWrite,
      onError: setErrorMsg
    })), /* @__PURE__ */ React.createElement(CarBuilderModal, {
      open: carModalOpen,
      editingCar,
      onClose: () => setCarModalOpen(false),
      onSave: saveCarForm
    }), /* @__PURE__ */ React.createElement(DriveStoryModal, {
      story: driveStoryModal,
      onClose: () => setDriveStoryModal(null),
      onDone: () => {
        setDriveStoryModal(null);
        setMobileTab("trips");
      }
    }), /* @__PURE__ */ React.createElement(MobileTabBar, {
      isMobileLandscape,
      mobileTab,
      badgeCount: redFlags.length + obd.anomalies.length,
      onSelectTab: (tabId) => {
        setMobileTab(tabId);
        if (tabId === "garage") handleGarageSecretTap();
      }
    }));
  }

  // static/src/main.jsx
  ReactDOM.createRoot(document.getElementById("root")).render(/* @__PURE__ */ React.createElement(App, null));
})();
