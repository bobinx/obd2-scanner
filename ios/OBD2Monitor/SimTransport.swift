import Foundation

@MainActor
final class SimTransport: OBDTransport {
    var onUnexpectedDisconnect: ((String) -> Void)?
    private var simStart = Date()
    private let profileProvider: () -> VehicleProfile

    init(profileProvider: @escaping () -> VehicleProfile) {
        self.profileProvider = profileProvider
    }

    func connect(address: String, timeout: TimeInterval = 12.0) async throws {
        simStart = Date()
    }

    func disconnect() {}

    func sendCommand(_ cmd: String, timeout: TimeInterval = 2.0) async throws -> String {
        try await Task.sleep(nanoseconds: 12_000_000)
        return simResponse(for: cmd)
    }

    private func simResponse(for cmd: String) -> String {
        let c = cmd.trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
        let t = Date().timeIntervalSince(simStart)
        let isTurbo = profileProvider().has_turbo
        if c == "ATZ" { return "ELM327 v2.2" }
        if c.hasPrefix("AT") && c != "ATRV" && c != "ATDP" { return "OK" }
        if c == "ATDP" { return "ISO 15765-4 (CAN 11/500)" }
        if c == "ATRV" { return String(format: "%.1fV", 14.2 + 0.1 * sin(t * 0.7)) }
        if c == "0100" { return isTurbo ? "4100BE3F9803" : "4100BE3E9801" }
        if c == "0120" { return isTurbo ? "4120B003A011" : "412080018001" }
        if c == "012F" { return "412FA6" }
        if c == "0140" { return isTurbo ? "41406C800011" : "414040000000" }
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
        case "0124":
            let eq = pedal > 65 ? 0.94 : 1.0
            let ab = Int(eq * 65536.0 / 2.0)
            let cd = Int((3.3 + (eq - 1.0) * 4.0) * 65536.0 / 8.0)
            return isTurbo ? String(format: "4124%02X%02X%02X%02X", (ab >> 8) & 0xFF, ab & 0xFF, (cd >> 8) & 0xFF, cd & 0xFF) : "NO DATA"
        case "0134":
            let eq = pedal > 65 ? 0.94 : 1.0
            let ab = Int(eq * 65536.0 / 2.0)
            let cd = Int(((eq - 1.0) * 1.5 + 128.0) * 256.0)
            return isTurbo ? String(format: "4134%02X%02X%02X%02X", (ab >> 8) & 0xFF, ab & 0xFF, (cd >> 8) & 0xFF, cd & 0xFF) : "NO DATA"
        case "0143":
            let v = Int(min(180.0, 20.0 + pedal * 1.4) * 255.0 / 100.0)
            return isTurbo ? String(format: "4143%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "0144":
            let eq = pedal > 65 ? 0.94 : 1.0
            let v = Int(eq * 65536.0 / 2.0)
            return isTurbo ? String(format: "4144%02X%02X", (v >> 8) & 0xFF, v & 0xFF) : "NO DATA"
        case "0145":
            return isTurbo ? String(format: "4145%02X", Int(max(0.0, pedal - 5.0) * 255.0 / 100.0) & 0xFF) : "NO DATA"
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
