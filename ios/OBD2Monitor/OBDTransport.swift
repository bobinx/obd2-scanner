import Foundation

@MainActor
protocol OBDTransport: AnyObject {
    var onUnexpectedDisconnect: ((String) -> Void)? { get set }
    func connect(address: String, timeout: TimeInterval) async throws
    func disconnect()
    func sendCommand(_ cmd: String, timeout: TimeInterval) async throws -> String
}

extension OBDTransport {
    func setHeadersMode(_ enabled: Bool) async -> Bool {
        let r1 = (try? await sendCommand(enabled ? "ATH1" : "ATH0", timeout: 1.0)) ?? "ERROR"
        let r2 = (try? await sendCommand(enabled ? "ATS1" : "ATS0", timeout: 1.0)) ?? "ERROR"
        let ok1 = !r1.uppercased().contains("ERROR") && !r1.contains("?")
        let ok2 = !r2.uppercased().contains("ERROR") && !r2.contains("?")
        return ok1 && ok2
    }
}
