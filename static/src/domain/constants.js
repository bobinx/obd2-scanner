export const MAX_POINTS = 120;
export const DEFAULT_CHART_WINDOW_SEC = 300;
export const MAX_CHART_WINDOW_SEC = 300;
export const MAX_HISTORY_POINTS = 4000;
export const CHART_WINDOWS = [
  { sec: 120, label: "2m" },
  { sec: 300, label: "5m" },
];

export function sliceHistoryByWindow(history, windowSec) {
  const ts = history?.timestamps;
  if (!Array.isArray(ts) || ts.length === 0) return history;
  const cutoff = ts[ts.length - 1] - windowSec * 1000;
  let start = 0;
  while (start < ts.length && ts[start] < cutoff) start++;
  if (start <= 0) return history;
  const out = {};
  for (const [k, v] of Object.entries(history)) {
    out[k] = Array.isArray(v) ? v.slice(start) : v;
  }
  return out;
}

export const PID_GUIDE = {
  rpm: "Engine speed. Warm idle is 750–950 rpm.",
  speed: "Road speed from VSS/ABS.",
  coolant_temp: "Engine coolant temp. Normal warm is 85–98 °C; >103 °C is overheating.",
  throttle: "Throttle plate opening (%). Closed idle is ~12–17%.",
  accel_pedal: "Driver pedal sensor (%).",
  engine_load: "Calculated air/torque load (%). Idle is ~12–28%.",
  intake_temp: "Air temp entering intake. High >65 °C means heat soak.",
  map_kpa: "Manifold pressure. Idle vacuum ~25–35 kPa; >baro means turbo boost.",
  baro_kpa: "Local atmospheric pressure (~101 kPa at sea level).",
  maf_gps: "Measured intake air mass flow (g/s).",
  rail_pressure_kpa: "GDI high-pressure fuel rail (~7,500–9,500 kPa at idle).",
  timing_adv: "Ignition spark advance before TDC (°).",
  stft: "Short-term fuel correction. Healthy is within ±5%.",
  ltft: "Long-term learned fuel correction. >±10% flags lean/rich mixture.",
  o2_b1s1: "Upstream O2 sensor (pre-cat). Should oscillate 0.1–0.85 V in closed loop.",
  o2_b1s1_wb_lambda: "Wideband upstream O2 equivalence ratio (0124/0134). ~1.000 at stoich; <1.000 rich under boost.",
  o2_b1s1_wb_v: "Wideband upstream O2 sensor voltage (0124).",
  o2_b1s1_wb_ma: "Wideband upstream O2 pump current (0134, mA). ~0 mA at stoich; negative rich, positive lean.",
  o2_b1s2: "Post-cat O2 sensor. Steady ~0.6–0.7 V means cat is working; 1.275 V = no signal.",
  abs_load_pct: "Absolute engine load (0143, %). Can exceed 100% under turbo boost.",
  rel_throttle_pct: "Relative throttle position above closed-stop (0145, %). ~0–5% at idle.",
  equiv_ratio: "Commanded lambda (1.0 = stoich 14.7:1, <1.0 = rich under boost).",
  cat_temp_b1s1: "Catalytic converter temp. Needs >350 °C to light off for PUC.",
  ambient_temp: "Outside air temperature.",
  oil_temp: "Engine oil temperature.",
  fuel_status: "Fuel system loop status (Open loop vs Closed loop O2 feedback).",
  fuel_level_pct: "Fuel tank level from ECU (012F, %). Some ECUs do not expose this PID.",
  ctrl_mod_v: "ECU control module supply voltage (0142); running ~13.5–14.5 V.",
  run_time_s: "Seconds since engine started.",
  mil_dist_km: "Distance driven with Check Engine Light on.",
  warmups_since_clear: "Warm-up cycles since fault codes were last cleared.",
  dist_since_clear_km: "Distance driven since fault codes were last cleared.",
  boost_psi: "Turbo boost above atmospheric pressure (MAP minus Baro).",
  battery_v: "Charging voltage. Engine off ~12.4 V; running ~13.5–14.5 V.",
  fuel_lph: "Estimated fuel burn rate (L/h).",
  inst_kml: "Instantaneous fuel economy (km/L).",
  trip_km: "Distance covered in this session.",
  trip_fuel_l: "Fuel consumed in this session.",
  trip_avg_kml: "Session average fuel economy (km/L).",
  trip_cost_inr: "Estimated fuel spend in ₹ for this session.",
};

export function normalizeSeverity(sev) {
  const s = String(sev || "warn").toLowerCase();
  if (s === "critical" || s === "error") return "error";
  if (s === "info") return "info";
  return "warn";
}

export const SEVERITY_STYLES = {
  error: "bg-rose-950/50 border-rose-700/70 text-rose-100",
  warn: "bg-amber-950/40 border-amber-800/60 text-amber-100",
  info: "bg-sky-950/40 border-sky-800/60 text-sky-100",
};

export const EXTRA_PIDS = [
  { pid: "0124", key: "o2_b1s1_wb_v", label: "O2 B1S1 WB (V)", unit: "V" },
  { pid: "0134", key: "o2_b1s1_wb_ma", label: "O2 B1S1 WB (mA)", unit: "mA" },
];

export const CUMULATIVE_STATS_KEYS = new Set([
  "timestamp",
  "run_time_s",
  "mil_dist_km",
  "warmups_since_clear",
  "dist_since_clear_km",
  "trip_km",
  "trip_fuel_l",
  "trip_cost_inr",
]);

export function formatPidValue(key, val) {
  if (val == null) return "--";
  if (typeof val === "string") return val;
  if (typeof val !== "number" || !Number.isFinite(val)) return "--";
  if (["rpm", "speed", "coolant_temp", "intake_temp", "ambient_temp", "oil_temp", "map_kpa", "baro_kpa", "rail_pressure_kpa", "run_time_s", "mil_dist_km", "warmups_since_clear", "dist_since_clear_km"].includes(key)) {
    return String(Math.round(val));
  }
  if (["o2_b1s1", "o2_b1s2", "o2_b1s1_wb_lambda", "o2_b1s1_wb_v", "equiv_ratio"].includes(key)) return Number(val).toFixed(3);
  if (["fuel_lph", "trip_km", "trip_cost_inr"].includes(key)) return Number(val).toFixed(2);
  if (key === "trip_fuel_l") return Number(val).toFixed(3);
  return Number(val).toFixed(1);
}

export function getPidGuide(key, profile) {
  const sp = profile?.specs || {};
  if (key === "rpm" && sp.idle_rpm_min && sp.idle_rpm_max) {
    return `Engine speed. Warm idle ${sp.idle_rpm_min}–${sp.idle_rpm_max} rpm; redline ${profile.redline_rpm || 6000} rpm.`;
  }
  if (key === "coolant_temp" && sp.coolant_max) {
    return `Engine coolant temp. Normal warm ${sp.coolant_normal_min || 85}–${sp.coolant_max} °C; >${sp.coolant_max} °C is overheating.`;
  }
  if (key === "intake_temp" && sp.iat_warn_c) {
    return `Air temp entering intake. Warn >${sp.iat_warn_c} °C (${sp.aspiration || "engine"} limit).`;
  }
  if (key === "map_kpa") {
    return profile?.has_turbo
      ? `Manifold pressure. Turbo idle ≤${sp.idle_map_max_kpa || 50} kPa; >baro indicates boost.`
      : `Manifold pressure. NA idle ≤${sp.idle_map_max_kpa || 42} kPa; higher suggests vacuum leak.`;
  }
  if (key === "boost_psi" && sp.max_boost_psi) {
    return `Turbo boost above atmospheric pressure. Stock max ~${sp.max_boost_psi} psi.`;
  }
  if (key === "rail_pressure_kpa" && sp.rail_idle_min_kpa) {
    return `GDI high-pressure fuel rail. Normal ${sp.rail_idle_min_kpa.toLocaleString()}–${sp.rail_max_kpa.toLocaleString()} kPa.`;
  }
  if (key === "stft" || key === "ltft") {
    const lim = sp.fuel_trim_warn_pct ?? 10;
    return key === "stft"
      ? `Short-term fuel correction. Normal within ±${lim}%.`
      : `Long-term learned fuel correction. Warn >±${lim}%.`;
  }
  return PID_GUIDE[key] || "";
}

export function isClosedLoopFuel(metrics) {
  if (metrics.fuel_status != null) {
    const fs = String(metrics.fuel_status).trim().toLowerCase();
    if (fs.startsWith("ol") || fs.includes("open")) return false;
    return fs === "cl" || fs === "cl-fault" || fs.startsWith("cl") || fs.includes("closed");
  }
  return (metrics.coolant_temp ?? 80) >= 60 && (metrics.rpm ?? 0) > 400;
}

export const CHART_GROUPS = {
  o2_cat: {
    label: "O2 & Catalyst",
    subtitle: "Healthy cat: B1S1 oscillates 0.1–0.9 V (or ~1.0 λ wideband) while B1S2 stays steady ~0.45–0.7 V.",
    yMin: 0,
    yMax: 1.05,
    yLabel: "V",
    y1Min: 0.6,
    y1Max: 1.5,
    y1Label: "λ",
    series: [
      { key: "o2_b1s1", label: "B1S1 Narrowband (V)", color: "#22c55e", yAxisID: "y" },
      { key: "o2_b1s2", label: "O2 B1S2 (V)", color: "#fb7185", yAxisID: "y", hideIfAbove: 1.26 },
      { key: "o2_b1s1_wb_lambda", label: "B1S1 Wideband (λ)", color: "#38bdf8", yAxisID: "y1" },
    ],
  },
  fuel_trims: {
    label: "Fuel Trims & Rail",
    subtitle: "Healthy trims: STFT and LTFT stay within ±10% (ideal ±5%); GDI rail ~7,500–9,500 kPa at idle, rising under load.",
    ySuggestedMin: -15,
    ySuggestedMax: 15,
    yLabel: "%",
    y1SuggestedMin: 0,
    y1SuggestedMax: 20000,
    y1Label: "kPa",
    series: [
      { key: "stft", label: "STFT (%)", color: "#38bdf8", yAxisID: "y" },
      { key: "ltft", label: "LTFT (%)", color: "#a855f7", yAxisID: "y" },
      { key: "rail_pressure_kpa", label: "Rail (kPa)", color: "#f59e0b", yAxisID: "y1" },
    ],
  },
  drive: {
    label: "Drive",
    subtitle: "Healthy drive: warm idle ~750–950 rpm; timing ~5–15° at idle, advancing with RPM and retarding under boost.",
    ySuggestedMin: 0,
    ySuggestedMax: 6500,
    yLabel: "RPM",
    y1SuggestedMin: -10,
    y1SuggestedMax: 120,
    y1Label: "km/h / °",
    series: [
      { key: "rpm", label: "RPM", color: "#38bdf8", yAxisID: "y" },
      { key: "speed", label: "Speed (km/h)", color: "#22c55e", yAxisID: "y1" },
      { key: "timing_adv", label: "Timing (°)", color: "#f59e0b", yAxisID: "y1" },
    ],
  },
  air: {
    label: "Turbo & Air",
    subtitle: "Healthy air: turbo idles in vacuum (-6 to -9 psi) and builds boost on throttle (NA MAP ~25–35 kPa at idle); load tracks pedal.",
    ySuggestedMin: -12,
    ySuggestedMax: 22,
    ySuggestedMinNA: 15,
    ySuggestedMaxNA: 110,
    yLabel: "PSI / kPa",
    y1SuggestedMin: 0,
    y1SuggestedMax: 100,
    y1Label: "%",
    series: [
      { key: "boost_psi", label: "Boost (PSI)", color: "#fb7185", yAxisID: "y", onlyTurbo: true },
      { key: "map_kpa", label: "MAP (kPa)", color: "#38bdf8", yAxisID: "y", onlyNA: true },
      { key: "throttle", label: "Throttle (%)", color: "#22c55e", yAxisID: "y1" },
      { key: "accel_pedal", label: "Pedal (%)", color: "#f59e0b", yAxisID: "y1" },
      { key: "engine_load", label: "Load (%)", color: "#a855f7", yAxisID: "y1" },
      { key: "abs_load_pct", label: "Abs Load (%)", color: "#22d3ee", yAxisID: "y1" },
    ],
  },
  temps: {
    label: "Temperatures",
    subtitle: "Healthy temps: coolant settles at 85–98 °C (>103 °C is hot); intake stays near ambient; catalyst reaches ≥350 °C at light-off.",
    ySuggestedMin: 20,
    ySuggestedMax: 110,
    yLabel: "°C",
    y1SuggestedMin: 200,
    y1SuggestedMax: 900,
    y1Label: "Cat °C",
    series: [
      { key: "coolant_temp", label: "Coolant (°C)", color: "#f59e0b", yAxisID: "y" },
      { key: "oil_temp", label: "Oil (°C)", color: "#fb7185", yAxisID: "y" },
      { key: "intake_temp", label: "Intake (°C)", color: "#38bdf8", yAxisID: "y" },
      { key: "ambient_temp", label: "Ambient (°C)", color: "#94a3b8", yAxisID: "y" },
      { key: "cat_temp_b1s1", label: "Catalyst (°C)", color: "#22c55e", yAxisID: "y1" },
    ],
  },
  economy: {
    label: "Fuel Economy",
    subtitle: "Healthy fuel: efficiency peaks on steady cruise and drops to 0 km/L stopped; warm idle burn ~0.5–1.1 L/h.",
    ySuggestedMin: 0,
    ySuggestedMax: 30,
    yLabel: "km/L",
    y1SuggestedMin: 0,
    y1SuggestedMax: 100,
    y1Label: "km/h / L/h",
    series: [
      { key: "inst_kml", label: "Efficiency (km/L)", color: "#22c55e", yAxisID: "y" },
      { key: "speed", label: "Speed (km/h)", color: "#38bdf8", yAxisID: "y1" },
      { key: "fuel_lph", label: "Burn Rate (L/h)", color: "#fb7185", yAxisID: "y1" },
    ],
  },
  voltage: {
    label: "Voltage",
    subtitle: "Healthy 12V: running ~13.5–14.8 V (smart alternators may dip to ~12.8 V at cruise); resting ~12.4 V.",
    ySuggestedMin: 11,
    ySuggestedMax: 15.5,
    yLabel: "V",
    series: [
      { key: "battery_v", label: "Battery (V)", color: "#a855f7", yAxisID: "y" },
      { key: "ctrl_mod_v", label: "ECU Module (V)", color: "#22d3ee", yAxisID: "y" },
    ],
  },
};

export const CUSTOM_PALETTE = ["#38bdf8", "#22c55e", "#fb7185", "#f59e0b", "#a855f7", "#22d3ee", "#e879f9", "#facc15"];

export const CUSTOM_CARS_KEY = "obd2_custom_cars_v1";

export function loadCustomCars() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_CARS_KEY) || "[]");
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function saveCustomCars(list) {
  try { localStorage.setItem(CUSTOM_CARS_KEY, JSON.stringify(list)); } catch {}
}

export function customCarToProfile(c) {
  const dispL = Number((Number(c.displacement_cc || 1000) / 1000).toFixed(2));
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
      injection: isDiesel ? "CRDi" : (hasTurbo ? "GDI/MPFi" : "MPFi"),
      fuel: c.fuel || "petrol",
      idle_rpm_min: isDiesel ? 700 : 680,
      idle_rpm_max: 950,
      coolant_max: 103,
      coolant_normal_min: 75,
      iat_warn_c: hasTurbo ? 72 : 60,
      max_boost_psi: hasTurbo ? (Number(c.max_boost_psi) || 18) : null,
      idle_map_max_kpa: hasTurbo ? 45 : 40,
      fuel_trim_warn_pct: 10,
    },
  };
}
