import { normalizeSeverity } from "./constants.js";

export const DTC_DICT = {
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
  P0500: "Vehicle Speed Sensor (VSS) malfunction.",
};

export function explainDTC(code) {
  if (DTC_DICT[code]) return DTC_DICT[code];
  const prefix = code?.[0];
  if (prefix === "P") return "Powertrain (engine/transmission/emissions) fault code.";
  if (prefix === "C") return "Chassis (ABS/wheel speed/steering) fault code.";
  if (prefix === "B") return "Body (airbag/climate/interior) fault code.";
  if (prefix === "U") return "Network (CAN bus communication) fault code.";
  return "OBD2 diagnostic trouble code.";
}

export function evaluateDtcFlags(dtcData, _profile) {
  const flags = [];
  if (!dtcData) return flags;
  if (dtcData.mil_on) {
    flags.push({
      id: "mil_on",
      key: "mil",
      severity: "error",
      title: "Check Engine Light (MIL) is ON",
      description: "ECU has illuminated the Malfunction Indicator Lamp. Inspect stored fault codes.",
      logText: "Check Engine Light (MIL) is ON",
    });
  }
  if (dtcData.dtcs?.length) {
    flags.push({
      id: "stored_dtcs",
      key: "dtc",
      severity: "error",
      title: `Stored Fault Codes: ${dtcData.dtcs.join(", ")}`,
      description: dtcData.dtcs.map((c) => `${c}: ${explainDTC(c)}`).join(" | "),
      logText: `Stored Fault Codes: ${dtcData.dtcs.join(", ")}`,
    });
  }
  if (dtcData.pending_dtcs?.length) {
    flags.push({
      id: "pending_dtcs",
      key: "dtc",
      severity: "warn",
      title: `Pending Fault Codes: ${dtcData.pending_dtcs.join(", ")}`,
      description: dtcData.pending_dtcs.map((c) => `${c}: ${explainDTC(c)}`).join(" | "),
      logText: `Pending Fault Codes: ${dtcData.pending_dtcs.join(", ")}`,
    });
  }
  if (dtcData.permanent_dtcs?.length) {
    flags.push({
      id: "permanent_dtcs",
      key: "dtc",
      severity: "error",
      title: `Permanent Fault Codes: ${dtcData.permanent_dtcs.join(", ")}`,
      description: dtcData.permanent_dtcs.map((c) => `${c}: ${explainDTC(c)}`).join(" | "),
      logText: `Permanent Fault Codes: ${dtcData.permanent_dtcs.join(", ")}`,
    });
  }
  if (dtcData.monitors?.some((m) => m.name === "Catalyst" && !m.ready)) {
    flags.push({
      id: "cat_incomplete",
      key: "monitors",
      severity: "info",
      title: "Catalyst readiness monitor: Incomplete",
      description: "ECU has not completed its catalytic converter check yet (relevant for PUC).",
      logText: "Catalyst readiness monitor incomplete",
    });
  }
  return flags;
}

export function buildSeverityMap(redFlags) {
  const map = new Map();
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
