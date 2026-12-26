import CarPlay
import UIKit

@MainActor
final class CarPlaySceneDelegate: UIResponder, CPTemplateApplicationSceneDelegate {
    private var interfaceController: CPInterfaceController?
    private var isWidescreen = false
    private var lastRenderAt = Date.distantPast
    private var activeOverheatAlerted = false

    private var liveTemplate: CPInformationTemplate?
    private var tripTemplate: CPInformationTemplate?
    private var healthTemplate: CPListTemplate?
    private var garageTemplate: CPListTemplate?
    private var tabBarTemplate: CPTabBarTemplate?

    nonisolated func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didConnect interfaceController: CPInterfaceController
    ) {
        Task { @MainActor in
            self.interfaceController = interfaceController
            let bounds = templateApplicationScene.carWindow.bounds
            let aspect = bounds.height > 0 ? (bounds.width / bounds.height) : 1.6
            self.isWidescreen = bounds.width >= 1000 || aspect >= 2.1

            self.setupTemplates()
            WebBridge.shared.onCarPlayUpdate = { [weak self] in
                self?.scheduleRefresh()
            }
            self.refreshAllTemplates(force: true)
        }
    }

    nonisolated func templateApplicationScene(
        _ templateApplicationScene: CPTemplateApplicationScene,
        didDisconnectInterfaceController interfaceController: CPInterfaceController
    ) {
        Task { @MainActor in
            WebBridge.shared.onCarPlayUpdate = nil
            self.interfaceController = nil
            self.liveTemplate = nil
            self.tripTemplate = nil
            self.healthTemplate = nil
            self.garageTemplate = nil
            self.tabBarTemplate = nil
        }
    }

    private func setupTemplates() {
        let layout: CPInformationTemplateLayout = isWidescreen ? .twoColumn : .leading

        let live = CPInformationTemplate(title: "Live", layout: layout, items: [], actions: [])
        live.tabTitle = "Live"
        live.tabImage = UIImage(systemName: "gauge.with.dots.needle.67percent")

        let trip = CPInformationTemplate(title: "Trip", layout: layout, items: [], actions: [])
        trip.tabTitle = "Trip"
        trip.tabImage = UIImage(systemName: "fuelpump")

        let health = CPListTemplate(title: "Health", sections: [])
        health.tabTitle = "Health"
        health.tabImage = UIImage(systemName: "checkmark.shield")

        let garage = CPListTemplate(title: "Garage", sections: [])
        garage.tabTitle = "Garage"
        garage.tabImage = UIImage(systemName: "car.fill")

        self.liveTemplate = live
        self.tripTemplate = trip
        self.healthTemplate = health
        self.garageTemplate = garage

        let tabBar = CPTabBarTemplate(templates: [live, trip, health, garage])
        self.tabBarTemplate = tabBar
        interfaceController?.setRootTemplate(tabBar, animated: true, completion: nil)
    }

    private func scheduleRefresh() {
        let now = Date()
        if now.timeIntervalSince(lastRenderAt) < 0.45 {
            return
        }
        refreshAllTemplates(force: false)
    }

    private func refreshAllTemplates(force: Bool) {
        guard interfaceController != nil else { return }
        lastRenderAt = Date()

        let bridge = WebBridge.shared
        let connected = bridge.isConnected
        let m = bridge.latestMetrics
        let profile = bridge.activeProfile
        let status = bridge.currentStatusDict
        let dtcs = bridge.latestDtcData

        updateLiveTemplate(connected: connected, m: m, profile: profile)
        updateTripTemplate(connected: connected, m: m)
        updateHealthTemplate(connected: connected, m: m, dtcs: dtcs, profile: profile)
        updateGarageTemplate(connected: connected, status: status, m: m, profile: profile)
        checkThermalAlert(connected: connected, m: m, profile: profile)
    }

    private func num(_ m: [String: Any], _ key: String) -> Double? {
        if let d = m[key] as? Double { return d }
        if let i = m[key] as? Int { return Double(i) }
        return nil
    }

    private func updateLiveTemplate(connected: Bool, m: [String: Any], profile: VehicleProfile) {
        guard let live = liveTemplate else { return }
        guard connected else {
            live.items = [
                CPInformationItem(title: "Status", detail: "Not connected"),
                CPInformationItem(title: "Vehicle", detail: profile.name),
                CPInformationItem(title: "Connect", detail: "Open OBD2 Monitor on iPhone to pair BLE"),
            ]
            live.actions = []
            return
        }

        let rpm = num(m, "rpm").map { "\(Int(round($0))) rpm" } ?? "--"
        let speed = num(m, "speed_kmh").map { "\(Int(round($0))) km/h" } ?? "--"
        let airTitle = profile.has_turbo ? "Boost" : "Intake MAP"
        let airVal: String
        if profile.has_turbo, let b = num(m, "boost_psi") {
            airVal = String(format: "%.1f psi", b)
        } else if let mp = num(m, "map_kpa") {
            airVal = "\(Int(round(mp))) kPa"
        } else {
            airVal = "--"
        }
        let coolant = num(m, "coolant_temp").map { "\(Int(round($0))) °C" } ?? "--"
        let burn = num(m, "fuel_lph").map { String(format: "%.2f L/h", $0) } ?? "--"
        let volt = (num(m, "ctrl_mod_v") ?? num(m, "battery_v")).map { String(format: "%.1f V", $0) } ?? "--"

        var items: [CPInformationItem] = [
            CPInformationItem(title: "Engine RPM", detail: rpm),
            CPInformationItem(title: "Speed", detail: speed),
            CPInformationItem(title: airTitle, detail: airVal),
            CPInformationItem(title: "Coolant", detail: coolant),
            CPInformationItem(title: "Burn Rate", detail: burn),
            CPInformationItem(title: "Battery", detail: volt),
        ]

        // 10.25" widescreen displays 2 columns cleanly; include O2 & Fuel Trims.
        if isWidescreen {
            let o2Str: String
            if let wb = num(m, "o2_b1s1_wb_lambda") {
                o2Str = String(format: "%.3f λ", wb)
            } else if let nb = num(m, "o2_b1s1") {
                o2Str = String(format: "%.3f V", nb)
            } else {
                o2Str = "--"
            }
            let stft = num(m, "stft").map { String(format: "%+.1f%%", $0) } ?? "--"
            let ltft = num(m, "ltft").map { String(format: "%+.1f%%", $0) } ?? "--"
            items.append(CPInformationItem(title: "O2 B1S1", detail: o2Str))
            items.append(CPInformationItem(title: "Trims (S / L)", detail: "\(stft) / \(ltft)"))
        }

        live.items = items
        live.actions = [
            CPTextButton(title: "Read Codes", textStyle: .normal) { _ in
                Task { @MainActor in
                    _ = await WebBridge.shared.carPlayScanDTCs()
                }
            },
        ]
    }

    private func updateTripTemplate(connected: Bool, m: [String: Any]) {
        guard let trip = tripTemplate else { return }
        guard connected else {
            trip.items = [
                CPInformationItem(title: "Trip", detail: "Connect to track fuel & distance"),
            ]
            trip.actions = []
            return
        }

        let eco = num(m, "trip_avg_kml").map { String(format: "%.1f km/L", $0) } ?? "--"
        let inst = num(m, "fuel_kml").map { String(format: "%.1f km/L", $0) } ?? "--"
        let dist = num(m, "trip_km").map { String(format: "%.2f km", $0) } ?? "--"
        let used = num(m, "trip_fuel_l").map { String(format: "%.3f L", $0) } ?? "--"
        let burn = num(m, "fuel_lph").map { String(format: "%.2f L/h", $0) } ?? "--"

        var items: [CPInformationItem] = [
            CPInformationItem(title: "Avg Economy", detail: eco),
            CPInformationItem(title: "Instant", detail: inst),
            CPInformationItem(title: "Distance", detail: dist),
            CPInformationItem(title: "Fuel Used", detail: used),
        ]
        if isWidescreen {
            items.append(CPInformationItem(title: "Burn Rate", detail: burn))
        }
        trip.items = items
        trip.actions = [
            CPTextButton(title: "Reset Trip", textStyle: .normal) { _ in
                WebBridge.shared.carPlayResetTrip()
            },
        ]
    }

    private func updateHealthTemplate(
        connected: Bool,
        m: [String: Any],
        dtcs: [String: Any]?,
        profile: VehicleProfile
    ) {
        guard let health = healthTemplate else { return }
        guard connected else {
            let item = CPListItem(text: "Not connected", detailText: "Connect via iPhone to inspect ECU health")
            health.updateSections([CPListSection(items: [item])])
            return
        }

        let milOn = dtcs?["mil_on"] as? Bool ?? false
        let stored = (dtcs?["dtcs"] as? [String]) ?? []
        let pending = (dtcs?["pending_dtcs"] as? [String]) ?? []
        let dtcDetail: String
        if dtcs == nil {
            dtcDetail = "Tap Read Codes below to scan"
        } else if milOn || !stored.isEmpty || !pending.isEmpty {
            let all = (stored + pending).joined(separator: ", ")
            dtcDetail = "\(milOn ? "MIL ON · " : "")\(all.isEmpty ? "Active fault" : all)"
        } else {
            dtcDetail = "MIL OFF · 0 stored, 0 pending"
        }

        let o2Str: String
        if let wb = num(m, "o2_b1s1_wb_lambda") {
            o2Str = String(format: "B1S1 %.3f λ", wb)
        } else if let nb = num(m, "o2_b1s1") {
            o2Str = String(format: "B1S1 %.3f V", nb)
        } else {
            o2Str = "B1S1 --"
        }
        let catStr = num(m, "cat_temp_b1s1").map { "Cat \(Int(round($0))) °C" } ?? "Cat --"
        let coolant = num(m, "coolant_temp").map { "\(Int(round($0))) °C" } ?? "--"
        let volt = (num(m, "ctrl_mod_v") ?? num(m, "battery_v")).map { String(format: "%.2f V", $0) } ?? "--"

        let statusSection = CPListSection(
            items: [
                CPListItem(text: "Fault Codes (03 / 07 / 0A)", detailText: dtcDetail),
                CPListItem(text: "Emissions & O2", detailText: "\(o2Str) · \(catStr)"),
                CPListItem(text: "Coolant & 12V", detailText: "\(coolant) (max \(Int(round(profile.specs.coolant_max))) °C) · \(volt)"),
            ],
            header: "Status",
            sectionIndexTitle: nil
        )

        let scanItem = CPListItem(text: "Read Codes (Safe Scan)", detailText: "Queries Mode 03 / 07 / 0A / 0101")
        scanItem.handler = { _, completion in
            Task { @MainActor in
                _ = await WebBridge.shared.carPlayScanDTCs()
                completion()
            }
        }
        let actionSection = CPListSection(items: [scanItem], header: "Actions", sectionIndexTitle: nil)
        health.updateSections([statusSection, actionSection])
    }

    private func updateGarageTemplate(
        connected: Bool,
        status: [String: Any],
        m: [String: Any],
        profile: VehicleProfile
    ) {
        guard let garage = garageTemplate else { return }
        let vehicleItem = CPListItem(
            text: profile.name,
            detailText: "\(profile.specs.cylinders)-cyl · \(profile.displacement_l)L · \(profile.specs.aspiration) \(profile.specs.injection)"
        )
        let hz = num(m, "hz").map { String(format: "%.1f Hz", $0) } ?? "--"
        let mode = (status["mode"] as? String ?? "BLE").uppercased()
        let proto = status["protocol"] as? String ?? ""
        let adapterDetail = connected
            ? "Connected · \(mode) · \(hz)\(proto.isEmpty ? "" : " · \(proto)")"
            : "Disconnected (pair BLE adapter on iPhone)"
        let adapterItem = CPListItem(text: "OBD2 Adapter", detailText: adapterDetail)

        var items: [CPListItem] = [vehicleItem, adapterItem]
        if connected {
            let disconnectItem = CPListItem(text: "Disconnect Adapter", detailText: "Stop polling and close BLE link")
            disconnectItem.handler = { _, completion in
                Task { @MainActor in
                    await WebBridge.shared.carPlayDisconnect()
                    completion()
                }
            }
            items.append(disconnectItem)
        }
        items.append(CPListItem(text: "CarPlay Safety", detailText: "Read-only mode (DTC clear disabled while driving)"))
        garage.updateSections([CPListSection(items: items)])
    }

    private func checkThermalAlert(connected: Bool, m: [String: Any], profile: VehicleProfile) {
        guard connected, let coolant = num(m, "coolant_temp") else {
            activeOverheatAlerted = false
            return
        }
        let maxC = Int(round(profile.specs.coolant_max))
        if Int(round(coolant)) >= maxC {
            if !activeOverheatAlerted && interfaceController?.presentedTemplate == nil {
                activeOverheatAlerted = true
                let alert = CPAlertTemplate(
                    titleVariants: [
                        "Coolant High: \(Int(round(coolant))) °C",
                        "Overheat: \(Int(round(coolant))) °C",
                    ],
                    actions: [
                        CPAlertAction(title: "Dismiss", style: .cancel) { [weak self] _ in
                            self?.interfaceController?.dismissTemplate(animated: true, completion: nil)
                        },
                    ]
                )
                interfaceController?.presentTemplate(alert, animated: true, completion: nil)
            }
        } else if Int(round(coolant)) < maxC - 5 {
            activeOverheatAlerted = false
        }
    }
}
