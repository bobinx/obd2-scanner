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
final class ELM327Session {
    static let profiles: [String: VehicleProfile] = [
        "alto800": VehicleProfile(
            id: "alto800",
            name: "Maruti Suzuki Alto 800 (0.8L F8D)",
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
            fast_keys: ["engine_load", "rpm", "speed", "throttle"],
            preferred_keys: [
                "rpm", "speed", "coolant_temp", "battery_v",
                "throttle", "engine_load", "intake_temp", "map_kpa",
                "timing_adv", "stft", "ltft", "o2_b1s1",
                "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr",
            ]
        ),
        "i20_turbo_dct": VehicleProfile(
            id: "i20_turbo_dct",
            name: "Hyundai i20 Turbo DCT (1.0L T-GDi)",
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
    private(set) var supportedPids: Set<String> = []
    var petrolPriceInr: Double = 115.0

    private var simStart = Date()
    private var lastBaroKpa = 101.3
    private var lastIntakeTemp = 35.0
    private var lastMapKpa: Double?
    private var lastEquivRatio = 1.0
    private var lastTrimPct = 0.0
    private var lastFuelTime: Date?
    private(set) var tripKm = 0.0
    private(set) var tripFuelL = 0.0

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
            "supported_pids": supportedPids.sorted(),
            "supported_pid_count": supportedPids.count,
            "petrol_price_inr": petrolPriceInr,
        ]
    }

    func connect(mode: String, address: String, vehicle: String) async throws -> [String: Any] {
        disconnect()
        self.vehicle = Self.profiles[vehicle] != nil ? vehicle : "generic"
        lastBaroKpa = 101.3
        lastIntakeTemp = 35.0
        lastMapKpa = nil
        lastEquivRatio = 1.0
        lastTrimPct = 0.0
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
        } catch {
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
        supportedPids.removeAll()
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
            let lines = resp.components(separatedBy: CharacterSet.newlines).map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
            var matchedAny = false
            var anyMore = false
            for ln in lines {
                guard let data = parseHexBytes(ln, prefix: prefix), data.count >= 4 else { continue }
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
            if let data = parseHexBytes(raw, prefix: expected), let val = decodePID(item.key, bytes: data) {
                metrics[item.key] = val
            }
        }

        if let b = metrics["baro_kpa"] as? Double { lastBaroKpa = b }
        if let it = metrics["intake_temp"] as? Double { lastIntakeTemp = it }
        if let mk = metrics["map_kpa"] as? Double { lastMapKpa = mk }
        if let eq = metrics["equiv_ratio"] as? Double { lastEquivRatio = max(0.6, eq) }
        if metrics["stft"] != nil || metrics["ltft"] != nil {
            lastTrimPct = (metrics["stft"] as? Double ?? 0.0) + (metrics["ltft"] as? Double ?? 0.0)
        }
        if let mk = metrics["map_kpa"] as? Double, prof.has_turbo {
            metrics["boost_psi"] = round(((mk - lastBaroKpa) * 0.145038) * 100) / 100
        }

        let rpmVal = metrics["rpm"] as? Double
        let speedVal = metrics["speed"] as? Double ?? 0.0
        var mafGps = metrics["maf_gps"] as? Double
        if mafGps == nil, let r = rpmVal, let mk = lastMapKpa {
            let tk = lastIntakeTemp + 273.15
            mafGps = (r / 120.0) * prof.displacement_l * 0.85 * (mk / (0.28705 * tk))
        }

        var fuelLph = 0.0
        if let m = mafGps, (rpmVal == nil || rpmVal! > 100) {
            let afr = 14.7 * lastEquivRatio
            let trimFactor = max(0.7, min(1.3, 1.0 + lastTrimPct / 100.0))
            let fuelGps = (m / afr) * trimFactor
            fuelLph = (fuelGps / 745.0) * 3600.0
        }

        let now = Date()
        if let prev = lastFuelTime {
            let dt = min(2.0, max(0.0, now.timeIntervalSince(prev)))
            tripKm += (speedVal / 3600.0) * dt
            tripFuelL += (fuelLph / 3600.0) * dt
        }
        lastFuelTime = now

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
        metrics["poll_ms"] = round(Date().timeIntervalSince(tStart) * 10000) / 10
        return metrics
    }

    func readDTCs() async throws -> [String: Any] {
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
            let spark: [(Int, String)] = [(0, "Catalyst"), (1, "Heated Catalyst"), (2, "Evap System"), (3, "Secondary Air"), (5, "O2 Sensor"), (6, "O2 Heater"), (7, "EGR/VVT")]
            for (bit, name) in spark where (b[2] & (1 << bit)) != 0 {
                monitors.append(["name": name, "ready": (b[3] & (1 << bit)) == 0])
            }
        }

        let r03 = try await sendCommand("03", timeout: 3.0)
        let dtcs = extractDTCs(from: r03, prefix: "43")
        let r07 = try await sendCommand("07", timeout: 2.5)
        let pending = extractDTCs(from: r07, prefix: "47")
        let r0A = try await sendCommand("0A", timeout: 2.0)
        let permanent = extractDTCs(from: r0A, prefix: "4A")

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

        var result: [String: Any] = [
            "mil_on": milOn,
            "dtc_count": dtcCount,
            "dtcs": dtcs,
            "pending_dtcs": pending,
            "permanent_dtcs": permanent,
            "freeze_frame": await readFreezeFrame(),
            "monitors": monitors,
            "raw": r03,
        ]
        if let d = distSinceClear { result["dist_since_clear_km"] = d }
        if let w = warmupsSinceClear { result["warmups_since_clear"] = w }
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
        let specs: [(String, String, String)] = [
            ("020C00", "420C00", "rpm"),
            ("020D00", "420D00", "speed"),
            ("020500", "420500", "coolant_temp"),
            ("020400", "420400", "engine_load"),
            ("020B00", "420B00", "map_kpa"),
            ("020600", "420600", "stft"),
            ("020700", "420700", "ltft"),
        ]
        for (cmd, prefix, key) in specs {
            if let raw = try? await sendCommand(cmd, timeout: 1.2),
               let data = parseHexBytes(raw, prefix: prefix),
               let val = decodePID(key, bytes: data) {
                ff[key] = val
            }
        }
        return ff
    }

    private func extractDTCs(from raw: String, prefix: String) -> [String] {
        guard let bytes = parseHexBytes(raw, prefix: prefix) else { return [] }
        let start = (bytes.count % 2 == 1) ? 1 : 0
        var out: [String] = []
        let prefixes = ["P", "C", "B", "U"]
        var i = start
        while i + 1 < bytes.count {
            let b1 = bytes[i], b2 = bytes[i + 1]
            i += 2
            if b1 == 0 && b2 == 0 { continue }
            let code = "\(prefixes[(b1 >> 6) & 3])\((b1 >> 4) & 3)" + String(format: "%X%02X", b1 & 0x0F, b2)
            if !out.contains(code) { out.append(code) }
        }
        return out
    }

    private func parseHexBytes(_ raw: String, prefix: String) -> [Int]? {
        let cleaned = raw.uppercased().filter { "0123456789ABCDEF".contains($0) }
        guard let range = cleaned.range(of: prefix.uppercased()) else { return nil }
        let payload = String(cleaned[range.upperBound...])
        guard payload.count >= 2 else { return nil }
        var bytes: [Int] = []
        var idx = payload.startIndex
        while payload.distance(from: idx, to: payload.endIndex) >= 2 {
            let next = payload.index(idx, offsetBy: 2)
            if let v = Int(payload[idx..<next], radix: 16) { bytes.append(v) }
            idx = next
        }
        return bytes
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
        if c == "0100" { return "4100BE3EB813" }
        if c == "0120" { return isTurbo ? "4120A005A001" : "41208005A001" }
        if c == "0140" { return isTurbo ? "414048100001" : "414000000000" }
        if c == "0160" { return "416000000000" }
        if c == "0101" { return "410100076500" }
        if c == "03" { return "4300" }
        if c == "07" { return "4700" }

        let pedal = max(10.0, min(85.0, 28.0 + 24.0 * sin(t * 0.4) + 10.0 * sin(t * 0.9)))
        let rpm = 900.0 + (pedal - 10.0) * (isTurbo ? 60.0 : 52.0)
        let speed = max(0.0, min(isTurbo ? 140.0 : 85.0, (rpm - 900.0) * (isTurbo ? 0.028 : 0.021)))
        let mapKpa = isTurbo ? (32.0 + pedal * 1.9) : (28.0 + pedal * 0.75)

        switch c {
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
