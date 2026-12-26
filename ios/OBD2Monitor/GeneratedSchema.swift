// GENERATED FILE — DO NOT EDIT BY HAND.
// Regenerate with: python3 scripts/gen_swift_schema.py

import Foundation

enum SampleBindKind {
    case double
    case text
    case intOrDouble
}

struct SampleColumn {
    let key: String
    let sqlType: String
    let bind: SampleBindKind
}

enum GeneratedSchema {
    static let sampleColumns: [SampleColumn] = [
        SampleColumn(key: "rpm", sqlType: "REAL", bind: .double),
        SampleColumn(key: "speed", sqlType: "REAL", bind: .double),
        SampleColumn(key: "coolant_temp", sqlType: "REAL", bind: .double),
        SampleColumn(key: "throttle", sqlType: "REAL", bind: .double),
        SampleColumn(key: "accel_pedal", sqlType: "REAL", bind: .double),
        SampleColumn(key: "engine_load", sqlType: "REAL", bind: .double),
        SampleColumn(key: "intake_temp", sqlType: "REAL", bind: .double),
        SampleColumn(key: "map_kpa", sqlType: "REAL", bind: .double),
        SampleColumn(key: "baro_kpa", sqlType: "REAL", bind: .double),
        SampleColumn(key: "maf_gps", sqlType: "REAL", bind: .double),
        SampleColumn(key: "rail_pressure_kpa", sqlType: "REAL", bind: .double),
        SampleColumn(key: "timing_adv", sqlType: "REAL", bind: .double),
        SampleColumn(key: "stft", sqlType: "REAL", bind: .double),
        SampleColumn(key: "ltft", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s1", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s1_stft", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s1_wb_lambda", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s1_wb_v", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s1_wb_ma", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s2", sqlType: "REAL", bind: .double),
        SampleColumn(key: "o2_b1s2_stft", sqlType: "REAL", bind: .double),
        SampleColumn(key: "ctrl_mod_v", sqlType: "REAL", bind: .double),
        SampleColumn(key: "battery_v", sqlType: "REAL", bind: .double),
        SampleColumn(key: "equiv_ratio", sqlType: "REAL", bind: .double),
        SampleColumn(key: "abs_load_pct", sqlType: "REAL", bind: .double),
        SampleColumn(key: "rel_throttle_pct", sqlType: "REAL", bind: .double),
        SampleColumn(key: "cat_temp_b1s1", sqlType: "REAL", bind: .double),
        SampleColumn(key: "ambient_temp", sqlType: "REAL", bind: .double),
        SampleColumn(key: "oil_temp", sqlType: "REAL", bind: .double),
        SampleColumn(key: "fuel_level_pct", sqlType: "REAL", bind: .double),
        SampleColumn(key: "fuel_status", sqlType: "TEXT", bind: .text),
        SampleColumn(key: "fuel_type", sqlType: "TEXT", bind: .text),
        SampleColumn(key: "run_time_s", sqlType: "REAL", bind: .double),
        SampleColumn(key: "mil_dist_km", sqlType: "REAL", bind: .double),
        SampleColumn(key: "warmups_since_clear", sqlType: "REAL", bind: .intOrDouble),
        SampleColumn(key: "dist_since_clear_km", sqlType: "REAL", bind: .double),
    ]

    static let csvColumns: [String] = [
        "timestamp_iso", "elapsed_s", "hz", "poll_ms",
        "rpm",
        "speed",
        "coolant_temp",
        "throttle",
        "accel_pedal",
        "engine_load",
        "intake_temp",
        "map_kpa",
        "baro_kpa",
        "maf_gps",
        "rail_pressure_kpa",
        "timing_adv",
        "stft",
        "ltft",
        "o2_b1s1",
        "o2_b1s1_stft",
        "o2_b1s1_wb_lambda",
        "o2_b1s1_wb_v",
        "o2_b1s1_wb_ma",
        "o2_b1s2",
        "o2_b1s2_stft",
        "ctrl_mod_v",
        "battery_v",
        "equiv_ratio",
        "abs_load_pct",
        "rel_throttle_pct",
        "cat_temp_b1s1",
        "ambient_temp",
        "oil_temp",
        "fuel_level_pct",
        "fuel_status",
        "fuel_type",
        "run_time_s",
        "mil_dist_km",
        "warmups_since_clear",
        "dist_since_clear_km",
    ]

    static let vehicleProfiles: [String: VehicleProfile] = [
        "alto800": VehicleProfile(
            id: "alto800",
            name: "Alto 800 (0.8L F8D)",
            displacement_l: 0.796,
            max_rpm: 7000,
            redline_rpm: 5800,
            max_speed: 140,
            has_turbo: false,
            specs: VehicleSpecs(
                cylinders: 3,
                aspiration: "NA",
                injection: "MPFI",
                fuel: "petrol",
                idle_rpm_min: 750,
                idle_rpm_max: 980,
                idle_map_max_kpa: 42.0,
                max_boost_psi: 0.0,
                rail_idle_min_kpa: nil,
                rail_max_kpa: nil,
                coolant_normal_min: 82.0,
                coolant_max: 102.0,
                iat_warn_c: 60.0,
                fuel_trim_warn_pct: 10.0
            ),
            fast_keys: ["rpm", "speed", "throttle", "map_kpa", "engine_load"],
            preferred_keys: ["rpm", "speed", "coolant_temp", "battery_v", "throttle", "engine_load", "intake_temp", "map_kpa", "timing_adv", "stft", "ltft", "o2_b1s1", "o2_b1s2", "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr"]
        ),
        "i20_turbo_dct": VehicleProfile(
            id: "i20_turbo_dct",
            name: "i20 Turbo DCT (1.0L T-GDi)",
            displacement_l: 0.998,
            max_rpm: 7000,
            redline_rpm: 6200,
            max_speed: 220,
            has_turbo: true,
            specs: VehicleSpecs(
                cylinders: 3,
                aspiration: "Turbo",
                injection: "GDI",
                fuel: "petrol",
                idle_rpm_min: 750,
                idle_rpm_max: 980,
                idle_map_max_kpa: 50.0,
                max_boost_psi: 20.5,
                rail_idle_min_kpa: 3500.0,
                rail_max_kpa: 21000.0,
                coolant_normal_min: 85.0,
                coolant_max: 105.0,
                iat_warn_c: 72.0,
                fuel_trim_warn_pct: 10.0
            ),
            fast_keys: ["rpm", "speed", "throttle", "accel_pedal", "map_kpa", "engine_load"],
            preferred_keys: ["rpm", "speed", "coolant_temp", "battery_v", "boost_psi", "map_kpa", "baro_kpa", "maf_gps", "throttle", "accel_pedal", "engine_load", "rail_pressure_kpa", "intake_temp", "oil_temp", "cat_temp_b1s1", "ambient_temp", "timing_adv", "stft", "ltft", "equiv_ratio", "o2_b1s1", "o2_b1s1_wb_lambda", "o2_b1s2", "abs_load_pct", "rel_throttle_pct", "fuel_level_pct", "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr"]
        ),
        "generic": VehicleProfile(
            id: "generic",
            name: "Generic OBD2 (Auto-Discover All PIDs)",
            displacement_l: 1.2,
            max_rpm: 8000,
            redline_rpm: 6500,
            max_speed: 220,
            has_turbo: true,
            specs: VehicleSpecs(
                cylinders: 4,
                aspiration: "Auto",
                injection: "Auto",
                fuel: "petrol",
                idle_rpm_min: 650,
                idle_rpm_max: 1000,
                idle_map_max_kpa: 50.0,
                max_boost_psi: 22.0,
                rail_idle_min_kpa: nil,
                rail_max_kpa: nil,
                coolant_normal_min: 82.0,
                coolant_max: 105.0,
                iat_warn_c: 70.0,
                fuel_trim_warn_pct: 10.0
            ),
            fast_keys: ["rpm", "speed", "throttle", "map_kpa", "engine_load"],
            preferred_keys: ["fuel_level_pct"]
        ),
    ]
}
