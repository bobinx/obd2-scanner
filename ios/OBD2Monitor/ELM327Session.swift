import Foundation

struct VehicleProfile {
    let id: String
    let name: String
    let displacement_l: Double
    let max_rpm: Int
    let redline_rpm: Int
    let max_speed: Int
    let has_turbo: Bool
    let specs: [String: Any]
    let fast_keys: [String]
    let preferred_keys: [String]
}

struct PIDCatalogItem {
    let pid: String
    let key: String
    let label: String
    let unit: String
}

@MainActor
final class FaultEvaluator {
    private let debounceSamples = 3
    private var badCounts: [String: Int] = [:]
    private var okCounts: [String: Int] = [:]
    private var activeFaults: [String: [String: Any]] = [:]
    private var timeline: [[String: Any]] = []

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
            let trimWarn = specDouble(specs, "fuel_trim_warn_pct", default: 10.0)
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
            let cMax = specDouble(specs, "coolant_max", default: 105.0)
            let cMin = specDouble(specs, "coolant_normal_min", default: 82.0)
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
            let iatWarn = specDouble(specs, "iat_warn_c", default: 70.0)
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
        let maxBoost = specDouble(specs, "max_boost_psi", default: 0.0)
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

    private func specDouble(_ specs: [String: Any], _ key: String, default defVal: Double) -> Double {
        if let d = specs[key] as? Double { return d }
        if let i = specs[key] as? Int { return Double(i) }
        return defVal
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
              var line = String(data: data, encoding: .utf8) else { return }
        line += "\n"
        guard let lineData = line.data(using: .utf8) else { return }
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

@MainActor
final class ELM327Session {
    static let profiles: [String: VehicleProfile] = [
        "alto800": VehicleProfile(
            id: "alto800",
            name: "Alto 800 (0.8L F8D)",
            displacement_l: 0.796,
            max_rpm: 7000,
            redline_rpm: 5800,
            max_speed: 140,
            has_turbo: false,
            specs: [
                "cylinders": 3, "aspiration": "NA", "injection": "MPFI", "fuel": "petrol",
                "idle_rpm_min": 750, "idle_rpm_max": 980, "idle_map_max_kpa": 42,
                "max_boost_psi": 0, "coolant_normal_min": 82, "coolant_max": 102,
                "iat_warn_c": 60, "fuel_trim_warn_pct": 10,
            ],
            fast_keys: ["engine_load", "map_kpa", "rpm", "speed", "throttle"],
            preferred_keys: [
                "rpm", "speed", "coolant_temp", "battery_v",
                "throttle", "engine_load", "intake_temp", "map_kpa",
                "timing_adv", "stft", "ltft", "o2_b1s1", "o2_b1s2",
                "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr",
            ]
        ),
        "i20_turbo_dct": VehicleProfile(
            id: "i20_turbo_dct",
            name: "i20 Turbo DCT (1.0L T-GDi)",
            displacement_l: 0.998,
            max_rpm: 7000,
            redline_rpm: 6200,
            max_speed: 220,
            has_turbo: true,
            specs: [
                "cylinders": 3, "aspiration": "Turbo", "injection": "GDI", "fuel": "petrol",
                "idle_rpm_min": 750, "idle_rpm_max": 980, "idle_map_max_kpa": 50,
                "max_boost_psi": 20.5, "rail_idle_min_kpa": 3500, "rail_max_kpa": 21000,
                "coolant_normal_min": 85, "coolant_max": 105, "iat_warn_c": 72, "fuel_trim_warn_pct": 10,
            ],
            fast_keys: ["accel_pedal", "engine_load", "map_kpa", "rpm", "speed", "throttle"],
            preferred_keys: [
                "rpm", "speed", "coolant_temp", "battery_v",
                "boost_psi", "map_kpa", "baro_kpa", "maf_gps",
                "throttle", "accel_pedal", "engine_load", "rail_pressure_kpa",
                "intake_temp", "oil_temp", "cat_temp_b1s1", "ambient_temp",
                "timing_adv", "stft", "ltft", "equiv_ratio", "o2_b1s1",
                "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr",
            ]
        ),
        "generic": VehicleProfile(
            id: "generic",
            name: "Generic OBD2 (Auto-Discover All PIDs)",
            displacement_l: 1.2,
            max_rpm: 8000,
            redline_rpm: 6500,
            max_speed: 220,
            has_turbo: true,
            specs: [
                "cylinders": 4, "aspiration": "Auto", "injection": "Auto", "fuel": "petrol",
                "idle_rpm_min": 650, "idle_rpm_max": 1000, "idle_map_max_kpa": 50,
                "max_boost_psi": 22.0, "coolant_normal_min": 82, "coolant_max": 105,
                "iat_warn_c": 70, "fuel_trim_warn_pct": 10,
            ],
            fast_keys: ["engine_load", "map_kpa", "rpm", "speed", "throttle"],
            preferred_keys: []
        ),
    ]

    static let pidCatalog: [PIDCatalogItem] = [
        PIDCatalogItem(pid: "0103", key: "fuel_status", label: "Fuel System Status", unit: ""),
        PIDCatalogItem(pid: "010C", key: "rpm", label: "Engine RPM", unit: "rpm"),
        PIDCatalogItem(pid: "010D", key: "speed", label: "Vehicle Speed", unit: "km/h"),
        PIDCatalogItem(pid: "0105", key: "coolant_temp", label: "Coolant Temp", unit: "°C"),
        PIDCatalogItem(pid: "0111", key: "throttle", label: "Throttle Position", unit: "%"),
        PIDCatalogItem(pid: "0149", key: "accel_pedal", label: "Accelerator Pedal", unit: "%"),
        PIDCatalogItem(pid: "0104", key: "engine_load", label: "Engine Load", unit: "%"),
        PIDCatalogItem(pid: "010F", key: "intake_temp", label: "Intake Air Temp", unit: "°C"),
        PIDCatalogItem(pid: "010B", key: "map_kpa", label: "Manifold Pressure", unit: "kPa"),
        PIDCatalogItem(pid: "0133", key: "baro_kpa", label: "Barometric Pressure", unit: "kPa"),
        PIDCatalogItem(pid: "0110", key: "maf_gps", label: "Mass Air Flow", unit: "g/s"),
        PIDCatalogItem(pid: "0123", key: "rail_pressure_kpa", label: "Fuel Rail Pressure", unit: "kPa"),
        PIDCatalogItem(pid: "010E", key: "timing_adv", label: "Timing Advance", unit: "°"),
        PIDCatalogItem(pid: "0106", key: "stft", label: "Short Fuel Trim", unit: "%"),
        PIDCatalogItem(pid: "0107", key: "ltft", label: "Long Fuel Trim", unit: "%"),
        PIDCatalogItem(pid: "0114", key: "o2_b1s1", label: "O2 Sensor B1S1", unit: "V"),
        PIDCatalogItem(pid: "0115", key: "o2_b1s2", label: "O2 Sensor B1S2 (Post-Cat)", unit: "V"),
        PIDCatalogItem(pid: "0144", key: "equiv_ratio", label: "Cmd Lambda (Equiv)", unit: "λ"),
        PIDCatalogItem(pid: "013C", key: "cat_temp_b1s1", label: "Catalyst Temp", unit: "°C"),
        PIDCatalogItem(pid: "0146", key: "ambient_temp", label: "Ambient Air Temp", unit: "°C"),
        PIDCatalogItem(pid: "015C", key: "oil_temp", label: "Engine Oil Temp", unit: "°C"),
        PIDCatalogItem(pid: "011F", key: "run_time_s", label: "Engine Run Time", unit: "s"),
        PIDCatalogItem(pid: "0121", key: "mil_dist_km", label: "Distance With MIL", unit: "km"),
        PIDCatalogItem(pid: "0142", key: "ctrl_mod_v", label: "Control Module Voltage", unit: "V"),
        PIDCatalogItem(pid: "0130", key: "warmups_since_clear", label: "Warm-ups Since Clear", unit: "cnt"),
        PIDCatalogItem(pid: "0131", key: "dist_since_clear_km", label: "Distance Since Clear", unit: "km"),
        PIDCatalogItem(pid: "CALC", key: "boost_psi", label: "Turbo Boost", unit: "psi"),
        PIDCatalogItem(pid: "ATRV", key: "battery_v", label: "Battery Voltage", unit: "V"),
        PIDCatalogItem(pid: "CALC", key: "fuel_lph", label: "Fuel Rate", unit: "L/h"),
        PIDCatalogItem(pid: "CALC", key: "inst_kml", label: "Instant Efficiency", unit: "km/L"),
        PIDCatalogItem(pid: "CALC", key: "trip_km", label: "Trip Distance", unit: "km"),
        PIDCatalogItem(pid: "CALC", key: "trip_fuel_l", label: "Fuel Used", unit: "L"),
        PIDCatalogItem(pid: "CALC", key: "trip_avg_kml", label: "Trip Avg Efficiency", unit: "km/L"),
        PIDCatalogItem(pid: "CALC", key: "trip_cost_inr", label: "Amount Spent", unit: "₹"),
    ]

    let ble = BLEOBDManager()
    private(set) var isConnected = false
    private(set) var mode = "disconnected"
    private(set) var address = ""
    private(set) var vehicle = "i20_turbo_dct"
    private(set) var elmVersion = ""
    private(set) var protoName = ""
    private(set) var vin = ""
    private(set) var supportedPids: Set<String> = []
    var lastError: String?
    var petrolPriceInr: Double = 115.0

    private var simStart = Date()
    private var lastBaroKpa = 101.3
    private var lastIntakeTemp = 35.0
    private var lastMapKpa: Double?
    private var lastEquivRatio = 1.0
    private var lastStft = 0.0
    private var lastLtft = 0.0
    private var lastFuelStatus: String?
    private var lastFuelTime: Date?
    private(set) var tripKm = 0.0
    private(set) var tripFuelL = 0.0
    private let faultEvaluator = FaultEvaluator()

    func resetTrip() {
        tripKm = 0.0
        tripFuelL = 0.0
        lastFuelTime = nil
    }

    func statusDict() -> [String: Any] {
        let prof = Self.profiles[vehicle] ?? Self.profiles["generic"]!
        return [
            "connected": isConnected,
            "mode": mode,
            "address": address,
            "vehicle": vehicle,
            "vehicle_profile": [
                "id": prof.id,
                "name": prof.name,
                "displacement_l": prof.displacement_l,
                "max_rpm": prof.max_rpm,
                "redline_rpm": prof.redline_rpm,
                "max_speed": prof.max_speed,
                "has_turbo": prof.has_turbo,
                "specs": prof.specs,
                "fast_keys": prof.fast_keys,
                "preferred_keys": prof.preferred_keys,
            ],
            "elm_version": elmVersion,
            "protocol": protoName,
            "vin": vin,
            "supported_pids": supportedPids.sorted(),
            "supported_pid_count": supportedPids.count,
            "petrol_price_inr": petrolPriceInr,
            "last_error": lastError ?? NSNull(),
        ]
    }

    func connect(mode: String, address: String, vehicle: String) async throws -> [String: Any] {
        disconnect()
        lastError = nil
        self.vehicle = Self.profiles[vehicle] != nil ? vehicle : "generic"
        lastBaroKpa = 101.3
        lastIntakeTemp = 35.0
        lastMapKpa = nil
        lastEquivRatio = 1.0
        lastStft = 0.0
        lastLtft = 0.0
        lastFuelStatus = nil
        vin = ""
        faultEvaluator.reset()
        resetTrip()

        if mode == "sim" {
            self.mode = "sim"
            self.address = "\(self.vehicle)-sim"
            self.simStart = Date()
            self.isConnected = true
        } else if mode == "ble" {
            try await ble.connect(address: address)
            self.mode = "ble"
            self.address = address
            self.isConnected = true
        } else {
            throw NSError(domain: "ELM327", code: 10, userInfo: [NSLocalizedDescriptionKey: "Unsupported mode on iOS: \(mode)"])
        }

        do {
            let atz = try await sendCommand("ATZ", timeout: 2.5)
            elmVersion = atz.components(separatedBy: .newlines).last(where: { !$0.isEmpty }) ?? "ELM327"
            for cmd in ["ATE0", "ATL0", "ATS0", "ATH0", "ATAT2", "ATSP0"] {
                _ = try await sendCommand(cmd, timeout: 1.5)
            }
            supportedPids = try await discoverSupportedPids()
            protoName = try await sendCommand("ATDP", timeout: 1.5)
            _ = try? await readVIN()
        } catch {
            lastError = error.localizedDescription
            disconnect()
            throw error
        }
        return statusDict()
    }

    func disconnect() {
        ble.disconnect()
        isConnected = false
        mode = "disconnected"
        address = ""
        elmVersion = ""
        protoName = ""
        vin = ""
        lastFuelStatus = nil
        supportedPids.removeAll()
        faultEvaluator.reset()
    }

    func sendCommand(_ cmd: String, timeout: TimeInterval = 2.0) async throws -> String {
        if mode == "sim" {
            try? await Task.sleep(nanoseconds: 12_000_000)
            return simResponse(for: cmd)
        }
        return try await ble.sendCommand(cmd, timeout: timeout)
    }

    private func discoverSupportedPids() async throws -> Set<String> {
        var found: Set<String> = []
        for base in ["0100", "0120", "0140", "0160"] {
            let resp = try await sendCommand(base, timeout: base == "0100" ? 6.0 : 2.0)
            let prefix = "41" + base.dropFirst(2)
            let ecuResponses = parseMultiEcuHexBytes(resp, prefix: prefix)
            var matchedAny = false
            var anyMore = false
            for data in ecuResponses {
                guard data.count >= 4 else { continue }
                matchedAny = true
                let mask = (UInt32(data[0]) << 24) | (UInt32(data[1]) << 16) | (UInt32(data[2]) << 8) | UInt32(data[3])
                let startPid = Int(base.dropFirst(2), radix: 16) ?? 0
                for i in 0..<32 {
                    if (mask & (1 << (31 - i))) != 0 {
                        found.insert(String(format: "01%02X", startPid + i + 1))
                    }
                }
                if (mask & 1) != 0 { anyMore = true }
            }
            if !matchedAny || !anyMore { break }
        }
        return found
    }

    func pollLive(fastOnly: Bool) async throws -> [String: Any] {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        let tStart = Date()
        let prof = Self.profiles[vehicle] ?? Self.profiles["generic"]!
        let fastSet = Set(prof.fast_keys)
        var metrics: [String: Any] = ["timestamp": Date().timeIntervalSince1970]

        for item in Self.pidCatalog {
            if item.pid == "CALC" || item.pid == "ATRV" { continue }
            if fastOnly && !fastSet.contains(item.key) { continue }
            if !supportedPids.isEmpty && !supportedPids.contains(item.pid) { continue }
            let raw = try await sendCommand(item.pid, timeout: 0.9)
            let up = raw.uppercased()
            if up.contains("NO DATA") || up.contains("ERROR") { continue }
            let expected = "41" + item.pid.dropFirst(2)
            if let data = parseHexBytes(raw, prefix: expected) {
                if let val = decodePIDValue(item.key, bytes: data) {
                    metrics[item.key] = val
                }
                if (item.key == "o2_b1s1" || item.key == "o2_b1s2") && data.count >= 2 && data[1] != 0xFF {
                    metrics["\(item.key)_stft"] = round((Double(data[1] - 128) * 100.0 / 128.0) * 10) / 10
                }
            }
        }

        if let b = metrics["baro_kpa"] as? Double { lastBaroKpa = b }
        if let it = metrics["intake_temp"] as? Double { lastIntakeTemp = it }
        if let mk = metrics["map_kpa"] as? Double { lastMapKpa = mk }
        if let eq = metrics["equiv_ratio"] as? Double { lastEquivRatio = max(0.6, eq) }
        if let s = metrics["stft"] as? Double { lastStft = s }
        if let l = metrics["ltft"] as? Double { lastLtft = l }
        if let fs = metrics["fuel_status"] as? String { lastFuelStatus = fs }
        let totalTrimPct = lastStft + lastLtft
        if let mk = metrics["map_kpa"] as? Double, prof.has_turbo {
            metrics["boost_psi"] = round(((mk - lastBaroKpa) * 0.145038) * 100) / 100
        }

        let specs = prof.specs
        let fuelType = (specs["fuel"] as? String ?? "petrol").lowercased()
        let (stoichAfr, fuelDensityGL): (Double, Double) = {
            switch fuelType {
            case "e20": return (13.5, 755.0)
            case "diesel": return (14.5, 835.0)
            default: return (14.7, 745.0)
            }
        }()

        let rpmVal = metrics["rpm"] as? Double
        let speedVal = metrics["speed"] as? Double ?? 0.0
        let throttleOpt = metrics["throttle"] as? Double
        let fuelStatusOpt = (metrics["fuel_status"] as? String) ?? lastFuelStatus
        let isDfco = (
            (fuelStatusOpt == "OL-Drive" && (throttleOpt == nil || throttleOpt! < 15.0))
                || (throttleOpt != nil && throttleOpt! < 3.0 && rpmVal != nil && rpmVal! > 1200.0 && speedVal > 15.0)
        )

        var mafGps = metrics["maf_gps"] as? Double
        if mafGps == nil, let r = rpmVal, let mk = lastMapKpa {
            let baseVe: Double = {
                if let d = specs["ve"] as? Double { return d }
                if let i = specs["ve"] as? Int { return Double(i) }
                return 0.85
            }()
            let veLow = max(0.55, baseVe * (0.60 / 0.85))
            let ve: Double
            if mk < 40.0 {
                ve = veLow
            } else if mk >= 85.0 {
                ve = baseVe
            } else {
                ve = veLow + ((mk - 40.0) / 45.0) * (baseVe - veLow)
            }
            let tk = lastIntakeTemp + 273.15
            mafGps = (r / 120.0) * prof.displacement_l * ve * (mk / (0.28705 * tk))
        }

        var fuelLph = 0.0
        if !isDfco, let m = mafGps, (rpmVal == nil || rpmVal! > 100) {
            let afr = stoichAfr * lastEquivRatio
            let trimFactor = max(0.7, min(1.3, 1.0 + totalTrimPct / 100.0))
            let fuelGps = (m / afr) * trimFactor
            fuelLph = (fuelGps / fuelDensityGL) * 3600.0
        }

        let now = Date()
        if let prev = lastFuelTime {
            let dt = min(2.0, max(0.0, now.timeIntervalSince(prev)))
            tripKm += (speedVal / 3600.0) * dt
            tripFuelL += (fuelLph / 3600.0) * dt
        }
        lastFuelTime = now

        metrics["dfco"] = isDfco
        metrics["fuel_lph"] = round(fuelLph * 100) / 100
        metrics["inst_kml"] = (speedVal > 2.0 && fuelLph > 0.05) ? round((speedVal / fuelLph) * 100) / 100 : 0.0
        metrics["trip_km"] = round(tripKm * 1000) / 1000
        metrics["trip_fuel_l"] = round(tripFuelL * 10000) / 10000
        metrics["trip_avg_kml"] = tripFuelL > 0.0005 ? round((tripKm / tripFuelL) * 100) / 100 : 0.0
        metrics["trip_cost_inr"] = round((tripFuelL * petrolPriceInr) * 100) / 100

        if !fastOnly {
            let rv = try await sendCommand("ATRV", timeout: 0.8)
            if let range = rv.range(of: #"\d+\.\d+|\d+"#, options: .regularExpression), let v = Double(rv[range]) {
                metrics["battery_v"] = v
            }
        }

        let eval = faultEvaluator.evaluate(metrics: metrics, profile: prof)
        metrics["alerts"] = eval.alerts
        metrics["fault_timeline"] = eval.timeline
        metrics["poll_ms"] = round(Date().timeIntervalSince(tStart) * 10000) / 10
        return metrics
    }

    func readMilStatus() async throws -> (milOn: Bool, dtcCount: Int)? {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        let r0101 = try await sendCommand("0101", timeout: 2.0)
        guard let b = parseHexBytes(r0101, prefix: "4101"), b.count >= 4 else { return nil }
        return ((b[0] & 0x80) != 0, b[0] & 0x7F)
    }

    func readDTCs() async throws -> [String: Any] {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        var milOn = false
        var dtcCount = 0
        var monitors: [[String: Any]] = []

        let r0101 = try await sendCommand("0101", timeout: 2.0)
        if let b = parseHexBytes(r0101, prefix: "4101"), b.count >= 4 {
            milOn = (b[0] & 0x80) != 0
            dtcCount = b[0] & 0x7F
            let contNames = ["Misfire", "Fuel System", "Components"]
            for (i, name) in contNames.enumerated() where (b[1] & (1 << i)) != 0 {
                monitors.append(["name": name, "ready": (b[1] & (1 << (i + 4))) == 0])
            }
            let isDiesel = (b[1] & 0x08) != 0
            let nonCont: [(Int, String)] = isDiesel
                ? [(0, "NMHC Cat"), (1, "NOx/SCR"), (3, "Boost Pres"), (5, "Exhaust Gas"), (6, "PM Filter"), (7, "EGR/VVT")]
                : [(0, "Catalyst"), (1, "Heated Catalyst"), (2, "Evap System"), (3, "Secondary Air"), (5, "O2 Sensor"), (6, "O2 Heater"), (7, "EGR/VVT")]
            for (bit, name) in nonCont where (b[2] & (1 << bit)) != 0 {
                monitors.append(["name": name, "ready": (b[3] & (1 << bit)) == 0])
            }
        }

        let isCan: Bool? = protoName.isEmpty ? nil : protoName.uppercased().contains("CAN")
        let r03 = try await sendCommand("03", timeout: 3.0)
        let dtcs = extractDTCs(from: r03, prefix: "43", isCan: isCan)
        let r07 = (try? await sendCommand("07", timeout: 2.5)) ?? ""
        let pending = extractDTCs(from: r07, prefix: "47", isCan: isCan)
        let r0A = (try? await sendCommand("0A", timeout: 2.0)) ?? ""
        let permanent = extractDTCs(from: r0A, prefix: "4A", isCan: isCan)

        var distSinceClear: Int?
        var warmupsSinceClear: Int?
        if supportedPids.isEmpty || supportedPids.contains("0131") {
            let r31 = try await sendCommand("0131", timeout: 1.5)
            if let b31 = parseHexBytes(r31, prefix: "4131"), b31.count >= 2 {
                distSinceClear = (b31[0] * 256) + b31[1]
            }
        }
        if supportedPids.isEmpty || supportedPids.contains("0130") {
            let r30 = try await sendCommand("0130", timeout: 1.5)
            if let b30 = parseHexBytes(r30, prefix: "4130"), !b30.isEmpty {
                warmupsSinceClear = b30[0]
            }
        }

        let result: [String: Any] = [
            "mil_on": milOn,
            "dtc_count": dtcCount,
            "dtcs": dtcs,
            "pending_dtcs": pending,
            "permanent_dtcs": permanent,
            "dist_since_clear_km": distSinceClear ?? NSNull(),
            "warmups_since_clear": warmupsSinceClear ?? NSNull(),
            "freeze_frame": await readFreezeFrame(),
            "monitors": monitors,
            "raw": r03,
        ]
        return result
    }

    private func readFreezeFrame() async -> [String: Any] {
        guard let r0202 = try? await sendCommand("020200", timeout: 1.5),
              let b0202 = parseHexBytes(r0202, prefix: "420200"),
              b0202.count >= 2 else { return [:] }
        let prefixes = ["P", "C", "B", "U"]
        let b1 = b0202[0], b2 = b0202[1]
        if b1 == 0 && b2 == 0 { return [:] }
        let code = "\(prefixes[(b1 >> 6) & 3])\((b1 >> 4) & 3)" + String(format: "%X%02X", b1 & 0x0F, b2)
        var ff: [String: Any] = ["dtc": code]

        var supportedFF: Set<String> = []
        if let r0200 = try? await sendCommand("020000", timeout: 1.5),
           let b0200 = parseHexBytes(r0200, prefix: "420000"),
           b0200.count >= 4 {
            let mask = (UInt32(b0200[0]) << 24) | (UInt32(b0200[1]) << 16) | (UInt32(b0200[2]) << 8) | UInt32(b0200[3])
            for i in 0..<32 where (mask & (1 << (31 - i))) != 0 {
                supportedFF.insert(String(format: "02%02X00", i + 1))
            }
        }

        let specs: [(String, String, String)] = [
            ("020300", "420300", "fuel_status"),
            ("020C00", "420C00", "rpm"),
            ("020D00", "420D00", "speed"),
            ("020500", "420500", "coolant_temp"),
            ("020400", "420400", "engine_load"),
            ("020B00", "420B00", "map_kpa"),
            ("020F00", "420F00", "intake_temp"),
            ("021000", "421000", "maf_gps"),
            ("021100", "421100", "throttle"),
            ("022300", "422300", "rail_pressure_kpa"),
            ("024200", "424200", "ctrl_mod_v"),
            ("020600", "420600", "stft"),
            ("020700", "420700", "ltft"),
        ]
        for (cmd, prefix, key) in specs {
            // Only skip if 020000 succeeded and PID is in 0x01..0x20 range and not in supportedFF
            if !supportedFF.isEmpty,
               let pidNum = Int(cmd.dropFirst(2).prefix(2), radix: 16),
               pidNum <= 0x20,
               !supportedFF.contains(cmd) {
                continue
            }
            if let raw = try? await sendCommand(cmd, timeout: 1.2),
               let data = parseHexBytes(raw, prefix: prefix),
               let val = decodePIDValue(key, bytes: data) {
                ff[key] = val
            }
        }
        return ff
    }

    func readMode06() async throws -> [String: Any] {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        var supportedMids: [Int] = []
        for base in [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0, 0xE0] {
            let cmd = String(format: "06%02X", base)
            let prefix = String(format: "46%02X", base)
            guard let resp = try? await sendCommand(cmd, timeout: 1.8) else { break }
            let responses = parseMultiEcuHexBytes(resp, prefix: prefix)
            var matched = false
            var anyMore = false
            for data in responses {
                guard data.count >= 4 else { continue }
                matched = true
                let mask = (UInt32(data[0]) << 24) | (UInt32(data[1]) << 16) | (UInt32(data[2]) << 8) | UInt32(data[3])
                for i in 0..<32 where (mask & (1 << (31 - i))) != 0 {
                    let mid = base + i + 1
                    if mid % 0x20 != 0 && !supportedMids.contains(mid) {
                        supportedMids.append(mid)
                    }
                }
                if (mask & 1) != 0 { anyMore = true }
            }
            if !matched || !anyMore { break }
        }

        let queryMids = supportedMids.isEmpty ? [0x01, 0x02, 0x21, 0xA1] : Array(supportedMids.prefix(16))
        var tests: [[String: Any]] = []
        for mid in queryMids {
            let cmd = String(format: "06%02X", mid)
            let prefix = String(format: "46%02X", mid)
            guard let resp = try? await sendCommand(cmd, timeout: 1.8) else { continue }
            for payload in parseMultiEcuHexBytes(resp, prefix: prefix) {
                var i = 0
                while i + 7 < payload.count {
                    let tid = payload[i]
                    let uasid = payload[i + 1]
                    var val = (payload[i + 2] << 8) | payload[i + 3]
                    var minV = (payload[i + 4] << 8) | payload[i + 5]
                    var maxV = (payload[i + 6] << 8) | payload[i + 7]
                    if uasid >= 0x80 {
                        if val >= 0x8000 { val -= 0x10000 }
                        if minV >= 0x8000 { minV -= 0x10000 }
                        if maxV >= 0x8000 { maxV -= 0x10000 }
                    }
                    let passed = minV <= maxV ? (val >= minV && val <= maxV) : true
                    tests.append([
                        "mid": String(format: "0x%02X", mid),
                        "tid": String(format: "0x%02X", tid),
                        "uasid": String(format: "0x%02X", uasid),
                        "value": val,
                        "min": minV,
                        "max": maxV,
                        "passed": passed,
                    ])
                    i += 8
                }
            }
        }

        return [
            "supported_mids": supportedMids.map { String(format: "0x%02X", $0) },
            "tests": tests,
        ]
    }

    func readVIN() async throws -> [String: Any] {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        let raw = try await sendCommand("0902", timeout: 2.5)
        var parsedVin = ""
        if let bytes = parseHexBytes(raw, prefix: "4902") {
            let dataBytes = (bytes.count >= 18 && bytes[0] < 0x20) ? Array(bytes.dropFirst()) : bytes
            let chars = dataBytes.compactMap { b -> Character? in
                guard b >= 0x20 && b <= 0x7E, let scalar = UnicodeScalar(b) else { return nil }
                return Character(scalar)
            }
            parsedVin = String(chars).trimmingCharacters(in: .whitespacesAndNewlines)
        }
        if !parsedVin.isEmpty {
            vin = parsedVin
        }
        return [
            "vin": vin.isEmpty ? NSNull() : vin,
            "raw": raw,
        ]
    }

    private func extractDTCs(from raw: String, prefix: String, isCan: Bool? = nil) -> [String] {
        return Self.extractDTCs(from: raw, prefix: prefix, isCan: isCan)
    }

    static func extractDTCs(from raw: String, prefix: String, isCan: Bool? = nil) -> [String] {
        var out: [String] = []
        let prefixes = ["P", "C", "B", "U"]
        for bytes in parseMultiEcuHexBytesStatic(raw, prefix: prefix) {
            guard !bytes.isEmpty else { continue }
            let useCountByte: Bool
            if let explicit = isCan {
                useCountByte = explicit
            } else if bytes.count % 2 == 1 {
                useCountByte = true
            } else if bytes.count == 6 {
                useCountByte = false
            } else {
                let countCand = bytes[0]
                let endCand = 1 + countCand * 2
                useCountByte = countCand > 0
                    && endCand <= bytes.count
                    && bytes[endCand...].allSatisfy { $0 == 0 }
            }

            let start: Int
            let limit: Int
            if useCountByte {
                let count = bytes[0]
                if count == 0 { continue }
                start = 1
                limit = start + min(count, (bytes.count - start) / 2) * 2
            } else {
                start = 0
                limit = bytes.count - (bytes.count % 2)
            }
            var i = start
            while i + 1 < limit {
                let b1 = bytes[i], b2 = bytes[i + 1]
                i += 2
                if b1 == 0 && b2 == 0 { continue }
                let code = "\(prefixes[(b1 >> 6) & 3])\((b1 >> 4) & 3)" + String(format: "%X%02X", b1 & 0x0F, b2)
                if !out.contains(code) { out.append(code) }
            }
        }
        return out
    }

    private func parseMultiEcuHexBytes(_ raw: String, prefix: String) -> [[Int]] {
        return Self.parseMultiEcuHexBytesStatic(raw, prefix: prefix)
    }

    private static func findAlignedHexPrefix(_ hex: String, prefix: String) -> String.Index? {
        var searchStart = hex.startIndex
        while let range = hex.range(of: prefix, range: searchStart..<hex.endIndex) {
            let offset = hex.distance(from: hex.startIndex, to: range.lowerBound)
            if offset % 2 == 0 { return range.lowerBound }
            searchStart = hex.index(after: range.lowerBound)
        }
        return nil
    }

    private static func parseMultiEcuHexBytesStatic(_ raw: String, prefix: String) -> [[Int]] {
        let errorTokens = ["NO DATA", "ERROR", "UNABLE", "STOPPED", "SEARCHING", "BUSY", "?"]
        let prefixUp = prefix.uppercased()
        var buffers: [String] = []
        var current: String?

        let lines = raw.components(separatedBy: CharacterSet.newlines)
        for line in lines {
            var up = line.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            if up.isEmpty || errorTokens.contains(where: { up.contains($0) }) { continue }

            // Strip optional 11-bit (e.g. 7E8) or 29-bit (e.g. 18DAF110) CAN arbitration IDs
            // when headers (ATH1) are enabled so response bytes stay byte-aligned.
            if let hdrRange = up.range(of: #"^(?:18DA[0-9A-F]{4}|7[0-9A-F]{2})\s+"#, options: .regularExpression) {
                up.removeSubrange(hdrRange)
            }

            if let colonRange = up.range(of: #"^([0-9A-F]+):\s*"#, options: .regularExpression) {
                let idxToken = up[up.startIndex..<colonRange.upperBound]
                    .filter { "0123456789ABCDEF".contains($0) }
                let frameIdx = Int(idxToken, radix: 16) ?? -1
                let hexPart = up[colonRange.upperBound...].filter { "0123456789ABCDEF".contains($0) }
                if frameIdx == 0 || hexPart.hasPrefix(prefixUp) {
                    if let cur = current { buffers.append(cur) }
                    current = String(hexPart)
                } else if current != nil {
                    current! += hexPart
                }
                continue
            }

            let hexPart = up.filter { "0123456789ABCDEF".contains($0) }
            if hexPart.count <= 3 { continue }
            if let idx = findAlignedHexPrefix(hexPart, prefix: prefixUp) {
                if let cur = current { buffers.append(cur) }
                current = String(hexPart[idx...])
            }
        }
        if let cur = current { buffers.append(cur) }

        return buffers.compactMap { buf -> [Int]? in
            guard let idx = findAlignedHexPrefix(buf, prefix: prefixUp) else { return nil }
            let payloadStart = buf.index(idx, offsetBy: prefixUp.count)
            let payload = String(buf[payloadStart...])
            guard payload.count >= 2 else { return nil }
            var bytes: [Int] = []
            var pIdx = payload.startIndex
            while payload.distance(from: pIdx, to: payload.endIndex) >= 2 {
                let next = payload.index(pIdx, offsetBy: 2)
                if let v = Int(payload[pIdx..<next], radix: 16) { bytes.append(v) }
                pIdx = next
            }
            return bytes.isEmpty ? nil : bytes
        }
    }

    private func parseHexBytes(_ raw: String, prefix: String) -> [Int]? {
        return parseMultiEcuHexBytes(raw, prefix: prefix).first
    }

    private func decodePIDValue(_ key: String, bytes b: [Int]) -> Any? {
        guard !b.isEmpty else { return nil }
        if key == "fuel_status" {
            let flags: [(Int, String)] = [
                (0x01, "OL-Cold"),
                (0x02, "CL"),
                (0x04, "OL-Drive"),
                (0x08, "OL-Fault"),
                (0x10, "CL-Fault"),
            ]
            for (bit, label) in flags where (b[0] & bit) != 0 {
                return label
            }
            return nil
        }
        return decodePID(key, bytes: b)
    }

    private func decodePID(_ key: String, bytes b: [Int]) -> Double? {
        guard !b.isEmpty else { return nil }
        switch key {
        case "rpm": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 4.0) * 10) / 10 : nil
        case "speed", "map_kpa", "baro_kpa", "warmups_since_clear": return Double(b[0])
        case "run_time_s", "mil_dist_km", "dist_since_clear_km": return b.count >= 2 ? Double(b[0] * 256 + b[1]) : nil
        case "coolant_temp", "intake_temp", "ambient_temp", "oil_temp": return Double(b[0] - 40)
        case "throttle", "accel_pedal", "engine_load": return round((Double(b[0]) * 100.0 / 255.0) * 10) / 10
        case "timing_adv": return round(((Double(b[0]) / 2.0) - 64.0) * 10) / 10
        case "stft", "ltft": return round((Double(b[0] - 128) * 100.0 / 128.0) * 10) / 10
        case "o2_b1s1", "o2_b1s2": return round((Double(b[0]) / 200.0) * 1000) / 1000
        case "maf_gps": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 100.0) * 100) / 100 : nil
        case "rail_pressure_kpa": return b.count >= 2 ? Double(b[0] * 256 + b[1]) * 10.0 : nil
        case "cat_temp_b1s1": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 10.0 - 40.0) * 10) / 10 : nil
        case "equiv_ratio": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) * 2.0 / 65536.0) * 1000) / 1000 : nil
        case "ctrl_mod_v": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 1000.0) * 1000) / 1000 : nil
        default: return nil
        }
    }

    private func simResponse(for cmd: String) -> String {
        let c = cmd.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let t = Date().timeIntervalSince(simStart)
        let isTurbo = vehicle != "alto800"
        if c == "ATZ" { return "ELM327 v2.2" }
        if c.hasPrefix("AT") && c != "ATRV" && c != "ATDP" { return "OK" }
        if c == "ATDP" { return "ISO 15765-4 (CAN 11/500)" }
        if c == "ATRV" { return String(format: "%.1fV", 14.2 + 0.1 * sin(t * 0.7)) }
        if c == "0100" { return isTurbo ? "4100BE3F9803" : "4100BE3E9801" }
        if c == "0120" { return isTurbo ? "4120A001A011" : "412080018001" }
        if c == "0140" { return isTurbo ? "414054800011" : "414040000000" }
        if c == "0160" { return "416000000000" }
        if c == "0101" { return "410100076500" }
        if c == "0103" { return "41030200" }
        if c == "0142" { return "41423710" }
        if c == "03" { return "4300" }
        if c == "07" { return "4700" }
        if c == "0A" { return "4A00" }
        if c == "0600" { return "4600C0000000" }
        if c == "0601" { return "4601010A010000C801F4" }
        if c == "0602" { return "4602010B019000640258" }
        if c == "0902" {
            let vin = isTurbo ? "MALBM51BLMM123456" : "MA3EUA61S00123456"
            let hex = vin.utf8.map { String(format: "%02X", $0) }
            let f0 = (["49", "02", "01"] + hex.prefix(3)).joined(separator: " ")
            let f1 = hex.dropFirst(3).prefix(7).joined(separator: " ")
            let f2 = hex.dropFirst(10).prefix(7).joined(separator: " ")
            return "014\r\n0: \(f0)\r\n1: \(f1)\r\n2: \(f2)"
        }

        let pedal = max(10.0, min(85.0, 28.0 + 24.0 * sin(t * 0.4) + 10.0 * sin(t * 0.9)))
        let rpm = 900.0 + (pedal - 10.0) * (isTurbo ? 60.0 : 52.0)
        let speed = max(0.0, min(isTurbo ? 140.0 : 85.0, (rpm - 900.0) * (isTurbo ? 0.028 : 0.021)))
        let mapKpa = isTurbo ? (32.0 + pedal * 1.9) : (28.0 + pedal * 0.75)

        switch c {
        case "011F":
            let v = Int(t)
            return isTurbo ? String(format: "411F%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "010C":
            let v = Int(rpm * 4)
            return String(format: "410C%02X%02X", (v >> 8) & 0xFF, v & 0xFF)
        case "010D": return String(format: "410D%02X", Int(speed) & 0xFF)
        case "0105": return String(format: "4105%02X", Int(min(92.0, 80.0 + t * 0.2) + 40) & 0xFF)
        case "0111": return String(format: "4111%02X", Int(pedal * 255 / 100) & 0xFF)
        case "0149": return isTurbo ? String(format: "4149%02X", Int(pedal * 255 / 100) & 0xFF) : "NO DATA"
        case "0104": return String(format: "4104%02X", Int(min(95.0, 18.0 + pedal * 0.9) * 255 / 100) & 0xFF)
        case "010F": return String(format: "410F%02X", Int(38 + 40) & 0xFF)
        case "010B": return String(format: "410B%02X", min(255, Int(mapKpa)) & 0xFF)
        case "0133": return isTurbo ? "41335C" : "NO DATA"
        case "0110":
            let maf = isTurbo ? (rpm * mapKpa / 14500.0) : 0.0
            let v = Int(maf * 100.0)
            return isTurbo ? String(format: "4110%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "0121": return "41210000"
        case "0130": return "41300C"
        case "0131": return "413101F4"
        case "0123":
            let v = Int((3800.0 + pedal * 180.0) / 10.0)
            return isTurbo ? String(format: "4123%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "010E": return String(format: "410E%02X", Int((8.0 + rpm / 380.0 + 64.0) * 2) & 0xFF)
        case "0106": return String(format: "4106%02X", Int((1.4 * sin(t * 0.8) * 128.0 / 100.0) + 128.0) & 0xFF)
        case "0107": return "410783"
        case "0114": return String(format: "4114%02XFF", Int((0.45 + 0.35 * sin(t * 2.5)) * 200) & 0xFF)
        case "0115": return String(format: "4115%02XFF", Int((0.65 + 0.05 * sin(t * 0.5)) * 200) & 0xFF)
        case "0144":
            let eq = pedal > 65 ? 0.94 : 1.0
            let v = Int(eq * 65536.0 / 2.0)
            return isTurbo ? String(format: "4144%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "013C":
            let v = Int((460.0 + pedal * 2.0 + 40.0) * 10.0)
            return isTurbo ? String(format: "413C%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "0146": return isTurbo ? "41464C" : "NO DATA"
        case "015C":
            let oil = min(102.0, 94.0 + t * 0.1)
            return isTurbo ? String(format: "415C%02X", Int(oil + 40.0) & 0xFF) : "NO DATA"
        default: return "NO DATA"
        }
    }
}
