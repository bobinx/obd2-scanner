import Foundation

@MainActor
final class FaultEvaluator {
    private let debounceSamples = 3
    private var badCounts: [String: Int] = [:]
    private var okCounts: [String: Int] = [:]
    private var activeFaults: [String: [String: Any]] = [:]
    private var timeline: [[String: Any]] = []
    private let diskQueue = DispatchQueue(label: "com.modaxe.obd2monitor.faulthistory", qos: .utility)

    private var historyFileURL: URL? {
        FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first?
            .appendingPathComponent("fault_history.jsonl")
    }

    func reset() {
        badCounts.removeAll()
        okCounts.removeAll()
        activeFaults.removeAll()
        timeline.removeAll()
    }

    func evaluate(
        metrics: [String: Any],
        profile: VehicleProfile
    ) -> (alerts: [[String: Any]], timeline: [[String: Any]]) {
        let specs = profile.specs
        let now = Date().timeIntervalSince1970
        let coolant = metrics["coolant_temp"] as? Double
        let throttle = metrics["throttle"] as? Double
        let rpm = metrics["rpm"] as? Double

        // Fuel trims: gate on closed-loop operation (or warm, non-WOT if 0103 unavailable)
        let fuelStatus = metrics["fuel_status"] as? String
        let clOk = (fuelStatus == "CL" || fuelStatus == "CL-Fault") || (
            fuelStatus == nil
                && coolant != nil
                && coolant! >= 60.0
                && (throttle == nil || throttle! < 75.0)
        )
        if clOk {
            let trimWarn = specs.fuel_trim_warn_pct
            if let stft = metrics["stft"] as? Double {
                check(
                    id: "stft_high",
                    conditionBad: abs(stft) > trimWarn,
                    severity: "warn",
                    title: "Short Fuel Trim Out of Range",
                    detail: String(format: "STFT %+.1f%% exceeds ±%.0f%%", stft, trimWarn),
                    pid: "stft",
                    value: stft,
                    now: now
                )
            }
            if let ltft = metrics["ltft"] as? Double {
                check(
                    id: "ltft_high",
                    conditionBad: abs(ltft) > trimWarn,
                    severity: "warn",
                    title: "Long Fuel Trim Out of Range",
                    detail: String(format: "LTFT %+.1f%% exceeds ±%.0f%%", ltft, trimWarn),
                    pid: "ltft",
                    value: ltft,
                    now: now
                )
            }
            if let stft = metrics["stft"] as? Double, let ltft = metrics["ltft"] as? Double {
                let comb = stft + ltft
                check(
                    id: "fuel_trim_combined",
                    conditionBad: abs(comb) > trimWarn * 1.5,
                    severity: "critical",
                    title: "Combined Fuel Trim Excessive",
                    detail: String(format: "STFT+LTFT %+.1f%% exceeds ±%.0f%%", comb, trimWarn * 1.5),
                    pid: "stft",
                    value: round(comb * 10) / 10,
                    now: now
                )
            }
        }

        // Battery / Control Module Voltage
        if let v = (metrics["ctrl_mod_v"] as? Double) ?? (metrics["battery_v"] as? Double),
           let rpmf = rpm {
            let vPid = metrics["ctrl_mod_v"] != nil ? "ctrl_mod_v" : "battery_v"
            if rpmf > 0 {
                check(
                    id: "voltage_range",
                    conditionBad: v < 13.0 || v > 14.9,
                    severity: "warn",
                    title: "Charging Voltage Out of Range",
                    detail: String(format: "%.2f V at %.0f rpm (expected 13.0–14.9 V)", v, rpmf),
                    pid: vPid,
                    value: v,
                    now: now
                )
            } else {
                check(
                    id: "voltage_range",
                    conditionBad: v < 11.8,
                    severity: "warn",
                    title: "Low Battery Voltage",
                    detail: String(format: "%.2f V with engine off (< 11.8 V)", v),
                    pid: vPid,
                    value: v,
                    now: now
                )
            }
        }

        // Coolant overheat, thermostat stuck-open, startup thermal plausibility
        let runTime = metrics["run_time_s"] as? Double
        let ambient = metrics["ambient_temp"] as? Double
        if let cf = coolant {
            let cMax = specs.coolant_max
            let cMin = specs.coolant_normal_min
            check(
                id: "coolant_overheat",
                conditionBad: cf >= cMax,
                severity: "critical",
                title: "Coolant Overheat",
                detail: String(format: "Coolant %.0f°C >= %.0f°C", cf, cMax),
                pid: "coolant_temp",
                value: cf,
                now: now
            )
            if let rt = runTime {
                check(
                    id: "thermostat_stuck_open",
                    conditionBad: rt > 420.0 && cf < (cMin - 10.0),
                    severity: "warn",
                    title: "Thermostat Stuck Open",
                    detail: String(format: "Coolant %.0f°C < %.0f°C after %.0fs", cf, cMin - 10.0, rt),
                    pid: "coolant_temp",
                    value: cf,
                    now: now
                )
                if let af = ambient, rt < 30.0 {
                    check(
                        id: "thermal_plausibility",
                        conditionBad: cf < (af - 25.0),
                        severity: "warn",
                        title: "Startup Thermal Plausibility",
                        detail: String(format: "Coolant %.0f°C vs Ambient %.0f°C at startup", cf, af),
                        pid: "coolant_temp",
                        value: cf,
                        now: now
                    )
                }
            }
        }

        // Intake Air Temp
        if let iat = metrics["intake_temp"] as? Double {
            let iatWarn = specs.iat_warn_c
            check(
                id: "iat_high",
                conditionBad: iat >= iatWarn,
                severity: "warn",
                title: "High Intake Air Temp",
                detail: String(format: "IAT %.0f°C >= %.0f°C", iat, iatWarn),
                pid: "intake_temp",
                value: iat,
                now: now
            )
        }

        // Turbo Overboost / Underboost
        let maxBoost = specs.max_boost_psi
        if profile.has_turbo, maxBoost > 0, let boost = metrics["boost_psi"] as? Double {
            check(
                id: "turbo_overboost",
                conditionBad: boost > maxBoost,
                severity: "critical",
                title: "Turbo Overboost",
                detail: String(format: "Boost %.1f psi > %.1f psi", boost, maxBoost),
                pid: "boost_psi",
                value: boost,
                now: now
            )
            if let thr = throttle, let rpmf = rpm {
                check(
                    id: "turbo_underboost",
                    conditionBad: thr > 70.0 && rpmf > 2500.0 && boost < 2.0,
                    severity: "warn",
                    title: "Turbo Underboost",
                    detail: String(format: "Boost %.1f psi at %.0f%% throttle / %.0f rpm", boost, thr, rpmf),
                    pid: "boost_psi",
                    value: boost,
                    now: now
                )
            }
        }

        // Post-cat O2 sensor stuck high/low (ignore 0xFF unsupported >= 1.27 V, skip during DFCO)
        let isDfco = (metrics["dfco"] as? Bool) ?? false
        if let o2s2 = metrics["o2_b1s2"] as? Double, !isDfco,
           o2s2 < 1.27, let rpmf = rpm, rpmf > 0,
           (coolant == nil || coolant! >= 60.0) {
            check(
                id: "o2_b1s2_stuck",
                conditionBad: o2s2 < 0.15 || o2s2 > 0.85,
                severity: "warn",
                title: "Post-Cat O2 Sensor Stuck",
                detail: String(format: "O2 B1S2 at %.3f V", o2s2),
                pid: "o2_b1s2",
                value: o2s2,
                now: now
            )
        }

        let alerts = activeFaults.values.sorted {
            (($0["started_at"] as? Double) ?? 0) < (($1["started_at"] as? Double) ?? 0)
        }
        return (alerts, timeline)
    }

    private func check(
        id ruleId: String,
        conditionBad: Bool,
        severity: String,
        title: String,
        detail: String,
        pid: String,
        value: Double,
        now: Double
    ) {
        if conditionBad {
            okCounts[ruleId] = 0
            let cnt = (badCounts[ruleId] ?? 0) + 1
            badCounts[ruleId] = cnt
            if cnt >= debounceSamples {
                if var existing = activeFaults[ruleId] {
                    existing["count"] = cnt
                    existing["value"] = value
                    existing["detail"] = detail
                    activeFaults[ruleId] = existing
                } else {
                    let alert: [String: Any] = [
                        "id": ruleId,
                        "severity": severity,
                        "title": title,
                        "detail": detail,
                        "pid": pid,
                        "value": value,
                        "started_at": now,
                        "count": cnt,
                    ]
                    activeFaults[ruleId] = alert
                    var ev = alert
                    ev["event"] = "activated"
                    ev["timestamp"] = now
                    recordEvent(ev)
                }
            }
        } else {
            badCounts[ruleId] = 0
            if activeFaults[ruleId] != nil {
                let okCnt = (okCounts[ruleId] ?? 0) + 1
                okCounts[ruleId] = okCnt
                if okCnt >= debounceSamples {
                    if let resolved = activeFaults.removeValue(forKey: ruleId) {
                        okCounts[ruleId] = 0
                        var ev = resolved
                        ev["event"] = "resolved"
                        ev["timestamp"] = now
                        ev["resolved_at"] = now
                        recordEvent(ev)
                    }
                }
            }
        }
    }

    private func recordEvent(_ ev: [String: Any]) {
        timeline.append(ev)
        if timeline.count > 50 {
            timeline.removeFirst(timeline.count - 50)
        }
        guard let url = historyFileURL,
              let data = try? JSONSerialization.data(withJSONObject: ev),
              let line = String(data: data, encoding: .utf8),
              let lineData = (line + "\n").data(using: .utf8) else { return }
        diskQueue.async {
            if FileManager.default.fileExists(atPath: url.path) {
                if let handle = try? FileHandle(forWritingTo: url) {
                    defer { try? handle.close() }
                    _ = try? handle.seekToEnd()
                    try? handle.write(contentsOf: lineData)
                }
            } else {
                try? lineData.write(to: url, options: .atomic)
            }
        }
    }
}
