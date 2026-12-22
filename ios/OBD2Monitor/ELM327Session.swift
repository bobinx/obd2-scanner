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
        PIDCatalogItem(pid: "0151", key: "fuel_type", label: "Fuel Type", unit: ""),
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
    private static let wmiMakeMap: [String: String] = [
        "MA1": "Mahindra (India)",
        "MA3": "Maruti Suzuki (India)",
        "MAJ": "Ford (India)",
        "MAK": "Honda (India)",
        "MAL": "Hyundai (India)",
        "MAT": "Tata (India)",
        "MBH": "Maruti Suzuki (India)",
        "MBJ": "Toyota (India)",
        "MCA": "Fiat / Jeep (India)",
        "MDH": "Nissan (India)",
        "MEE": "Renault (India)",
        "MEX": "Skoda / Volkswagen (India)",
        "MZ7": "MG (India)",
        "MZB": "Kia (India)",
    ]

    // Add exact verified WMI+VDS (chars 1-8) -> profile ID mappings here (no guesswork).
    private static let vinPrefixMap: [String: String] = [:]

    private static let vinYearMap: [Character: Int] = [
        "A": 2010, "B": 2011, "C": 2012, "D": 2013, "E": 2014,
        "F": 2015, "G": 2016, "H": 2017, "J": 2018, "K": 2019,
        "L": 2020, "M": 2021, "N": 2022, "P": 2023, "R": 2024,
        "S": 2025, "T": 2026, "V": 2027, "W": 2028, "X": 2029, "Y": 2030,
    ]

    private static let fuelTypeMap: [Int: String] = [
        1: "Petrol", 2: "Methanol", 3: "Ethanol", 4: "Diesel", 5: "LPG", 6: "CNG",
        7: "Propane", 8: "Electric", 9: "Bifuel Petrol", 10: "Bifuel Methanol",
        11: "Bifuel Ethanol", 12: "Bifuel LPG", 13: "Bifuel CNG", 14: "Bifuel Propane",
        15: "Bifuel Electric", 16: "Bifuel Gas/Elec", 17: "Hybrid Petrol",
        18: "Hybrid Ethanol", 19: "Hybrid Diesel", 20: "Hybrid Electric",
        21: "Hybrid Comb", 22: "Hybrid Regen", 23: "Bifuel Diesel",
    ]

    static func maskVin(_ rawVin: String) -> String {
        let allowed = Set("ABCDEFGHJKLMNPRSTUVWXYZ0123456789")
        let clean = String(rawVin.uppercased().filter { allowed.contains($0) })
        guard clean.count >= 8 else { return "" }
        let chars = Array(clean)
        let prefix = String(chars[0..<8])
        if chars.count >= 10 {
            return "\(prefix)*\(chars[9])*******"
        }
        return "\(prefix)*********"
    }

    static func lookupVinInfo(_ rawVin: String) -> [String: Any] {
        let allowed = Set("ABCDEFGHJKLMNPRSTUVWXYZ0123456789")
        let clean = String(rawVin.uppercased().filter { allowed.contains($0) })
        let masked = maskVin(clean)
        guard !masked.isEmpty else {
            return ["masked_vin": "", "wmi": NSNull(), "make": NSNull(), "model_year_est": NSNull(), "matched_profile": NSNull()]
        }
        let chars = Array(clean)
        let wmi = String(chars[0..<3])
        let vdsPrefix = String(chars[0..<8])
        let yearEst: Any = chars.count >= 10 ? (vinYearMap[chars[9]] ?? NSNull()) : NSNull()
        var matched: String? = vinPrefixMap[vdsPrefix]
        if let m = matched, profiles[m] == nil { matched = nil }
        return [
            "masked_vin": masked,
            "wmi": wmi,
            "make": wmiMakeMap[wmi] ?? NSNull(),
            "model_year_est": yearEst,
            "matched_profile": matched ?? NSNull(),
        ]
    }

    private(set) var vin = ""
    private(set) var vinInfo: [String: Any] = [:]
    private var capIgnition: String?
    private var capFuelType: String?
    private var capDirectInjection: Bool?
    private var capTurboDetected: Bool?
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
    private var isMultiEcu = false
    private var cachedDistSinceClear: Int?
    private var cachedDistEcu: String?
    private var cachedDistByEcu: [String: Int] = [:]
    private var cachedWarmups: Int?
    private var cachedWarmupsEcu: String?
    private var cachedWarmupsByEcu: [String: Int] = [:]
    private let faultEvaluator = FaultEvaluator()

    func resetTrip() {
        tripKm = 0.0
        tripFuelL = 0.0
        lastFuelTime = nil
    }

    private func capabilitiesDict() -> [String: Any] {
        return [
            "ignition": capIgnition ?? NSNull(),
            "fuel_type": capFuelType ?? NSNull(),
            "direct_injection": capDirectInjection ?? NSNull(),
            "turbo_detected": capTurboDetected ?? NSNull(),
            "has_maf": supportedPids.contains("0110"),
            "has_baro": supportedPids.contains("0133"),
            "has_rail_pressure": supportedPids.contains("0123"),
            "has_o2_b1s2": supportedPids.contains("0115"),
            "has_vin": !vin.isEmpty,
        ]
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
            "vin_info": vinInfo.isEmpty ? NSNull() : vinInfo,
            "capabilities": capabilitiesDict(),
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
        vinInfo = [:]
        capIgnition = nil
        capFuelType = nil
        capDirectInjection = nil
        capTurboDetected = nil
        lastFuelStatus = nil
        isMultiEcu = false
        cachedDistSinceClear = nil
        cachedDistEcu = nil
        cachedDistByEcu = [:]
        cachedWarmups = nil
        cachedWarmupsEcu = nil
        cachedWarmupsByEcu = [:]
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

    private func setHeadersMode(_ enabled: Bool) async -> Bool {
        guard isConnected, mode != "sim" else { return false }
        let r1 = (try? await sendCommand(enabled ? "ATH1" : "ATH0", timeout: 1.0)) ?? "ERROR"
        let r2 = (try? await sendCommand(enabled ? "ATS1" : "ATS0", timeout: 1.0)) ?? "ERROR"
        let ok1 = !r1.uppercased().contains("ERROR") && !r1.contains("?")
        let ok2 = !r2.uppercased().contains("ERROR") && !r2.contains("?")
        return ok1 && ok2
    }

    private func discoverSupportedPids() async throws -> Set<String> {
        var found: Set<String> = []
        var ecuCount = 1
        for base in ["0100", "0120", "0140", "0160"] {
            let resp = try await sendCommand(base, timeout: base == "0100" ? 6.0 : 2.0)
            let prefix = "41" + base.dropFirst(2)
            let ecuResponses = parseMultiEcuHexBytes(resp, prefix: prefix)
            ecuCount = max(ecuCount, ecuResponses.count)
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
        isMultiEcu = ecuCount > 1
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
            // Skip unattributed ATH0 0130/0131 polling when multiple ECUs respond.
            if isMultiEcu && (item.pid == "0130" || item.pid == "0131") { continue }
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

        if isMultiEcu {
            if let d = cachedDistSinceClear {
                metrics["dist_since_clear_km"] = d
                if let e = cachedDistEcu { metrics["dist_since_clear_ecu"] = e }
                if cachedDistByEcu.count > 1 { metrics["dist_since_clear_by_ecu"] = cachedDistByEcu }
            }
            if let w = cachedWarmups {
                metrics["warmups_since_clear"] = w
                if let e = cachedWarmupsEcu { metrics["warmups_since_clear_ecu"] = e }
                if cachedWarmupsByEcu.count > 1 { metrics["warmups_since_clear_by_ecu"] = cachedWarmupsByEcu }
            }
        }

        if let b = metrics["baro_kpa"] as? Double { lastBaroKpa = b }
        if let it = metrics["intake_temp"] as? Double { lastIntakeTemp = it }
        if let mk = metrics["map_kpa"] as? Double { lastMapKpa = mk }
        if let eq = metrics["equiv_ratio"] as? Double { lastEquivRatio = max(0.6, eq) }
        if let s = metrics["stft"] as? Double { lastStft = s }
        if let l = metrics["ltft"] as? Double { lastLtft = l }
        if let fs = metrics["fuel_status"] as? String { lastFuelStatus = fs }
        if let ft = metrics["fuel_type"] as? String { capFuelType = ft }
        if let rp = metrics["rail_pressure_kpa"] as? Double, rp > 2000.0 { capDirectInjection = true }
        let totalTrimPct = lastStft + lastLtft
        if let mk = metrics["map_kpa"] as? Double {
            let boostKpa = mk - lastBaroKpa
            if boostKpa > 15.0 { capTurboDetected = true }
            if prof.has_turbo {
                metrics["boost_psi"] = round((boostKpa * 0.145038) * 100) / 100
            }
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
        var dtcs: [String] = []
        var pending: [String] = []
        var permanent: [String] = []
        var r03 = ""
        var distSinceClear: Int?
        var distEcu: String?
        var distByEcu: [String: Int] = [:]
        var warmupsSinceClear: Int?
        var warmupsEcu: String?
        var warmupsByEcu: [String: Int] = [:]
        var freezeFrame: [String: Any] = [:]

        let headersOn = await setHeadersMode(true)
        do {
            let r0101 = try await sendCommand("0101", timeout: 2.0)
            if let b = parseHexBytes(r0101, prefix: "4101"), b.count >= 4 {
                milOn = (b[0] & 0x80) != 0
                dtcCount = b[0] & 0x7F
                let contNames = ["Misfire", "Fuel System", "Components"]
                for (i, name) in contNames.enumerated() where (b[1] & (1 << i)) != 0 {
                    monitors.append(["name": name, "ready": (b[1] & (1 << (i + 4))) == 0])
                }
                let isDiesel = (b[1] & 0x08) != 0
                capIgnition = isDiesel ? "compression" : "spark"
                let nonCont: [(Int, String)] = isDiesel
                    ? [(0, "NMHC Cat"), (1, "NOx/SCR"), (3, "Boost Pres"), (5, "Exhaust Gas"), (6, "PM Filter"), (7, "EGR/VVT")]
                    : [(0, "Catalyst"), (1, "Heated Catalyst"), (2, "Evap System"), (3, "Secondary Air"), (5, "O2 Sensor"), (6, "O2 Heater"), (7, "EGR/VVT")]
                for (bit, name) in nonCont where (b[2] & (1 << bit)) != 0 {
                    monitors.append(["name": name, "ready": (b[3] & (1 << bit)) == 0])
                }
            }

            let isCan: Bool? = protoName.isEmpty ? nil : protoName.uppercased().contains("CAN")
            r03 = try await sendCommand("03", timeout: 3.0)
            dtcs = extractDTCs(from: r03, prefix: "43", isCan: isCan)
            let r07 = (try? await sendCommand("07", timeout: 2.5)) ?? ""
            pending = extractDTCs(from: r07, prefix: "47", isCan: isCan)
            let r0A = (try? await sendCommand("0A", timeout: 2.0)) ?? ""
            permanent = extractDTCs(from: r0A, prefix: "4A", isCan: isCan)

            if supportedPids.isEmpty || supportedPids.contains("0131") {
                let r31 = try await sendCommand("0131", timeout: 1.5)
                let resps31 = Self.parseEcuResponses(r31, prefix: "4131", protocol: protoName)
                if resps31.contains(where: { $0.ecuId != nil }) {
                    for r in resps31 where r.ecuId != nil && r.payload.count >= 2 {
                        distByEcu[r.ecuId!] = (r.payload[0] * 256) + r.payload[1]
                    }
                    if let (eid, val) = Self.selectPrimaryEcu(distByEcu) {
                        distEcu = eid
                        distSinceClear = val
                    }
                    if distByEcu.count > 1 { isMultiEcu = true }
                } else if let first = resps31.first, first.payload.count >= 2 {
                    distSinceClear = (first.payload[0] * 256) + first.payload[1]
                }
            }
            if supportedPids.isEmpty || supportedPids.contains("0130") {
                let r30 = try await sendCommand("0130", timeout: 1.5)
                let resps30 = Self.parseEcuResponses(r30, prefix: "4130", protocol: protoName)
                if resps30.contains(where: { $0.ecuId != nil }) {
                    for r in resps30 where r.ecuId != nil && !r.payload.isEmpty {
                        warmupsByEcu[r.ecuId!] = r.payload[0]
                    }
                    if let (eid, val) = Self.selectPrimaryEcu(warmupsByEcu) {
                        warmupsEcu = eid
                        warmupsSinceClear = val
                    }
                    if warmupsByEcu.count > 1 { isMultiEcu = true }
                } else if let first = resps30.first, !first.payload.isEmpty {
                    warmupsSinceClear = first.payload[0]
                }
            }

            freezeFrame = await readFreezeFrame()
        } catch {
            if headersOn { _ = await setHeadersMode(false) }
            throw error
        }
        if headersOn { _ = await setHeadersMode(false) }

        if let d = distSinceClear {
            cachedDistSinceClear = d
            cachedDistEcu = distEcu
            cachedDistByEcu = distByEcu
        }
        if let w = warmupsSinceClear {
            cachedWarmups = w
            cachedWarmupsEcu = warmupsEcu
            cachedWarmupsByEcu = warmupsByEcu
        }

        let result: [String: Any] = [
            "captured_at": Date().timeIntervalSince1970,
            "mil_on": milOn,
            "dtc_count": dtcCount,
            "dtcs": dtcs,
            "pending_dtcs": pending,
            "permanent_dtcs": permanent,
            "dist_since_clear_km": distSinceClear ?? NSNull(),
            "dist_since_clear_ecu": distEcu ?? NSNull(),
            "dist_since_clear_by_ecu": distByEcu,
            "warmups_since_clear": warmupsSinceClear ?? NSNull(),
            "warmups_since_clear_ecu": warmupsEcu ?? NSNull(),
            "warmups_since_clear_by_ecu": warmupsByEcu,
            "freeze_frame": freezeFrame,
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

    // Verified subset of ISO 15031-5 / SAE J1979 Annex E (Table E.1) UASIDs:
    // (signed, scale, offset, unit). 0x00 and 0xFF are reserved; unverified entries stay raw-only.
    private static let mode06UasidTable: [Int: (signed: Bool, scale: Double, offset: Double, unit: String)] = [
        0x01: (false, 1.0, 0.0, "count"),
        0x02: (false, 0.1, 0.0, "count"),
        0x0A: (false, 0.122, 0.0, "mV"),
        0x0B: (false, 0.001, 0.0, "V"),
        0x81: (true, 1.0, 0.0, "count"),
        0x83: (true, 0.01, 0.0, "count"),
    ]

    private static func toS16(_ u16: Int) -> Int {
        u16 >= 0x8000 ? u16 - 0x10000 : u16
    }

    private static func isPadOnly(_ data: [Int]) -> Bool {
        data.allSatisfy { $0 == 0x00 || $0 == 0xFF }
    }

    static func parseMode06CanPayload(mid: Int, payload: [Int], ecuId: String?) -> ([[String: Any]], [[String: Any]]) {
        var stream = [mid]
        stream.append(contentsOf: payload)
        var tests: [[String: Any]] = []
        var errors: [[String: Any]] = []
        var i = 0
        while i < stream.count {
            let rem = Array(stream[i...])
            if isPadOnly(rem) { break }
            if rem.count < 9 {
                errors.append([
                    "ecu_id": ecuId ?? NSNull(),
                    "mid": String(format: "0x%02X", mid),
                    "reason": "Truncated trailing record (\(rem.count) bytes, expected 9)",
                    "raw_hex": rem.map { String(format: "%02X", $0) }.joined(separator: " "),
                ])
                break
            }
            let block = Array(stream[i..<(i + 9)])
            let recMid = block[0]
            if recMid != mid {
                errors.append([
                    "ecu_id": ecuId ?? NSNull(),
                    "mid": String(format: "0x%02X", mid),
                    "reason": String(format: "Unexpected OBDMID 0x%02X at offset %d (expected 0x%02X)", recMid, i, mid),
                    "raw_hex": rem.map { String(format: "%02X", $0) }.joined(separator: " "),
                ])
                break
            }
            let tid = block[1]
            let uasid = block[2]
            let valU16 = (block[3] << 8) | block[4]
            let minU16 = (block[5] << 8) | block[6]
            let maxU16 = (block[7] << 8) | block[8]
            let rawHex = block.map { String(format: "%02X", $0) }.joined(separator: " ")
            i += 9

            if tid == 0x00 || tid == 0xFF { continue }

            let isReservedUasid = (uasid == 0x00 || uasid == 0xFF)
            let isSignedBit = (uasid >= 0x80 && uasid <= 0xFE)
            let spec = isReservedUasid ? nil : mode06UasidTable[uasid]
            let rawVal = isSignedBit ? toS16(valU16) : valU16
            let rawMin = isSignedBit ? toS16(minU16) : minU16
            let rawMax = isSignedBit ? toS16(maxU16) : maxU16

            let valOut: Any
            let minOut: Any
            let maxOut: Any
            let unitOut: Any
            let passedOut: Any
            let status: String

            if let s = spec {
                let vInt = s.signed ? toS16(valU16) : valU16
                let mnInt = s.signed ? toS16(minU16) : minU16
                let mxInt = s.signed ? toS16(maxU16) : maxU16
                valOut = ((Double(vInt) * s.scale + s.offset) * 1_000_000).rounded() / 1_000_000
                minOut = ((Double(mnInt) * s.scale + s.offset) * 1_000_000).rounded() / 1_000_000
                maxOut = ((Double(mxInt) * s.scale + s.offset) * 1_000_000).rounded() / 1_000_000
                unitOut = s.unit
                if valU16 == 0 && minU16 == 0 && maxU16 == 0 {
                    passedOut = NSNull()
                    status = "incomplete"
                } else if minU16 == 0 && maxU16 == 0 {
                    passedOut = NSNull()
                    status = "no_limits"
                } else if mnInt > mxInt {
                    passedOut = NSNull()
                    status = "invalid_limits"
                } else {
                    let ok = vInt >= mnInt && vInt <= mxInt
                    passedOut = ok
                    status = ok ? "pass" : "fail"
                }
            } else {
                valOut = rawVal
                minOut = rawMin
                maxOut = rawMax
                unitOut = NSNull()
                passedOut = NSNull()
                status = "unknown_uasid"
            }

            tests.append([
                "ecu_id": ecuId ?? NSNull(),
                "mid": String(format: "0x%02X", mid),
                "tid": String(format: "0x%02X", tid),
                "uasid": String(format: "0x%02X", uasid),
                "value": valOut,
                "min": minOut,
                "max": maxOut,
                "unit": unitOut,
                "raw_value": rawVal,
                "raw_min": rawMin,
                "raw_max": rawMax,
                "raw_hex": rawHex,
                "passed": passedOut,
                "status": status,
            ])
        }
        return (tests, errors)
    }

    static func parseMode06LegacyPayload(tid: Int, payload: [Int], ecuId: String?) -> [[String: Any]] {
        var tests: [[String: Any]] = []
        var i = 0
        while i + 4 < payload.count {
            let block = Array(payload[i..<(i + 5)])
            i += 5
            if isPadOnly(block) { continue }
            let cidByte = block[0]
            let isMax = (cidByte & 0x80) != 0
            let cid = cidByte & 0x7F
            let rawVal = (block[1] << 8) | block[2]
            let rawLim = (block[3] << 8) | block[4]
            tests.append([
                "ecu_id": ecuId ?? NSNull(),
                "mid": NSNull(),
                "tid": String(format: "0x%02X", tid),
                "cid": String(format: "0x%02X", cid),
                "is_max_limit": isMax,
                "uasid": NSNull(),
                "value": rawVal,
                "min": isMax ? NSNull() : rawLim,
                "max": isMax ? rawLim : NSNull(),
                "unit": NSNull(),
                "raw_value": rawVal,
                "raw_min": isMax ? NSNull() : rawLim,
                "raw_max": isMax ? rawLim : NSNull(),
                "raw_hex": ([tid] + block).map { String(format: "%02X", $0) }.joined(separator: " "),
                "passed": NSNull(),
                "status": "legacy_raw",
            ])
        }
        return tests
    }

    func readMode06() async throws -> [String: Any] {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        let isCan = protoName.uppercased().contains("CAN")
        var supportedMids: [Int] = []
        var tests: [[String: Any]] = []
        var parseErrors: [[String: Any]] = []
        var nrc: String?

        let headersOn = await setHeadersMode(true)
        do {
            for base in [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0, 0xE0] {
                let cmd = String(format: "06%02X", base)
                let prefix = String(format: "46%02X", base)
                guard let resp = try? await sendCommand(cmd, timeout: 2.0) else { break }
                if let neg = parseHexBytes(resp, prefix: "7F06"), let code = neg.first {
                    nrc = String(format: "0x%02X", code)
                    break
                }
                let responses = Self.parseEcuResponses(resp, prefix: prefix, protocol: protoName)
                var matched = false
                var anyMore = false
                for r in responses {
                    let data = r.payload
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

            if supportedMids.isEmpty {
                if headersOn { _ = await setHeadersMode(false) }
                return [
                    "protocol_mode": isCan ? "can" : "legacy_non_can",
                    "status": "unsupported",
                    "nrc": nrc ?? NSNull(),
                    "supported_mids": [],
                    "queried_mids": [],
                    "truncated": false,
                    "tests": [],
                    "parse_errors": [],
                ]
            }

            for mid in supportedMids {
                let cmd = String(format: "06%02X", mid)
                let prefix = String(format: "46%02X", mid)
                guard let resp = try? await sendCommand(cmd, timeout: 2.2) else { continue }
                for r in Self.parseEcuResponses(resp, prefix: prefix, protocol: protoName) {
                    if isCan {
                        let (recTests, recErrs) = Self.parseMode06CanPayload(mid: mid, payload: r.payload, ecuId: r.ecuId)
                        tests.append(contentsOf: recTests)
                        parseErrors.append(contentsOf: recErrs)
                    } else {
                        tests.append(contentsOf: Self.parseMode06LegacyPayload(tid: mid, payload: r.payload, ecuId: r.ecuId))
                    }
                }
            }
        }
        if headersOn { _ = await setHeadersMode(false) }

        return [
            "protocol_mode": isCan ? "can" : "legacy_non_can",
            "status": "ok",
            "nrc": NSNull(),
            "supported_mids": supportedMids.map { String(format: "0x%02X", $0) },
            "queried_mids": supportedMids.map { String(format: "0x%02X", $0) },
            "truncated": false,
            "tests": tests,
            "parse_errors": parseErrors,
        ]
    }

    func readVIN() async throws -> [String: Any] {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        let headersOn = await setHeadersMode(true)
        let raw: String
        do {
            raw = try await sendCommand("0902", timeout: 2.5)
        } catch {
            if headersOn { _ = await setHeadersMode(false) }
            throw error
        }
        if headersOn { _ = await setHeadersMode(false) }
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
            let info = Self.lookupVinInfo(parsedVin)
            if let masked = info["masked_vin"] as? String, !masked.isEmpty {
                // Store ONLY masked VIN and non-identifying metadata (never chars 11-17 serial).
                vin = masked
                vinInfo = info
                if vehicle == "generic", let matched = info["matched_profile"] as? String {
                    vehicle = matched
                }
            }
        }
        return [
            "vin": vin.isEmpty ? NSNull() : vin,
            "vin_info": vinInfo.isEmpty ? NSNull() : vinInfo,
            "matched_profile": vinInfo["matched_profile"] ?? NSNull(),
            "capabilities": capabilitiesDict(),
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

    struct EcuResponse {
        let ecuId: String?
        let payload: [Int]
        let rawHex: String
    }

    private func parseMultiEcuHexBytes(_ raw: String, prefix: String) -> [[Int]] {
        return Self.parseMultiEcuHexBytesStatic(raw, prefix: prefix, protocol: protoName)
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

    private static func bytesFromHex(_ hex: String) -> [Int] {
        var out: [Int] = []
        var idx = hex.startIndex
        while hex.distance(from: idx, to: hex.endIndex) >= 2 {
            let next = hex.index(idx, offsetBy: 2)
            if let v = Int(hex[idx..<next], radix: 16) { out.append(v) }
            idx = next
        }
        return out
    }

    static func selectPrimaryEcu<T>(_ byEcu: [String: T]) -> (String, T)? {
        guard !byEcu.isEmpty else { return nil }
        for preferred in ["7E8", "18DAF110", "10"] {
            if let v = byEcu[preferred] { return (preferred, v) }
        }
        if let first = byEcu.keys.sorted().first, let v = byEcu[first] { return (first, v) }
        return nil
    }

    private static func parseCanIsotpLine(_ lineUp: String) -> (String, String)? {
        let pattern = #"^(18DAF1[0-9A-F]{2}|7E[8-9A-F])\s*(.*)$"#
        guard let regex = try? NSRegularExpression(pattern: pattern),
              let match = regex.firstMatch(in: lineUp, range: NSRange(lineUp.startIndex..., in: lineUp)),
              let ecuRange = Range(match.range(at: 1), in: lineUp),
              let restRange = Range(match.range(at: 2), in: lineUp) else { return nil }
        let ecuId = String(lineUp[ecuRange])
        let rest = lineUp[restRange].filter { "0123456789ABCDEF".contains($0) }
        guard rest.count >= 4 else { return nil }
        return (ecuId, rest)
    }

    private static func parseLegacyHeaderLine(_ lineUp: String) -> (String, String, Bool)? {
        let tokens = lineUp.split(separator: " ").map(String.init)
        let rawBytes: [Int]
        if tokens.count >= 5 && tokens.allSatisfy({ $0.count == 2 && Int($0, radix: 16) != nil }) {
            rawBytes = tokens.compactMap { Int($0, radix: 16) }
        } else {
            let hexPart = lineUp.filter { "0123456789ABCDEF".contains($0) }
            guard hexPart.count >= 10 && hexPart.count % 2 == 0 else { return nil }
            rawBytes = bytesFromHex(hexPart)
            guard rawBytes.count >= 5 else { return nil }
        }
        let b0 = rawBytes[0], b1 = rawBytes[1], b2 = rawBytes[2]
        let isIso9141 = (b0 == 0x48 && b1 == 0x6B)
        let isKwp = (b0 >= 0x80 && b0 <= 0xBF && b1 == 0xF1)
        guard isIso9141 || isKwp else { return nil }
        let sum = rawBytes.dropLast().reduce(0, +) & 0xFF
        let checksumOk = (sum == rawBytes.last!)
        var dataBytes = Array(rawBytes[3..<(rawBytes.count - 1)])
        if isKwp {
            let fmtLen = b0 & 0x3F
            if fmtLen > 0 && fmtLen <= dataBytes.count {
                dataBytes = Array(dataBytes.prefix(fmtLen))
            }
        }
        return (String(format: "%02X", b2), dataBytes.map { String(format: "%02X", $0) }.joined(), checksumOk)
    }

    static func parseEcuResponses(_ raw: String, prefix: String, protocol proto: String = "") -> [EcuResponse] {
        let errorTokens = ["NO DATA", "ERROR", "UNABLE", "STOPPED", "SEARCHING", "BUSY", "?"]
        let prefixUp = prefix.uppercased()
        let lines = raw.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines).uppercased() }
            .filter { !$0.isEmpty && !errorTokens.contains(where: $0.contains) }
        guard !lines.isEmpty else { return [] }

        let protoUp = proto.uppercased()
        let isLegacyProto = !protoUp.isEmpty && (protoUp.contains("9141") || protoUp.contains("14230") || protoUp.contains("KWP"))

        // 1) ATH1 CAN ISO-TP (spaced ATS1 or unspaced ATS0)
        if !isLegacyProto {
            let canFrames = lines.compactMap(parseCanIsotpLine)
            if !canFrames.isEmpty {
                var state: [String: (len: Int, hex: String)] = [:]
                var assembled: [(String, String)] = []
                for (ecuId, rest) in canFrames {
                    guard let pciHi = Int(String(rest.prefix(1)), radix: 16) else { continue }
                    if pciHi == 0 {
                        guard let sfLen = Int(String(rest.dropFirst().prefix(1)), radix: 16), sfLen > 0 else { continue }
                        let dataHex = String(rest.dropFirst(2).prefix(sfLen * 2))
                        if dataHex.count >= sfLen * 2 { assembled.append((ecuId, dataHex)) }
                    } else if pciHi == 1 && rest.count >= 6 {
                        guard let totalLen = Int(String(rest.dropFirst().prefix(3)), radix: 16), totalLen > 0 else { continue }
                        let dataHex = String(rest.dropFirst(4))
                        state[ecuId] = (totalLen, dataHex)
                        if dataHex.count >= totalLen * 2 {
                            assembled.append((ecuId, String(dataHex.prefix(totalLen * 2))))
                            state.removeValue(forKey: ecuId)
                        }
                    } else if pciHi == 2, var st = state[ecuId] {
                        st.hex += rest.dropFirst(2)
                        if st.hex.count >= st.len * 2 {
                            assembled.append((ecuId, String(st.hex.prefix(st.len * 2))))
                            state.removeValue(forKey: ecuId)
                        } else {
                            state[ecuId] = st
                        }
                    }
                }
                return assembled.compactMap { (ecuId, dataHex) -> EcuResponse? in
                    guard let idx = findAlignedHexPrefix(dataHex, prefix: prefixUp), idx == dataHex.startIndex else { return nil }
                    let payloadHex = String(dataHex.dropFirst(prefixUp.count))
                    guard payloadHex.count >= 2 else { return nil }
                    return EcuResponse(ecuId: ecuId, payload: bytesFromHex(payloadHex), rawHex: dataHex)
                }
            }
        }

        // 2) ATH1 ISO 9141-2 / KWP2000 (3-byte header + trailing checksum)
        var sawLegacy = false
        var legacyOut: [EcuResponse] = []
        for ln in lines {
            guard let (ecuId, dataHex, checksumOk) = parseLegacyHeaderLine(ln) else { continue }
            sawLegacy = true
            guard checksumOk,
                  let idx = findAlignedHexPrefix(dataHex, prefix: prefixUp),
                  idx == dataHex.startIndex else { continue }
            let payloadHex = String(dataHex.dropFirst(prefixUp.count))
            guard payloadHex.count >= 2 else { continue }
            legacyOut.append(EcuResponse(ecuId: ecuId, payload: bytesFromHex(payloadHex), rawHex: dataHex))
        }
        if sawLegacy { return legacyOut }

        // 3) ATH0 fallback (single-frame and 0:/1:/2: multi-frame)
        var buffers: [String] = []
        var current: String?
        var inIndexed = false
        for line in lines {
            var up = line
            if let hdrRange = up.range(of: #"^(?:18DA[0-9A-F]{4}|7[0-9A-F]{2})\s+"#, options: .regularExpression) {
                up.removeSubrange(hdrRange)
            }
            if let colonRange = up.range(of: #"^([0-9A-F]+):\s*"#, options: .regularExpression) {
                let idxToken = up[up.startIndex..<colonRange.upperBound]
                    .filter { "0123456789ABCDEF".contains($0) }
                let frameIdx = Int(idxToken, radix: 16) ?? -1
                let hexPart = up[colonRange.upperBound...].filter { "0123456789ABCDEF".contains($0) }
                inIndexed = true
                if frameIdx == 0 {
                    if let cur = current { buffers.append(cur) }
                    current = String(hexPart)
                } else if current != nil {
                    current! += hexPart
                }
                continue
            }
            let hexPart = up.filter { "0123456789ABCDEF".contains($0) }
            if hexPart.count <= 3 { continue }
            if inIndexed {
                if let cur = current { buffers.append(cur); current = nil }
                inIndexed = false
            }
            if let idx = findAlignedHexPrefix(hexPart, prefix: prefixUp) {
                if let cur = current { buffers.append(cur) }
                current = String(hexPart[idx...])
            }
        }
        if let cur = current { buffers.append(cur) }

        return buffers.compactMap { buf -> EcuResponse? in
            guard let idx = findAlignedHexPrefix(buf, prefix: prefixUp) else { return nil }
            let dataHex = String(buf[idx...])
            let payloadHex = String(dataHex.dropFirst(prefixUp.count))
            guard payloadHex.count >= 2 else { return nil }
            return EcuResponse(ecuId: nil, payload: bytesFromHex(payloadHex), rawHex: dataHex)
        }
    }

    private static func parseMultiEcuHexBytesStatic(_ raw: String, prefix: String, protocol proto: String = "") -> [[Int]] {
        return parseEcuResponses(raw, prefix: prefix, protocol: proto).map(\.payload)
    }

    private func parseHexBytes(_ raw: String, prefix: String) -> [Int]? {
        let resps = Self.parseEcuResponses(raw, prefix: prefix, protocol: protoName)
        guard !resps.isEmpty else { return nil }
        if resps.contains(where: { $0.ecuId != nil }) {
            var byEcu: [String: [Int]] = [:]
            for r in resps where r.ecuId != nil { byEcu[r.ecuId!] = r.payload }
            return Self.selectPrimaryEcu(byEcu)?.1
        }
        return resps[0].payload
    }

    private func decodePIDValue(_ key: String, bytes b: [Int]) -> Any? {
        guard !b.isEmpty else { return nil }
        if key == "fuel_type" {
            return Self.fuelTypeMap[b[0]]
        }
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
        if c == "0601" {
            return "01C\r\n0: 46 01 01 0A 01 00 00 C8\r\n1: 01 F4 01 02 0A 01 50 00\r\n2: 64 02 58 01 03 0B 00 00\r\n3: 00 00 00 00"
        }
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
