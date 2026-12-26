import { isClosedLoopFuel } from "./constants.js";

export function evaluateHealthPassport({ status, metrics, dtcData, mode06Data, profile }) {
  const hasLive = Boolean(status?.connected) || Object.keys(metrics || {}).length > 0;
  const hasScan = Boolean(dtcData) || Boolean(mode06Data);
  if (!hasLive && !hasScan) {
    return {
      verdict: "WAITING FOR DATA",
      badgeCls: "bg-slate-800 border-slate-600 text-slate-300",
      summary: "Connect to a vehicle or run a Demo scan to evaluate vehicle health checks.",
      groups: [],
      checks: [],
    };
  }

  const sp = profile?.specs || {};
  const trimLim = sp.fuel_trim_warn_pct ?? 10;
  const coolantMax = sp.coolant_max ?? 102;
  const coolantMin = sp.coolant_normal_min ?? 75;

  // Group 1: Tamper & Faults
  const tamperFaultChecks = [];
  const dist = dtcData?.dist_since_clear_km ?? metrics?.dist_since_clear_km;
  const warm = dtcData?.warmups_since_clear ?? metrics?.warmups_since_clear;
  const monitors = dtcData?.monitors || [];
  const incompleteCount = monitors.filter((m) => !m.ready).length;
  if (dist != null && dist < 50 && incompleteCount > 0) {
    tamperFaultChecks.push({
      label: "Code-Clear Tamper (0131)",
      status: "RED FLAG",
      detail: `${dist} km since clear with ${incompleteCount} incomplete readiness monitor(s) — codes may have been cleared right before sale.`,
    });
  } else if (dist != null && dist < 50) {
    tamperFaultChecks.push({
      label: "Code-Clear Tamper (0131)",
      status: "CAUTION",
      detail: `Only ${dist} km (${warm ?? "?"} warm-ups) since last code clear. Drive 50+ km to confirm no hidden faults return.`,
    });
  } else if (dist != null) {
    tamperFaultChecks.push({
      label: "Code-Clear Tamper (0131)",
      status: "PASS",
      detail: `${dist} km and ${warm ?? "?"} warm-up(s) since last code clear.`,
    });
  } else {
    tamperFaultChecks.push({
      label: "Code-Clear Tamper (0131)",
      status: "CAUTION",
      detail: "Tap Read codes (safe) below to inspect 0131 distance since clear and readiness.",
    });
  }

  const stored = dtcData?.dtcs || [];
  const pending = dtcData?.pending_dtcs || [];
  const perm = dtcData?.permanent_dtcs || [];
  if (dtcData?.mil_on || stored.length > 0 || perm.length > 0) {
    const all = [...new Set([...stored, ...perm])];
    tamperFaultChecks.push({
      label: "Fault Codes (03 / 0A / MIL)",
      status: "RED FLAG",
      detail: `${dtcData?.mil_on ? "MIL ON · " : ""}${all.length ? all.join(", ") : "Active fault(s) present"}.`,
    });
  } else if (pending.length > 0) {
    tamperFaultChecks.push({
      label: "Fault Codes (07 Pending)",
      status: "CAUTION",
      detail: `Pending DTC(s): ${pending.join(", ")}.`,
    });
  } else if (dtcData) {
    tamperFaultChecks.push({
      label: "Fault Codes (03 / 07 / 0A)",
      status: "PASS",
      detail: "MIL OFF · 0 stored, 0 pending, 0 permanent DTCs.",
    });
  } else {
    tamperFaultChecks.push({
      label: "Fault Codes (03 / 07 / 0A)",
      status: "CAUTION",
      detail: "Fault codes not scanned yet — tap Read codes (safe) below.",
    });
  }

  const m6Tests = Array.isArray(mode06Data) ? mode06Data : (mode06Data?.tests || []);
  const m6Failed = m6Tests.filter((t) => t.passed === false || t.status === "fail");
  const m6Passed = m6Tests.filter((t) => t.passed === true || t.status === "pass");
  if (m6Failed.length > 0) {
    tamperFaultChecks.push({
      label: "Mode 06 Component Tests",
      status: "RED FLAG",
      detail: `${m6Failed.length} test(s) failed (${m6Failed.map((t) => `${t.mid || ""}/${t.tid || "?"}`).slice(0, 3).join(", ")}).`,
    });
  } else if (mode06Data?.status === "unsupported") {
    tamperFaultChecks.push({
      label: "Mode 06 Component Tests",
      status: "PASS",
      detail: `Mode 06 not supported by this ECU${mode06Data.nrc ? ` (NRC ${mode06Data.nrc})` : ""}.`,
    });
  } else if (m6Tests.length > 0) {
    tamperFaultChecks.push({
      label: "Mode 06 Component Tests",
      status: "PASS",
      detail: `${m6Passed.length} passed, 0 failed across ${m6Tests.length} test(s).`,
    });
  } else {
    tamperFaultChecks.push({
      label: "Mode 06 Component Tests",
      status: "CAUTION",
      detail: "Mode 06 not run yet — tap Mode 06 On-Board Tests below.",
    });
  }

  // Group 2: Emissions & PUC
  const emissionsChecks = [];
  const catMon = monitors.find((m) => /cat/i.test(m.name || ""));
  if (!dtcData) {
    emissionsChecks.push({
      label: "Catalyst Readiness (0101)",
      status: "CAUTION",
      detail: "Tap Read codes (safe) below to verify 0101 Catalyst monitor.",
    });
  } else if (!catMon) {
    emissionsChecks.push({
      label: "Catalyst Readiness (0101)",
      status: "PASS",
      detail: "Catalyst monitor not listed / N/A on this ECU.",
    });
  } else if (catMon.ready) {
    emissionsChecks.push({
      label: "Catalyst Readiness (0101)",
      status: "PASS",
      detail: `${catMon.name}: Ready.`,
    });
  } else {
    emissionsChecks.push({
      label: "Catalyst Readiness (0101)",
      status: "RED FLAG",
      detail: `${catMon.name}: Incomplete — complete a drive cycle before PUC test.`,
    });
  }

  if (metrics?.fuel_status == null) {
    emissionsChecks.push({
      label: "Closed-Loop Fuel (0103)",
      status: "CAUTION",
      detail: "Waiting for 0103 fuel system status.",
    });
  } else if (isClosedLoopFuel(metrics)) {
    emissionsChecks.push({
      label: "Closed-Loop Fuel (0103)",
      status: "PASS",
      detail: `${metrics.fuel_status}.`,
    });
  } else {
    emissionsChecks.push({
      label: "Closed-Loop Fuel (0103)",
      status: "CAUTION",
      detail: `${metrics.fuel_status} — warm engine to operating temp for closed-loop lambda control.`,
    });
  }

  const catT = metrics?.cat_temp_b1s1;
  if (catT == null) {
    emissionsChecks.push({
      label: "Catalyst Temp (013C)",
      status: "CAUTION",
      detail: "013C not reported by ECU yet.",
    });
  } else if (catT > 900) {
    emissionsChecks.push({
      label: "Catalyst Temp (013C)",
      status: "RED FLAG",
      detail: `${Math.round(catT)} °C — catalyst over-temperature.`,
    });
  } else if (catT < 350) {
    emissionsChecks.push({
      label: "Catalyst Temp (013C)",
      status: "CAUTION",
      detail: `${Math.round(catT)} °C — catalyst not yet at light-off (≥350 °C).`,
    });
  } else {
    emissionsChecks.push({
      label: "Catalyst Temp (013C)",
      status: "PASS",
      detail: `${Math.round(catT)} °C — active light-off range.`,
    });
  }

  const stft = metrics?.stft;
  const ltft = metrics?.ltft;
  if (stft == null && ltft == null) {
    emissionsChecks.push({
      label: "Fuel Trims (STFT / LTFT)",
      status: "CAUTION",
      detail: "Waiting for STFT / LTFT readings.",
    });
  } else if ((ltft != null && Math.abs(ltft) > 20) || (stft != null && Math.abs(stft) > 20)) {
    emissionsChecks.push({
      label: "Fuel Trims (STFT / LTFT)",
      status: "RED FLAG",
      detail: `STFT ${stft != null ? stft.toFixed(1) + "%" : "--"} · LTFT ${ltft != null ? ltft.toFixed(1) + "%" : "--"} (severe mixture fault >±20%).`,
    });
  } else if ((ltft != null && Math.abs(ltft) > trimLim) || (stft != null && Math.abs(stft) > trimLim)) {
    emissionsChecks.push({
      label: "Fuel Trims (STFT / LTFT)",
      status: "CAUTION",
      detail: `STFT ${stft != null ? stft.toFixed(1) + "%" : "--"} · LTFT ${ltft != null ? ltft.toFixed(1) + "%" : "--"} (elevated >±${trimLim}%).`,
    });
  } else {
    emissionsChecks.push({
      label: "Fuel Trims (STFT / LTFT)",
      status: "PASS",
      detail: `STFT ${stft != null ? stft.toFixed(1) + "%" : "--"} · LTFT ${ltft != null ? ltft.toFixed(1) + "%" : "--"} (within ±${trimLim}%).`,
    });
  }

  const o1 = metrics?.o2_b1s1;
  const o1Wb = metrics?.o2_b1s1_wb_lambda;
  const o2 = metrics?.o2_b1s2;
  if (o1 == null && o1Wb == null && o2 == null) {
    emissionsChecks.push({
      label: "O2 Sensors (B1S1 / B1S2)",
      status: "CAUTION",
      detail: "Waiting for O2 readings.",
    });
  } else {
    const b1s2Note = o2 == null
      ? "B1S2 not reported"
      : o2 >= 1.26
        ? `B1S2 ${o2.toFixed(3)} V (0xFF no signal / single-O2 calibration)`
        : `B1S2 ${o2.toFixed(3)} V`;
    if (o1 != null && (o1 < 0.05 || o1 > 1.1)) {
      emissionsChecks.push({
        label: "O2 Sensors (B1S1 / B1S2)",
        status: "CAUTION",
        detail: `B1S1 ${o1.toFixed(3)} V (check switching) · ${b1s2Note}.`,
      });
    } else if (o1 == null && o1Wb != null) {
      emissionsChecks.push({
        label: "O2 Sensors (B1S1 / B1S2)",
        status: "PASS",
        detail: `Wideband B1S1 ${o1Wb.toFixed(3)} λ · ${b1s2Note}.`,
      });
    } else {
      emissionsChecks.push({
        label: "O2 Sensors (B1S1 / B1S2)",
        status: "PASS",
        detail: `B1S1 ${o1 != null ? o1.toFixed(3) + " V" : "--"} · ${b1s2Note}.`,
      });
    }
  }

  // Group 3: 12V & Thermal
  const electricalThermalChecks = [];
  const volt = metrics?.ctrl_mod_v ?? metrics?.battery_v;
  const rpm = metrics?.rpm;
  if (volt == null) {
    electricalThermalChecks.push({
      label: "12V Battery & Alternator",
      status: "CAUTION",
      detail: "Waiting for 12V voltage reading.",
    });
  } else if ((rpm != null && rpm > 400 && (volt < 13.0 || volt > 15.0)) || volt < 11.8) {
    electricalThermalChecks.push({
      label: "12V Battery & Alternator",
      status: "RED FLAG",
      detail: `${volt.toFixed(2)} V${rpm > 400 ? " while running (expected 13.5–14.8 V)" : " resting (low battery)"}.`,
    });
  } else if (rpm != null && rpm > 400 && volt < 13.4) {
    electricalThermalChecks.push({
      label: "12V Battery & Alternator",
      status: "CAUTION",
      detail: `${volt.toFixed(2)} V while running — marginal alternator output.`,
    });
  } else {
    electricalThermalChecks.push({
      label: "12V Battery & Alternator",
      status: "PASS",
      detail: `${volt.toFixed(2)} V${rpm > 400 ? " (charging normal)" : " (resting normal)"}.`,
    });
  }

  const coolant = metrics?.coolant_temp;
  if (coolant == null) {
    electricalThermalChecks.push({
      label: "Coolant Temp (0105)",
      status: "CAUTION",
      detail: "Waiting for coolant temperature reading.",
    });
  } else if (coolant >= coolantMax) {
    electricalThermalChecks.push({
      label: "Coolant Temp (0105)",
      status: "RED FLAG",
      detail: `${Math.round(coolant)} °C — overheating (max ${coolantMax} °C).`,
    });
  } else if ((metrics?.run_time_s ?? 0) > 420 && coolant < coolantMin - 10) {
    electricalThermalChecks.push({
      label: "Coolant Temp (0105)",
      status: "CAUTION",
      detail: `${Math.round(coolant)} °C after 7+ min — slow warm-up (thermostat may be stuck open).`,
    });
  } else if (coolant < coolantMin) {
    electricalThermalChecks.push({
      label: "Coolant Temp (0105)",
      status: "CAUTION",
      detail: `${Math.round(coolant)} °C — warming up (normal ≥${coolantMin} °C).`,
    });
  } else {
    electricalThermalChecks.push({
      label: "Coolant Temp (0105)",
      status: "PASS",
      detail: `${Math.round(coolant)} °C — normal operating range.`,
    });
  }

  const groups = [
    { id: "tamper_faults", title: "Tamper & Faults", checks: tamperFaultChecks },
    { id: "emissions_puc", title: "Emissions & PUC", checks: emissionsChecks },
    { id: "electrical_thermal", title: "12V & Thermal", checks: electricalThermalChecks },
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
      checks,
    };
  }
  if (hasCaution) {
    return {
      verdict: "CAUTION",
      badgeCls: "bg-amber-950/80 border-amber-600 text-amber-200",
      summary: "Some checks need attention or haven't been scanned yet.",
      groups,
      checks,
    };
  }
  return {
    verdict: "PASS",
    badgeCls: "bg-emerald-950/80 border-emerald-600 text-emerald-200",
    summary: "All tamper, fault, emissions, 12V, and thermal checks look healthy.",
    groups,
    checks,
  };
}
