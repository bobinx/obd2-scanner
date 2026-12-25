import Foundation

@MainActor
final class TripFuelEstimator {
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

    func reset(clearTrip: Bool) {
        lastBaroKpa = 101.3
        lastIntakeTemp = 35.0
        lastMapKpa = nil
        lastEquivRatio = 1.0
        lastStft = 0.0
        lastLtft = 0.0
        lastFuelStatus = nil
        if clearTrip {
            tripKm = 0.0
            tripFuelL = 0.0
            lastFuelTime = nil
        }
    }

    func updateAndCompute(
        metrics: inout [String: Any],
        profile: VehicleProfile,
        petrolPriceInr: Double,
        capTurboDetected: inout Bool?
    ) {
        if let b = metrics["baro_kpa"] as? Double { lastBaroKpa = b }
        if let it = metrics["intake_temp"] as? Double { lastIntakeTemp = it }
        if let mk = metrics["map_kpa"] as? Double { lastMapKpa = mk }
        if let eq = metrics["equiv_ratio"] as? Double { lastEquivRatio = max(0.6, eq) }
        if let s = metrics["stft"] as? Double { lastStft = s }
        if let l = metrics["ltft"] as? Double { lastLtft = l }
        if let fs = metrics["fuel_status"] as? String { lastFuelStatus = fs }

        if let mk = metrics["map_kpa"] as? Double {
            let boostKpa = mk - lastBaroKpa
            if boostKpa > 15.0 { capTurboDetected = true }
            if profile.has_turbo {
                metrics["boost_psi"] = round((boostKpa * 0.145038) * 100) / 100
            }
        }

        let (stoichAfr, fuelDensityGL): (Double, Double) = {
            switch profile.specs.fuel.lowercased() {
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
            let baseVe = 0.85
            let veLow = max(0.55, baseVe * (0.60 / 0.85))
            let ve: Double = mk < 40.0 ? veLow : (mk >= 85.0 ? baseVe : veLow + ((mk - 40.0) / 45.0) * (baseVe - veLow))
            let tk = lastIntakeTemp + 273.15
            mafGps = (r / 120.0) * profile.displacement_l * ve * (mk / (0.28705 * tk))
        }

        var fuelLph = 0.0
        if !isDfco, let m = mafGps, (rpmVal == nil || rpmVal! > 100) {
            let afr = stoichAfr * lastEquivRatio
            let trimFactor = max(0.7, min(1.3, 1.0 + (lastStft + lastLtft) / 100.0))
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
    }
}
