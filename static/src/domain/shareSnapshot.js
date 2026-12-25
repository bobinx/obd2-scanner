export async function buildAndShareSnapshot({
  vehicle,
  activeProfile,
  status,
  pidCatalog,
  metrics,
  stats,
  dtcData,
  mode06Data,
  onToast,
  onError,
}) {
  const rawPids = pidCatalog.filter(
    (p) => p.pid !== "CALC" && p.key !== "dist_since_clear_km" && p.key !== "warmups_since_clear" && metrics[p.key] != null
  );
  const mode06Tests = Array.isArray(mode06Data) ? mode06Data : (mode06Data?.tests || []);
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
  const fmtByEcu = (mapObj, unit) => Object.keys(mapObj).length > 1
    ? ` [${Object.entries(mapObj).sort().map(([e, v]) => `${e}=${v}${unit}`).join(", ")}]`
    : "";

  const lines = [
    `# OBD2 Raw Telemetry Snapshot`,
    `- Vehicle: ${activeProfile.name} (${activeProfile.displacement_l || "?"} L)`,
    ...(status.capabilities ? [`- ECU Capabilities: ${[
      status.capabilities.ignition ? `ignition=${status.capabilities.ignition}` : null,
      status.capabilities.fuel_type ? `fuel=${status.capabilities.fuel_type}` : null,
      status.capabilities.direct_injection ? "DI=yes" : null,
      status.capabilities.turbo_detected ? "boost=yes" : null,
    ].filter(Boolean).join(", ") || "N/A"}`] : []),
    `- Timestamp: ${new Date().toISOString()}`,
    `- Connection: ${status.connected ? `${status.mode.toUpperCase()} | ${status.elm_version || "ELM327"} | ${status.protocol || "Auto"}` : "Disconnected"}`,
    `- Supported PIDs (${status.supported_pid_count || 0}): ${(status.supported_pids || []).join(", ") || "N/A"}`,
    ``,
    `## ECU Readings (Raw PIDs)`,
    ...(rawPids.length
      ? rawPids.map((p) => {
          const st = stats[p.key];
          const rng = st ? ` (min ${st.min}, max ${st.max})` : "";
          return `- ${p.pid} ${p.label}: ${metrics[p.key]} ${p.unit}${rng}`;
        })
      : ["- No live readings captured yet."]),
    ``,
    `## Faults & Readiness (Raw ECU)`,
  ];
  if (dtcData?.captured_at) {
    lines.push(`- Snapshot captured: ${new Date(dtcData.captured_at * 1000).toISOString()}`);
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
    for (const t of [...mode06Failed, ...mode06NA]) {
      const label = t.status ? String(t.status).toUpperCase() : (t.passed === false ? "FAIL" : "N/A");
      const ecu = t.ecu_id ? `ECU ${t.ecu_id} ` : "";
      const midTid = t.mid ? `${t.mid}/${t.tid || "?"}` : `TID ${t.tid || "?"}`;
      const unitStr = t.unit ? ` ${t.unit}` : (t.uasid ? ` (raw, UASID ${t.uasid})` : " (raw)");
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
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: report }),
    });
    if (res.ok) onToast("Opened iOS share sheet");
    else onError("Share failed");
    return;
  }
  try {
    await navigator.clipboard.writeText(report);
    onToast("Snapshot copied to clipboard");
  } catch {
    const blob = new Blob([report], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `obd2_snapshot_${vehicle}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast("Downloaded snapshot .md");
  }
}
