import Foundation

@MainActor
final class ELM327Session {
    static let profiles: [String: VehicleProfile] = GeneratedSchema.vehicleProfiles
    static let pidCatalog: [PIDCatalogItem] = PIDCatalogItem.all

    let ble = BLEOBDManager()
    private lazy var sim = SimTransport { [weak self] in
        self?.activeProfile() ?? Self.profiles["generic"]!
    }
    var transport: OBDTransport?

    private(set) var isConnected = false
    private(set) var mode = "disconnected"
    private(set) var address = ""
    private(set) var vehicle = "i20_turbo_dct"
    private var customProfile: VehicleProfile?
    private(set) var elmVersion = ""
    private(set) var protoName = ""
    private(set) var supportedPids: Set<String> = []
    var lastError: String?
    var petrolPriceInr: Double = 115.0

    var capIgnition: String?
    private var capFuelType: String?
    private var capDirectInjection: Bool?
    private var capTurboDetected: Bool?
    var isMultiEcu = false
    var cachedDistSinceClear: Int?
    var cachedDistEcu: String?
    var cachedDistByEcu: [String: Int] = [:]
    var cachedWarmups: Int?
    var cachedWarmupsEcu: String?
    var cachedWarmupsByEcu: [String: Int] = [:]

    private let tripEstimator = TripFuelEstimator()
    private let faultEvaluator = FaultEvaluator()

    func resetTrip() {
        tripEstimator.reset(clearTrip: true)
    }

    private func resetRuntimeState() {
        elmVersion = ""
        protoName = ""
        capIgnition = nil
        capFuelType = nil
        capDirectInjection = nil
        capTurboDetected = nil
        isMultiEcu = false
        cachedDistSinceClear = nil
        cachedDistEcu = nil
        cachedDistByEcu = [:]
        cachedWarmups = nil
        cachedWarmupsEcu = nil
        cachedWarmupsByEcu = [:]
        supportedPids.removeAll()
        tripEstimator.reset(clearTrip: true)
        faultEvaluator.reset()
    }

    func activeProfile() -> VehicleProfile {
        customProfile ?? Self.profiles[vehicle] ?? Self.profiles["generic"]!
    }

    func statusDict() -> [String: Any] {
        let prof = activeProfile()
        let capabilities: [String: Any] = [
            "ignition": capIgnition ?? NSNull(),
            "fuel_type": capFuelType ?? NSNull(),
            "direct_injection": capDirectInjection ?? NSNull(),
            "turbo_detected": capTurboDetected ?? NSNull(),
            "has_maf": supportedPids.contains("0110"),
            "has_baro": supportedPids.contains("0133"),
            "has_rail_pressure": supportedPids.contains("0123"),
            "has_o2_b1s2": supportedPids.contains("0115"),
        ]
        return [
            "connected": isConnected,
            "mode": mode,
            "address": address,
            "vehicle": vehicle,
            "vehicle_name": prof.name,
            "vehicle_profile": prof.toDictionary(),
            "elm_version": elmVersion,
            "protocol": protoName,
            "capabilities": capabilities,
            "supported_pids": supportedPids.sorted(),
            "supported_pid_count": supportedPids.count,
            "petrol_price_inr": petrolPriceInr,
            "last_error": lastError ?? NSNull(),
        ]
    }

    func connect(mode: String, address: String, vehicle: String, customProfile: [String: Any]? = nil) async throws -> [String: Any] {
        disconnect()
        lastError = nil
        if let rawCustom = customProfile {
            let profileId = vehicle.isEmpty ? "custom" : vehicle
            self.vehicle = profileId
            self.customProfile = VehicleProfile.normalizeCustomProfile(id: profileId, raw: rawCustom)
        } else {
            self.customProfile = nil
            self.vehicle = Self.profiles[vehicle] != nil ? vehicle : "generic"
        }

        let selectedTransport: OBDTransport
        if mode == "sim" {
            selectedTransport = sim
            self.mode = "sim"
            self.address = "\(self.vehicle)-sim"
        } else if mode == "ble" {
            selectedTransport = ble
            self.mode = "ble"
            self.address = address
        } else {
            throw NSError(domain: "ELM327", code: 10, userInfo: [NSLocalizedDescriptionKey: "Unsupported mode on iOS: \(mode)"])
        }

        try await selectedTransport.connect(address: address, timeout: 12.0)
        self.transport = selectedTransport
        self.isConnected = true

        do {
            let atz = try await sendCommand("ATZ", timeout: 2.5)
            elmVersion = atz.components(separatedBy: .newlines).last(where: { !$0.isEmpty }) ?? "ELM327"
            for cmd in ["ATE0", "ATL0", "ATS0", "ATH0", "ATAT2", "ATSP0"] {
                _ = try await sendCommand(cmd, timeout: 1.5)
            }
            supportedPids = try await discoverSupportedPids()
            protoName = try await sendCommand("ATDP", timeout: 1.5)
        } catch {
            lastError = error.localizedDescription
            disconnect()
            throw error
        }
        return statusDict()
    }

    func disconnect() {
        transport?.disconnect()
        transport = nil
        isConnected = false
        mode = "disconnected"
        address = ""
        customProfile = nil
        resetRuntimeState()
    }

    func sendCommand(_ cmd: String, timeout: TimeInterval = 2.0) async throws -> String {
        guard let transport else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        return try await transport.sendCommand(cmd, timeout: timeout)
    }

    private func discoverSupportedPids() async throws -> Set<String> {
        var found: Set<String> = []
        var ecuCount = 1
        for base in ["0100", "0120", "0140", "0160"] {
            let resp = try await sendCommand(base, timeout: base == "0100" ? 6.0 : 2.0)
            let prefix = "41" + base.dropFirst(2)
            let ecuResponses = OBDParsers.parseMultiEcuHexBytes(resp, prefix: prefix, protocol: protoName)
            ecuCount = max(ecuCount, ecuResponses.count)
            var matchedAny = false
            var anyMore = false
            for data in ecuResponses where data.count >= 4 {
                matchedAny = true
                let mask = (UInt32(data[0]) << 24) | (UInt32(data[1]) << 16) | (UInt32(data[2]) << 8) | UInt32(data[3])
                let startPid = Int(base.dropFirst(2), radix: 16) ?? 0
                for i in 0..<32 where (mask & (1 << (31 - i))) != 0 {
                    found.insert(String(format: "01%02X", startPid + i + 1))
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
        let prof = activeProfile()
        let fastSet = Set(prof.fast_keys)
        var metrics: [String: Any] = ["timestamp": Date().timeIntervalSince1970]

        for item in Self.pidCatalog {
            if item.pid == "CALC" || item.pid == "ATRV" { continue }
            if fastOnly && !fastSet.contains(item.key) { continue }
            if !supportedPids.isEmpty && !supportedPids.contains(item.pid) { continue }
            if isMultiEcu && (item.pid == "0130" || item.pid == "0131") { continue }
            let raw = try await sendCommand(item.pid, timeout: 0.9)
            let up = raw.uppercased()
            if up.contains("NO DATA") || up.contains("ERROR") { continue }
            let expected = "41" + item.pid.dropFirst(2)
            if let data = OBDParsers.parseHexBytes(raw, prefix: expected, protocol: protoName) {
                if let val = OBDParsers.decodePIDValue(item.key, bytes: data) {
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

        if let ft = metrics["fuel_type"] as? String { capFuelType = ft }
        if let rp = metrics["rail_pressure_kpa"] as? Double, rp > 2000.0 { capDirectInjection = true }

        tripEstimator.updateAndCompute(
            metrics: &metrics,
            profile: prof,
            petrolPriceInr: petrolPriceInr,
            capTurboDetected: &capTurboDetected
        )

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
}
