import Foundation

extension ELM327Session {
    func readMilStatus() async throws -> (milOn: Bool, dtcCount: Int)? {
        guard isConnected else {
            throw NSError(domain: "ELM327", code: 11, userInfo: [NSLocalizedDescriptionKey: "Not connected"])
        }
        let r0101 = try await sendCommand("0101", timeout: 2.0)
        guard let b = OBDParsers.parseHexBytes(r0101, prefix: "4101", protocol: protoName), b.count >= 4 else { return nil }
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

        let headersOn = (mode != "sim") ? await (transport?.setHeadersMode(true) ?? false) : false
        do {
            let r0101 = try await sendCommand("0101", timeout: 2.0)
            if let b = OBDParsers.parseHexBytes(r0101, prefix: "4101", protocol: protoName), b.count >= 4 {
                milOn = (b[0] & 0x80) != 0
                dtcCount = b[0] & 0x7F
                for (i, name) in ["Misfire", "Fuel System", "Components"].enumerated() where (b[1] & (1 << i)) != 0 {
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
            dtcs = OBDParsers.extractDTCs(from: r03, prefix: "43", isCan: isCan, protocol: protoName)
            let r07 = (try? await sendCommand("07", timeout: 2.5)) ?? ""
            pending = OBDParsers.extractDTCs(from: r07, prefix: "47", isCan: isCan, protocol: protoName)
            let r0A = (try? await sendCommand("0A", timeout: 2.0)) ?? ""
            permanent = OBDParsers.extractDTCs(from: r0A, prefix: "4A", isCan: isCan, protocol: protoName)

            if supportedPids.isEmpty || supportedPids.contains("0131") {
                let r31 = try await sendCommand("0131", timeout: 1.5)
                (distSinceClear, distEcu, distByEcu) = decodeMultiEcuCounter(
                    OBDParsers.parseEcuResponses(r31, prefix: "4131", protocol: protoName),
                    twoByte: true
                )
            }
            if supportedPids.isEmpty || supportedPids.contains("0130") {
                let r30 = try await sendCommand("0130", timeout: 1.5)
                (warmupsSinceClear, warmupsEcu, warmupsByEcu) = decodeMultiEcuCounter(
                    OBDParsers.parseEcuResponses(r30, prefix: "4130", protocol: protoName),
                    twoByte: false
                )
            }

            freezeFrame = await readFreezeFrame()
        } catch {
            if headersOn { _ = await transport?.setHeadersMode(false) }
            throw error
        }
        if headersOn { _ = await transport?.setHeadersMode(false) }

        if let d = distSinceClear {
            cachedDistSinceClear = d; cachedDistEcu = distEcu; cachedDistByEcu = distByEcu
        }
        if let w = warmupsSinceClear {
            cachedWarmups = w; cachedWarmupsEcu = warmupsEcu; cachedWarmupsByEcu = warmupsByEcu
        }

        return [
            "captured_at": Date().timeIntervalSince1970,
            "mil_on": milOn, "dtc_count": dtcCount,
            "dtcs": dtcs, "pending_dtcs": pending, "permanent_dtcs": permanent,
            "dist_since_clear_km": distSinceClear ?? NSNull(),
            "dist_since_clear_ecu": distEcu ?? NSNull(),
            "dist_since_clear_by_ecu": distByEcu,
            "warmups_since_clear": warmupsSinceClear ?? NSNull(),
            "warmups_since_clear_ecu": warmupsEcu ?? NSNull(),
            "warmups_since_clear_by_ecu": warmupsByEcu,
            "freeze_frame": freezeFrame, "monitors": monitors, "raw": r03,
        ]
    }

    private func decodeMultiEcuCounter(_ resps: [EcuResponse], twoByte: Bool) -> (Int?, String?, [String: Int]) {
        let minLen = twoByte ? 2 : 1
        var byEcu: [String: Int] = [:]
        if resps.contains(where: { $0.ecuId != nil }) {
            for r in resps where r.ecuId != nil && r.payload.count >= minLen {
                byEcu[r.ecuId!] = twoByte ? (r.payload[0] * 256 + r.payload[1]) : r.payload[0]
            }
            if byEcu.count > 1 { isMultiEcu = true }
            if let (eid, val) = OBDParsers.selectPrimaryEcu(byEcu) { return (val, eid, byEcu) }
            return (nil, nil, byEcu)
        }
        guard let first = resps.first, first.payload.count >= minLen else { return (nil, nil, [:]) }
        return (twoByte ? (first.payload[0] * 256 + first.payload[1]) : first.payload[0], nil, [:])
    }

    private func readFreezeFrame() async -> [String: Any] {
        guard let r0202 = try? await sendCommand("020200", timeout: 1.5),
              let b0202 = OBDParsers.parseHexBytes(r0202, prefix: "420200", protocol: protoName),
              b0202.count >= 2,
              let code = OBDParsers.decodeDTC(b0202[0], b0202[1]) else { return [:] }
        var ff: [String: Any] = ["dtc": code]

        var supportedFF: Set<String> = []
        if let r0200 = try? await sendCommand("020000", timeout: 1.5),
           let b0200 = OBDParsers.parseHexBytes(r0200, prefix: "420000", protocol: protoName),
           b0200.count >= 4 {
            let mask = (UInt32(b0200[0]) << 24) | (UInt32(b0200[1]) << 16) | (UInt32(b0200[2]) << 8) | UInt32(b0200[3])
            for i in 0..<32 where (mask & (1 << (31 - i))) != 0 {
                supportedFF.insert(String(format: "02%02X00", i + 1))
            }
        }

        let ffPids: [(String, String, String)] = [
            ("020300", "420300", "fuel_status"), ("020C00", "420C00", "rpm"),
            ("020D00", "420D00", "speed"), ("020500", "420500", "coolant_temp"),
            ("020400", "420400", "engine_load"), ("020B00", "420B00", "map_kpa"),
            ("020F00", "420F00", "intake_temp"), ("021000", "421000", "maf_gps"),
            ("021100", "421100", "throttle"), ("022300", "422300", "rail_pressure_kpa"),
            ("024200", "424200", "ctrl_mod_v"), ("020600", "420600", "stft"), ("020700", "420700", "ltft"),
        ]
        for (cmd, prefix, key) in ffPids {
            if !supportedFF.isEmpty,
               let pidNum = Int(cmd.dropFirst(2).prefix(2), radix: 16),
               pidNum <= 0x20, !supportedFF.contains(cmd) { continue }
            if let raw = try? await sendCommand(cmd, timeout: 1.2),
               let data = OBDParsers.parseHexBytes(raw, prefix: prefix, protocol: protoName),
               let val = OBDParsers.decodePIDValue(key, bytes: data) {
                ff[key] = val
            }
        }
        return ff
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

        let headersOn = (mode != "sim") ? await (transport?.setHeadersMode(true) ?? false) : false
        do {
            for base in [0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0, 0xE0] {
                let cmd = String(format: "06%02X", base)
                let prefix = String(format: "46%02X", base)
                var matched = false
                var anyMore = false
                let maxAttempts = (base == 0x00) ? 2 : 1
                for attempt in 0..<maxAttempts {
                    guard let resp = try? await sendCommand(cmd, timeout: 2.5) else { break }
                    if let neg = OBDParsers.parseHexBytes(resp, prefix: "7F06", protocol: protoName), let code = neg.first {
                        nrc = String(format: "0x%02X", code)
                        break
                    }
                    for r in OBDParsers.parseEcuResponses(resp, prefix: prefix, protocol: protoName) where r.payload.count >= 4 {
                        matched = true
                        let d = r.payload
                        let mask = (UInt32(d[0]) << 24) | (UInt32(d[1]) << 16) | (UInt32(d[2]) << 8) | UInt32(d[3])
                        for i in 0..<32 where (mask & (1 << (31 - i))) != 0 {
                            let mid = base + i + 1
                            if mid % 0x20 != 0 && !supportedMids.contains(mid) { supportedMids.append(mid) }
                        }
                        if (mask & 1) != 0 { anyMore = true }
                    }
                    if matched || nrc != nil || attempt + 1 >= maxAttempts { break }
                    try? await Task.sleep(nanoseconds: 100_000_000)
                }
                if nrc != nil || !matched || !anyMore { break }
            }

            if supportedMids.isEmpty {
                if headersOn { _ = await transport?.setHeadersMode(false) }
                return [
                    "protocol_mode": isCan ? "can" : "legacy_non_can",
                    "status": "unsupported", "nrc": nrc ?? NSNull(),
                    "supported_mids": [], "queried_mids": [], "truncated": false,
                    "tests": [], "parse_errors": [],
                ]
            }

            for mid in supportedMids {
                let cmd = String(format: "06%02X", mid)
                let prefix = String(format: "46%02X", mid)
                guard let resp = try? await sendCommand(cmd, timeout: 2.2) else { continue }
                for r in OBDParsers.parseEcuResponses(resp, prefix: prefix, protocol: protoName) {
                    if isCan {
                        let (recTests, recErrs) = OBDParsers.parseMode06CanPayload(mid: mid, payload: r.payload, ecuId: r.ecuId)
                        tests.append(contentsOf: recTests)
                        parseErrors.append(contentsOf: recErrs)
                    } else {
                        tests.append(contentsOf: OBDParsers.parseMode06LegacyPayload(tid: mid, payload: r.payload, ecuId: r.ecuId))
                    }
                }
            }
        }
        if headersOn { _ = await transport?.setHeadersMode(false) }

        return [
            "protocol_mode": isCan ? "can" : "legacy_non_can",
            "status": "ok", "nrc": NSNull(),
            "supported_mids": supportedMids.map { String(format: "0x%02X", $0) },
            "queried_mids": supportedMids.map { String(format: "0x%02X", $0) },
            "truncated": false, "tests": tests, "parse_errors": parseErrors,
        ]
    }
}
