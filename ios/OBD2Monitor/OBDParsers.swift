import Foundation

struct EcuResponse {
    let ecuId: String?
    let payload: [Int]
    let rawHex: String
}

enum OBDParsers {
    private static let fuelTypeMap: [Int: String] = [
        1: "Petrol", 2: "Methanol", 3: "Ethanol", 4: "Diesel", 5: "LPG", 6: "CNG",
        7: "Propane", 8: "Electric", 9: "Bifuel Petrol", 10: "Bifuel Methanol",
        11: "Bifuel Ethanol", 12: "Bifuel LPG", 13: "Bifuel CNG", 14: "Bifuel Propane",
        15: "Bifuel Electric", 16: "Bifuel Gas/Elec", 17: "Hybrid Petrol",
        18: "Hybrid Ethanol", 19: "Hybrid Diesel", 20: "Hybrid Electric",
        21: "Hybrid Comb", 22: "Hybrid Regen", 23: "Bifuel Diesel",
    ]

    // Verified subset of ISO 15031-5 / SAE J1979 Annex E (Table E.1) UASIDs:
    // (signed, scale, offset, unit). 0x00 and 0xFF are reserved; unverified entries stay raw-only.
    static let mode06UasidTable: [Int: (signed: Bool, scale: Double, offset: Double, unit: String)] = [
        0x01: (false, 1.0, 0.0, "count"),
        0x02: (false, 0.1, 0.0, "count"),
        0x0A: (false, 0.122, 0.0, "mV"),
        0x0B: (false, 0.001, 0.0, "V"),
        0x0E: (false, 0.001, 0.0, "A"),
        0x10: (false, 1.0, 0.0, "ms"),
        0x16: (false, 0.1, -40.0, "°C"),
        0x20: (false, 0.00390625, 0.0, "ratio"),
        0x24: (false, 1.0, 0.0, "count"),
        0x3A: (false, 0.001, 0.0, "g"),
        0x81: (true, 1.0, 0.0, "count"),
        0x83: (true, 0.01, 0.0, "count"),
        0x85: (true, 0.0000305, 0.0, "count"),
        0x9C: (true, 0.01, 0.0, "°"),
        0xFE: (true, 0.25, 0.0, "Pa"),
    ]

    private static func toS16(_ u16: Int) -> Int {
        u16 >= 0x8000 ? u16 - 0x10000 : u16
    }

    private static func isPadOnly(_ data: [Int]) -> Bool {
        data.allSatisfy { $0 == 0x00 || $0 == 0xFF || $0 == 0xAA || $0 == 0x55 }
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

    static func parseCanIsotpLine(_ lineUp: String) -> (String, String)? {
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

    static func parseLegacyHeaderLine(_ lineUp: String) -> (String, String, Bool)? {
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

    static func parseMultiEcuHexBytes(_ raw: String, prefix: String, protocol proto: String = "") -> [[Int]] {
        parseEcuResponses(raw, prefix: prefix, protocol: proto).map(\.payload)
    }

    static func parseHexBytes(_ raw: String, prefix: String, protocol proto: String = "") -> [Int]? {
        let resps = parseEcuResponses(raw, prefix: prefix, protocol: proto)
        guard !resps.isEmpty else { return nil }
        if resps.contains(where: { $0.ecuId != nil }) {
            var byEcu: [String: [Int]] = [:]
            for r in resps where r.ecuId != nil { byEcu[r.ecuId!] = r.payload }
            return selectPrimaryEcu(byEcu)?.1
        }
        return resps[0].payload
    }

    static func decodeDTC(_ b1: Int, _ b2: Int) -> String? {
        if b1 == 0 && b2 == 0 { return nil }
        let prefixes = ["P", "C", "B", "U"]
        return "\(prefixes[(b1 >> 6) & 3])\((b1 >> 4) & 3)" + String(format: "%X%02X", b1 & 0x0F, b2)
    }

    static func extractDTCs(from raw: String, prefix: String, isCan: Bool? = nil, protocol proto: String = "") -> [String] {
        var out: [String] = []
        for bytes in parseMultiEcuHexBytes(raw, prefix: prefix, protocol: proto) {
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
                if let code = decodeDTC(bytes[i], bytes[i + 1]), !out.contains(code) {
                    out.append(code)
                }
                i += 2
            }
        }
        return out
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

    static func decodePIDValue(_ key: String, bytes b: [Int]) -> Any? {
        guard !b.isEmpty else { return nil }
        if key == "fuel_type" {
            return fuelTypeMap[b[0]]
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

    static func applyDecodedPid(_ item: PIDCatalogItem, bytes data: [Int], to metrics: inout [String: Any]) {
        if let val = decodePIDValue(item.key, bytes: data) {
            metrics[item.key] = val
        }
        if (item.key == "o2_b1s1" || item.key == "o2_b1s2") && data.count >= 2 && data[1] != 0xFF {
            metrics["\(item.key)_stft"] = round((Double(data[1] - 128) * 100.0 / 128.0) * 10) / 10
        }
        if item.pid == "0124" && data.count >= 4 {
            metrics["o2_b1s1_wb_v"] = round((Double((data[2] * 256) + data[3]) * 8.0 / 65536.0) * 1000) / 1000
        } else if item.pid == "0134" && data.count >= 4 {
            metrics["o2_b1s1_wb_ma"] = round(((Double((data[2] * 256) + data[3]) / 256.0) - 128.0) * 100) / 100
        }
    }

    static func parseMultiPid(dataBytes: [Int], pids: [PIDCatalogItem]) -> [String: Any] {
        var out: [String: Any] = [:]
        var pidMap: [Int: PIDCatalogItem] = [:]
        for item in pids {
            if let pidByte = Int(item.pid.dropFirst(2), radix: 16) {
                pidMap[pidByte] = item
            }
        }
        var idx = 0
        while idx < dataBytes.count {
            let pidByte = dataBytes[idx]
            idx += 1
            guard let item = pidMap[pidByte] else { break }
            if idx + item.nBytes > dataBytes.count { break }
            let slice = Array(dataBytes[idx..<(idx + item.nBytes)])
            applyDecodedPid(item, bytes: slice, to: &out)
            idx += item.nBytes
        }
        return out
    }

    static func decodePID(_ key: String, bytes b: [Int]) -> Double? {
        guard !b.isEmpty else { return nil }
        switch key {
        case "rpm": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 4.0) * 10) / 10 : nil
        case "speed", "map_kpa", "baro_kpa", "warmups_since_clear": return Double(b[0])
        case "run_time_s", "mil_dist_km", "dist_since_clear_km": return b.count >= 2 ? Double(b[0] * 256 + b[1]) : nil
        case "coolant_temp", "intake_temp", "ambient_temp", "oil_temp": return Double(b[0] - 40)
        case "throttle", "accel_pedal", "engine_load", "fuel_level_pct", "rel_throttle_pct": return round((Double(b[0]) * 100.0 / 255.0) * 10) / 10
        case "abs_load_pct": return b.count >= 2 ? round((Double((b[0] * 256) + b[1]) * 100.0 / 255.0) * 10) / 10 : nil
        case "timing_adv": return round(((Double(b[0]) / 2.0) - 64.0) * 10) / 10
        case "stft", "ltft": return round((Double(b[0] - 128) * 100.0 / 128.0) * 10) / 10
        case "o2_b1s1", "o2_b1s2": return round((Double(b[0]) / 200.0) * 1000) / 1000
        case "maf_gps": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 100.0) * 100) / 100 : nil
        case "rail_pressure_kpa": return b.count >= 2 ? Double(b[0] * 256 + b[1]) * 10.0 : nil
        case "cat_temp_b1s1": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 10.0 - 40.0) * 10) / 10 : nil
        case "equiv_ratio", "o2_b1s1_wb_lambda": return b.count >= 2 ? round((Double((b[0] * 256) + b[1]) * 2.0 / 65536.0) * 1000) / 1000 : nil
        case "ctrl_mod_v": return b.count >= 2 ? round((Double(b[0] * 256 + b[1]) / 1000.0) * 1000) / 1000 : nil
        default: return nil
        }
    }
}
