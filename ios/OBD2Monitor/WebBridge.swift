import Foundation
import UIKit
import WebKit

@MainActor
final class WebBridge: NSObject, WKScriptMessageHandler {
    static let shared = WebBridge()

    private let session = ELM327Session()
    private let sessionStore = SessionStore()
    private var activeSessionId: Int64?
    private weak var webView: WKWebView?
    private var pollTask: Task<Void, Never>?
    private var isCommandRunning = false
    private var shouldResumePolling = false
    private var commandWaiters: [CheckedContinuation<Void, Never>] = []
    private var lastMilOn: Bool?
    private var lastDtcCount: Int?
    private(set) var latestMetrics: [String: Any] = [:]
    private(set) var latestDtcData: [String: Any]?
    var onThemeChange: ((Bool) -> Void)?
    var onCarPlayUpdate: (() -> Void)?

    override init() {
        super.init()
        session.ble.onUnexpectedDisconnect = { [weak self] msg in
            Task { @MainActor [weak self] in
                guard let self else { return }
                await self.withCommandLock {
                    self.shouldResumePolling = false
                    await self.stopPollingAndWait()
                    self.closeActiveSession(status: "interrupted")
                    self.session.disconnect()
                    self.latestMetrics = [:]
                }
                self.pushJS(payload: ["type": "error", "message": msg, "status": self.session.statusDict()])
                self.onCarPlayUpdate?()
            }
        }
    }

    var isConnected: Bool { session.isConnected }
    var currentStatusDict: [String: Any] { session.statusDict() }
    var activeProfile: VehicleProfile { session.activeProfile() }

    func carPlayScanDTCs() async -> [String: Any]? {
        guard session.isConnected else { return nil }
        do {
            let res = try await withPollingPaused {
                try await session.readDTCs()
            }
            latestDtcData = res
            if let m = res["mil_on"] as? Bool { lastMilOn = m }
            if let c = res["dtc_count"] as? Int { lastDtcCount = c }
            pushJS(payload: ["type": "dtcs", "data": res])
            onCarPlayUpdate?()
            return res
        } catch {
            return nil
        }
    }

    func carPlayResetTrip() {
        session.resetTrip()
        onCarPlayUpdate?()
    }

    func carPlayDisconnect() async {
        await withCommandLock {
            shouldResumePolling = false
            await stopPollingAndWait()
            closeActiveSession(status: "completed")
            lastMilOn = nil
            lastDtcCount = nil
            latestMetrics = [:]
            latestDtcData = nil
            session.disconnect()
        }
        pushJS(payload: ["type": "status", "status": session.statusDict()])
        onCarPlayUpdate?()
    }

    func disconnect() {
        shouldResumePolling = false
        stopPolling()
        closeActiveSession(status: "completed")
        session.disconnect()
    }

    func attach(to webView: WKWebView) {
        self.webView = webView
    }

    static var bridgeScript: String {
        """
        (function() {
          const pending = new Map();
          let reqId = 1;
          window.__obdResolve = function(id, status, data) {
            const p = pending.get(id);
            if (!p) return;
            pending.delete(id);
            p.resolve({
              ok: status >= 200 && status < 300,
              status: status,
              json: async () => data,
              text: async () => JSON.stringify(data),
            });
          };

          const origFetch = window.fetch.bind(window);
          window.fetch = function(input, init) {
            const url = typeof input === 'string' ? input : input.url;
            if (url && url.startsWith('/api/')) {
              return new Promise((resolve, reject) => {
                const id = reqId++;
                pending.set(id, { resolve, reject });
                let body = {};
                if (init && init.body) {
                  try {
                    Object.assign(body, JSON.parse(init.body));
                  } catch (e) {
                    pending.delete(id);
                    reject(e);
                    return;
                  }
                }
                window.webkit.messageHandlers.obdBridge.postMessage({
                  id,
                  method: (init && init.method) || 'GET',
                  path: url,
                  body
                });
              });
            }
            return origFetch(input, init);
          };

          const wsListeners = new Set();
          window.__obdPush = function(payload) {
            const ev = { data: JSON.stringify(payload) };
            wsListeners.forEach(fn => { try { fn(ev); } catch (_) {} });
          };
          window.WebSocket = function() {
            const sock = {
              onmessage: null,
              onclose: null,
              close: () => { if (sock.onmessage) wsListeners.delete(sock.onmessage); }
            };
            Object.defineProperty(sock, 'onmessage', {
              set(fn) {
                if (this._fn) wsListeners.delete(this._fn);
                this._fn = fn;
                if (fn) wsListeners.add(fn);
              },
              get() { return this._fn; }
            });
            return sock;
          };
        })();
        """
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let dict = message.body as? [String: Any],
              let id = dict["id"] as? Int,
              let path = dict["path"] as? String else { return }
        let method = (dict["method"] as? String ?? "GET").uppercased()
        let body = dict["body"] as? [String: Any] ?? [:]

        Task { @MainActor in
            await handleRequest(id: id, method: method, path: path, body: body)
        }
    }

    @MainActor
    private func handleRequest(id: Int, method: String, path: String, body: [String: Any]) async {
        let basePath = path.components(separatedBy: "?").first ?? path

        switch basePath {
        case "/api/vehicles":
            let profilesDict = ELM327Session.profiles.mapValues { $0.toDictionary() }
            let pidsArr = ELM327Session.pidCatalog.map { ["pid": $0.pid, "key": $0.key, "label": $0.label, "unit": $0.unit] }
            resolveJS(id: id, status: 200, data: ["profiles": profilesDict, "pids": pidsArr])

        case "/api/devices":
            let (devs, err) = await session.ble.scanDevices(timeout: 3.0)
            let bleArr = devs.map { d -> [String: Any] in
                var item: [String: Any] = ["mode": d.mode, "address": d.address, "name": d.name, "likely_obd": d.likely_obd]
                if let r = d.rssi { item["rssi"] = r }
                return item
            }
            var res: [String: Any] = ["serial": [], "ble": bleArr]
            if let err { res["ble_error"] = err }
            resolveJS(id: id, status: 200, data: res)

        case "/api/connect":
            let mode = body["mode"] as? String ?? "ble"
            let address = body["address"] as? String ?? ""
            let vehicle = body["vehicle"] as? String ?? "i20_turbo_dct"
            let customProfile = body["custom_profile"] as? [String: Any]
            do {
                let st = try await withCommandLock {
                    shouldResumePolling = false
                    await stopPollingAndWait()
                    closeActiveSession(status: "completed")
                    lastMilOn = nil
                    lastDtcCount = nil
                    let status = try await session.connect(
                        mode: mode,
                        address: address,
                        vehicle: vehicle,
                        customProfile: customProfile
                    )
                    let vehicleName = session.statusDict()["vehicle_name"] as? String ?? vehicle
                    activeSessionId = sessionStore.startSession(
                        mode: session.mode,
                        address: session.address,
                        vehicle: session.vehicle,
                        vehicleName: vehicleName,
                        elmVersion: session.elmVersion,
                        protocolName: session.protoName,
                        supportedPids: session.supportedPids.sorted()
                    )
                    startPolling()
                    onCarPlayUpdate?()
                    return status
                }
                resolveJS(id: id, status: 200, data: st)
            } catch {
                resolveJS(id: id, status: 400, data: ["detail": error.localizedDescription])
            }

        case "/api/disconnect":
            await withCommandLock {
                shouldResumePolling = false
                await stopPollingAndWait()
                closeActiveSession(status: "completed")
                lastMilOn = nil
                lastDtcCount = nil
                latestMetrics = [:]
                latestDtcData = nil
                session.disconnect()
            }
            onCarPlayUpdate?()
            resolveJS(id: id, status: 200, data: session.statusDict())

        case "/api/dtcs":
            do {
                let res = try await withPollingPaused {
                    try await session.readDTCs()
                }
                latestDtcData = res
                if let m = res["mil_on"] as? Bool { lastMilOn = m }
                if let c = res["dtc_count"] as? Int { lastDtcCount = c }
                onCarPlayUpdate?()
                resolveJS(id: id, status: 200, data: res)
            } catch {
                resolveJS(id: id, status: 400, data: ["detail": error.localizedDescription])
            }

        case "/api/dtcs/clear":
            do {
                let raw = try await withPollingPaused {
                    try await session.sendCommand("04", timeout: 3.0)
                }
                lastMilOn = false
                lastDtcCount = 0
                resolveJS(id: id, status: 200, data: ["cleared": true, "raw": raw])
            } catch {
                resolveJS(id: id, status: 400, data: ["detail": error.localizedDescription])
            }

        case "/api/mode06":
            do {
                let res = try await withPollingPaused {
                    try await session.readMode06()
                }
                resolveJS(id: id, status: 200, data: res)
            } catch {
                resolveJS(id: id, status: 400, data: ["detail": error.localizedDescription])
            }

        case "/api/raw":
            let cmd = (body["cmd"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines).uppercased()
            let safeAT: Set<String> = ["ATRV", "ATDP", "ATDPN", "ATI", "AT@1", "AT@2"]
            let isSafeHex = cmd.range(of: #"^(03|07|0A|(01|02|03|06|07|09|0A|21|22)[0-9A-F]{2,8})$"#, options: .regularExpression) != nil
            guard safeAT.contains(cmd) || isSafeHex else {
                resolveJS(id: id, status: 400, data: ["detail": "Console is strict read-only (allowed: 01/02/03/06/07/09/0A/21/22 or ATRV/ATDP/ATI)."])
                return
            }
            let t0 = Date()
            do {
                let raw = try await withPollingPaused {
                    try await session.sendCommand(cmd, timeout: 3.0)
                }
                resolveJS(id: id, status: 200, data: [
                    "cmd": cmd,
                    "response": raw,
                    "ms": round(Date().timeIntervalSince(t0) * 10000) / 10,
                ])
            } catch {
                resolveJS(id: id, status: 400, data: ["detail": error.localizedDescription])
            }

        case "/api/status":
            resolveJS(id: id, status: 200, data: session.statusDict())

        case "/api/fuel_config":
            guard !(body["petrol_price_inr"] is Bool),
                  let num = body["petrol_price_inr"] as? NSNumber else {
                resolveJS(id: id, status: 400, data: ["detail": "petrol_price_inr must be a positive number"])
                return
            }
            let p = num.doubleValue
            guard p.isFinite && p > 0 else {
                resolveJS(id: id, status: 400, data: ["detail": "petrol_price_inr must be greater than 0"])
                return
            }
            session.petrolPriceInr = max(1.0, p)
            resolveJS(id: id, status: 200, data: ["petrol_price_inr": session.petrolPriceInr])

        case "/api/trip/reset":
            session.resetTrip()
            resolveJS(id: id, status: 200, data: ["reset": true])

        case "/api/share":
            let text = body["text"] as? String ?? ""
            presentShareSheet(text: text)
            resolveJS(id: id, status: 200, data: ["shared": true])

        case "/api/theme":
            let theme = body["theme"] as? String ?? "amoled"
            let isDark = (theme != "light")
            UserDefaults.standard.set(isDark, forKey: "obd2_is_dark_theme")
            onThemeChange?(isDark)
            resolveJS(id: id, status: 200, data: ["theme": isDark ? "amoled" : "light"])

        case "/api/sessions" where method == "GET":
            resolveJS(id: id, status: 200, data: ["sessions": sessionStore.listSessions()])

        default:
            let comps = basePath.split(separator: "/", omittingEmptySubsequences: true)
            if comps.count == 4, comps[0] == "api", comps[1] == "sessions", comps[3] == "export",
               let sessionId = Int64(comps[2]), method == "GET" {
                guard let exported = sessionStore.exportSessionCSV(sessionId: sessionId) else {
                    resolveJS(id: id, status: 404, data: ["detail": "Session not found"])
                    return
                }
                let fileURL = FileManager.default.temporaryDirectory.appendingPathComponent(exported.filename)
                do {
                    try exported.csv.write(to: fileURL, atomically: true, encoding: .utf8)
                    presentShareItems([fileURL], cleanupURL: fileURL)
                    resolveJS(id: id, status: 200, data: ["shared": true, "filename": exported.filename])
                } catch {
                    resolveJS(id: id, status: 500, data: ["detail": error.localizedDescription])
                }
                return
            }
            if comps.count == 3, comps[0] == "api", comps[1] == "sessions",
               let sessionId = Int64(comps[2]), method == "DELETE" {
                switch sessionStore.deleteSession(sessionId: sessionId) {
                case "not_found":
                    resolveJS(id: id, status: 404, data: ["detail": "Session not found"])
                case "recording":
                    resolveJS(id: id, status: 409, data: ["detail": "Cannot delete an active recording session"])
                default:
                    resolveJS(id: id, status: 200, data: ["deleted": true, "id": sessionId])
                }
                return
            }
            resolveJS(id: id, status: 404, data: ["detail": "Not found: \(path)"])
        }
    }

    private func closeActiveSession(status: String) {
        if let sid = activeSessionId {
            sessionStore.endSession(sessionId: sid, status: status)
            activeSessionId = nil
        }
    }

    @MainActor
    private func presentShareSheet(text: String) {
        presentShareItems([text])
    }

    @MainActor
    private func presentShareItems(_ items: [Any], cleanupURL: URL? = nil) {
        guard let scene = UIApplication.shared.connectedScenes.first as? UIWindowScene,
              let root = scene.windows.first(where: { $0.isKeyWindow })?.rootViewController else {
            if let cleanupURL { try? FileManager.default.removeItem(at: cleanupURL) }
            return
        }
        let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
        if let cleanupURL {
            vc.completionWithItemsHandler = { _, _, _, _ in
                try? FileManager.default.removeItem(at: cleanupURL)
            }
        }
        if let pop = vc.popoverPresentationController {
            pop.sourceView = root.view
            pop.sourceRect = CGRect(x: root.view.bounds.midX, y: 80, width: 0, height: 0)
        }
        root.present(vc, animated: true)
    }

    private func withCommandLock<T>(_ work: () async throws -> T) async rethrows -> T {
        if isCommandRunning {
            await withCheckedContinuation { (cont: CheckedContinuation<Void, Never>) in
                commandWaiters.append(cont)
            }
        } else {
            isCommandRunning = true
        }
        defer {
            if !commandWaiters.isEmpty {
                let next = commandWaiters.removeFirst()
                next.resume()
            } else {
                isCommandRunning = false
                if shouldResumePolling && session.isConnected {
                    shouldResumePolling = false
                    startPolling()
                } else {
                    shouldResumePolling = false
                }
            }
        }
        return try await work()
    }

    private func withPollingPaused<T>(_ work: () async throws -> T) async rethrows -> T {
        try await withCommandLock {
            if pollTask != nil {
                shouldResumePolling = true
                await stopPollingAndWait()
            }
            return try await work()
        }
    }

    private func startPolling() {
        stopPolling()
        UIApplication.shared.isIdleTimerDisabled = true
        pollTask = Task { @MainActor in
            var tick = 0
            var lastT = Date()
            while session.isConnected && !Task.isCancelled {
                do {
                    var m = try await session.pollLive(fastOnly: (tick % 6) != 0, includeSlow: (tick % 60) == 0)
                    let now = Date()
                    let dt = max(0.001, now.timeIntervalSince(lastT))
                    lastT = now
                    m["hz"] = round((1.0 / dt) * 10) / 10
                    latestMetrics = m
                    if let sid = activeSessionId {
                        sessionStore.recordSample(sessionId: sid, metrics: m)
                    }
                    pushJS(payload: ["type": "telemetry", "status": session.statusDict(), "metrics": m])
                    onCarPlayUpdate?()

                    if (tick == 5 || (tick > 0 && tick % 60 == 0)) && !Task.isCancelled {
                        if let st = try? await session.readMilStatus() {
                            let changed = (lastMilOn != st.milOn || lastDtcCount != st.dtcCount)
                            lastMilOn = st.milOn
                            lastDtcCount = st.dtcCount
                            if changed, let dtcData = try? await session.readDTCs() {
                                latestDtcData = dtcData
                                pushJS(payload: ["type": "dtcs", "data": dtcData])
                                onCarPlayUpdate?()
                            }
                        }
                    }

                    tick += 1
                } catch is CancellationError {
                    break
                } catch {
                    session.lastError = error.localizedDescription
                    pushJS(payload: ["type": "error", "message": error.localizedDescription, "status": session.statusDict()])
                    if !session.isConnected || Task.isCancelled {
                        break
                    }
                    try? await Task.sleep(nanoseconds: 500_000_000)
                }
                try? await Task.sleep(nanoseconds: 10_000_000)
            }
        }
    }

    private func stopPolling() {
        UIApplication.shared.isIdleTimerDisabled = false
        pollTask?.cancel()
        pollTask = nil
    }

    private func stopPollingAndWait() async {
        UIApplication.shared.isIdleTimerDisabled = false
        if let active = pollTask {
            pollTask = nil
            active.cancel()
            await active.value
        }
    }

    private func resolveJS(id: Int, status: Int, data: Any) {
        guard let jsonData = try? JSONSerialization.data(withJSONObject: data),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.__obdResolve(\(id), \(status), \(jsonStr));")
    }

    private func pushJS(payload: Any) {
        guard let jsonData = try? JSONSerialization.data(withJSONObject: payload),
              let jsonStr = String(data: jsonData, encoding: .utf8) else { return }
        webView?.evaluateJavaScript("window.__obdPush(\(jsonStr));")
    }
}
