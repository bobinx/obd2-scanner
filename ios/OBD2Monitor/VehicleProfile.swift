import Foundation

struct VehicleSpecs: Codable {
    let cylinders: Int
    let aspiration: String
    let injection: String
    let fuel: String
    let idle_rpm_min: Int
    let idle_rpm_max: Int
    let idle_map_max_kpa: Double
    let max_boost_psi: Double
    let rail_idle_min_kpa: Double?
    let rail_max_kpa: Double?
    let coolant_normal_min: Double
    let coolant_max: Double
    let iat_warn_c: Double
    let fuel_trim_warn_pct: Double

    func toDictionary() -> [String: Any] {
        var dict: [String: Any] = [
            "cylinders": cylinders,
            "aspiration": aspiration,
            "injection": injection,
            "fuel": fuel,
            "idle_rpm_min": idle_rpm_min,
            "idle_rpm_max": idle_rpm_max,
            "idle_map_max_kpa": idle_map_max_kpa,
            "max_boost_psi": max_boost_psi,
            "coolant_normal_min": coolant_normal_min,
            "coolant_max": coolant_max,
            "iat_warn_c": iat_warn_c,
            "fuel_trim_warn_pct": fuel_trim_warn_pct,
        ]
        if let rail_idle_min_kpa { dict["rail_idle_min_kpa"] = rail_idle_min_kpa }
        if let rail_max_kpa { dict["rail_max_kpa"] = rail_max_kpa }
        return dict
    }
}

struct VehicleProfile: Codable {
    let id: String
    let name: String
    let displacement_l: Double
    let max_rpm: Int
    let redline_rpm: Int
    let max_speed: Int
    let has_turbo: Bool
    let specs: VehicleSpecs
    let fast_keys: [String]
    let preferred_keys: [String]

    func toDictionary() -> [String: Any] {
        [
            "id": id,
            "name": name,
            "displacement_l": displacement_l,
            "max_rpm": max_rpm,
            "redline_rpm": redline_rpm,
            "max_speed": max_speed,
            "has_turbo": has_turbo,
            "specs": specs.toDictionary(),
            "fast_keys": fast_keys,
            "preferred_keys": preferred_keys,
        ]
    }

    static func normalizeCustomProfile(id: String, raw: [String: Any]) -> VehicleProfile {
        let generic = GeneratedSchema.vehicleProfiles["generic"]!
        let rawSpecs = raw["specs"] as? [String: Any] ?? [:]

        func parseDouble(_ v: Any?) -> Double? {
            if let d = v as? Double, d.isFinite { return d }
            if let i = v as? Int { return Double(i) }
            if let s = v as? String, let d = Double(s.trimmingCharacters(in: .whitespacesAndNewlines)), d.isFinite {
                return d
            }
            if let n = v as? NSNumber, !(v is Bool) {
                let d = n.doubleValue
                return d.isFinite ? d : nil
            }
            return nil
        }

        func parseInt(_ v: Any?) -> Int? {
            if let i = v as? Int { return i }
            if let d = parseDouble(v) { return Int(d.rounded()) }
            return nil
        }

        let name: String = {
            if let s = raw["name"] as? String {
                let trimmed = s.trimmingCharacters(in: .whitespacesAndNewlines)
                if !trimmed.isEmpty { return trimmed }
            }
            return "Custom Vehicle"
        }()

        let displacementL = min(8.0, max(0.2, parseDouble(raw["displacement_l"]) ?? 1.2))
        let hasTurbo = raw["has_turbo"] as? Bool ?? false
        let redlineRpm = min(10000, max(3000, parseInt(raw["redline_rpm"]) ?? 6200))
        let maxRpm = redlineRpm + 800

        let cylinders = min(12, max(1, parseInt(rawSpecs["cylinders"] ?? raw["cylinders"]) ?? 4))
        let rawFuel = ((rawSpecs["fuel"] ?? raw["fuel"]) as? String ?? "petrol")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        let fuel = ["petrol", "e20", "diesel"].contains(rawFuel) ? rawFuel : "petrol"
        let maxBoostPsi = hasTurbo
            ? min(45.0, max(0.0, parseDouble(rawSpecs["max_boost_psi"] ?? raw["max_boost_psi"]) ?? 18.0))
            : 0.0

        var fastKeys = generic.fast_keys
        var preferredKeys = generic.preferred_keys
        if !preferredKeys.contains("fuel_level_pct") { preferredKeys.append("fuel_level_pct") }
        if hasTurbo {
            if !fastKeys.contains("boost_psi") { fastKeys.append("boost_psi") }
            if !preferredKeys.contains("boost_psi") { preferredKeys.append("boost_psi") }
        }

        let specs = VehicleSpecs(
            cylinders: cylinders,
            aspiration: hasTurbo ? "Turbo" : "NA",
            injection: "Auto",
            fuel: fuel,
            idle_rpm_min: 700,
            idle_rpm_max: 950,
            idle_map_max_kpa: generic.specs.idle_map_max_kpa,
            max_boost_psi: maxBoostPsi,
            rail_idle_min_kpa: nil,
            rail_max_kpa: nil,
            coolant_normal_min: 85.0,
            coolant_max: 105.0,
            iat_warn_c: hasTurbo ? 72.0 : 58.0,
            fuel_trim_warn_pct: 10.0
        )

        return VehicleProfile(
            id: id,
            name: name,
            displacement_l: displacementL,
            max_rpm: maxRpm,
            redline_rpm: redlineRpm,
            max_speed: generic.max_speed,
            has_turbo: hasTurbo,
            specs: specs,
            fast_keys: fastKeys,
            preferred_keys: preferredKeys
        )
    }
}

struct PIDCatalogItem {
    let pid: String
    let key: String
    let label: String
    let unit: String
    let nBytes: Int

    init(pid: String, key: String, label: String, unit: String, nBytes: Int = 1) {
        self.pid = pid
        self.key = key
        self.label = label
        self.unit = unit
        self.nBytes = nBytes
    }

    static let all: [PIDCatalogItem] = [
        PIDCatalogItem(pid: "0103", key: "fuel_status", label: "Fuel System Status", unit: "", nBytes: 2),
        PIDCatalogItem(pid: "010C", key: "rpm", label: "Engine RPM", unit: "rpm", nBytes: 2),
        PIDCatalogItem(pid: "010D", key: "speed", label: "Vehicle Speed", unit: "km/h", nBytes: 1),
        PIDCatalogItem(pid: "0105", key: "coolant_temp", label: "Coolant Temp", unit: "°C", nBytes: 1),
        PIDCatalogItem(pid: "0111", key: "throttle", label: "Throttle Position", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "0149", key: "accel_pedal", label: "Accelerator Pedal", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "0104", key: "engine_load", label: "Engine Load", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "010F", key: "intake_temp", label: "Intake Air Temp", unit: "°C", nBytes: 1),
        PIDCatalogItem(pid: "010B", key: "map_kpa", label: "Manifold Pressure", unit: "kPa", nBytes: 1),
        PIDCatalogItem(pid: "0133", key: "baro_kpa", label: "Barometric Pressure", unit: "kPa", nBytes: 1),
        PIDCatalogItem(pid: "0110", key: "maf_gps", label: "Mass Air Flow", unit: "g/s", nBytes: 2),
        PIDCatalogItem(pid: "0123", key: "rail_pressure_kpa", label: "Fuel Rail Pressure", unit: "kPa", nBytes: 2),
        PIDCatalogItem(pid: "010E", key: "timing_adv", label: "Timing Advance", unit: "°", nBytes: 1),
        PIDCatalogItem(pid: "0106", key: "stft", label: "Short Fuel Trim", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "0107", key: "ltft", label: "Long Fuel Trim", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "0114", key: "o2_b1s1", label: "O2 Sensor B1S1", unit: "V", nBytes: 2),
        PIDCatalogItem(pid: "0115", key: "o2_b1s2", label: "O2 Sensor B1S2 (Post-Cat)", unit: "V", nBytes: 2),
        PIDCatalogItem(pid: "0124", key: "o2_b1s1_wb_lambda", label: "O2 B1S1 Wideband (λ)", unit: "λ", nBytes: 4),
        PIDCatalogItem(pid: "0134", key: "o2_b1s1_wb_lambda", label: "O2 B1S1 Wideband (λ)", unit: "λ", nBytes: 4),
        PIDCatalogItem(pid: "0143", key: "abs_load_pct", label: "Absolute Load", unit: "%", nBytes: 2),
        PIDCatalogItem(pid: "0144", key: "equiv_ratio", label: "Cmd Lambda (Equiv)", unit: "λ", nBytes: 2),
        PIDCatalogItem(pid: "0145", key: "rel_throttle_pct", label: "Relative Throttle", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "013C", key: "cat_temp_b1s1", label: "Catalyst Temp", unit: "°C", nBytes: 2),
        PIDCatalogItem(pid: "0146", key: "ambient_temp", label: "Ambient Air Temp", unit: "°C", nBytes: 1),
        PIDCatalogItem(pid: "0151", key: "fuel_type", label: "Fuel Type", unit: "", nBytes: 1),
        PIDCatalogItem(pid: "015C", key: "oil_temp", label: "Engine Oil Temp", unit: "°C", nBytes: 1),
        PIDCatalogItem(pid: "012F", key: "fuel_level_pct", label: "Fuel Level", unit: "%", nBytes: 1),
        PIDCatalogItem(pid: "011F", key: "run_time_s", label: "Engine Run Time", unit: "s", nBytes: 2),
        PIDCatalogItem(pid: "0121", key: "mil_dist_km", label: "Distance With MIL", unit: "km", nBytes: 2),
        PIDCatalogItem(pid: "0142", key: "ctrl_mod_v", label: "Control Module Voltage", unit: "V", nBytes: 2),
        PIDCatalogItem(pid: "0130", key: "warmups_since_clear", label: "Warm-ups Since Clear", unit: "cnt", nBytes: 1),
        PIDCatalogItem(pid: "0131", key: "dist_since_clear_km", label: "Distance Since Clear", unit: "km", nBytes: 2),
        PIDCatalogItem(pid: "CALC", key: "boost_psi", label: "Turbo Boost", unit: "psi"),
        PIDCatalogItem(pid: "ATRV", key: "battery_v", label: "Battery Voltage", unit: "V"),
        PIDCatalogItem(pid: "CALC", key: "fuel_lph", label: "Fuel Rate", unit: "L/h"),
        PIDCatalogItem(pid: "CALC", key: "inst_kml", label: "Instant Efficiency", unit: "km/L"),
        PIDCatalogItem(pid: "CALC", key: "trip_km", label: "Trip Distance", unit: "km"),
        PIDCatalogItem(pid: "CALC", key: "trip_fuel_l", label: "Fuel Used", unit: "L"),
        PIDCatalogItem(pid: "CALC", key: "trip_avg_kml", label: "Trip Avg Efficiency", unit: "km/L"),
        PIDCatalogItem(pid: "CALC", key: "trip_cost_inr", label: "Amount Spent", unit: "₹"),
    ]
}
