import json
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional

_SCHEMA_JSON = Path(__file__).resolve().parent.parent / "shared" / "obd_schema.json"


@dataclass
class PIDDefinition:
    pid: str
    key: str
    label: str
    unit: str
    decoder: Any
    n_bytes: int = 1


def _dec_rpm(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) / 4.0, 1) if len(b) >= 2 else None


def _dec_u8(b: List[int]) -> Optional[float]:
    return float(b[0]) if len(b) >= 1 else None


def _dec_temp(b: List[int]) -> Optional[float]:
    return float(b[0] - 40) if len(b) >= 1 else None


def _dec_pct(b: List[int]) -> Optional[float]:
    return round(b[0] * 100.0 / 255.0, 1) if len(b) >= 1 else None


def _dec_timing(b: List[int]) -> Optional[float]:
    return round((b[0] / 2.0) - 64.0, 1) if len(b) >= 1 else None


def _dec_trim(b: List[int]) -> Optional[float]:
    return round((b[0] - 128) * 100.0 / 128.0, 1) if len(b) >= 1 else None


def _dec_o2(b: List[int]) -> Optional[float]:
    return round(b[0] / 200.0, 3) if len(b) >= 1 else None


def _dec_maf(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) / 100.0, 2) if len(b) >= 2 else None


def _dec_rail_kpa(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) * 10.0, 1) if len(b) >= 2 else None


def _dec_cat_temp(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) / 10.0 - 40.0, 1) if len(b) >= 2 else None


def _dec_equiv_ratio(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) * 2.0 / 65536.0, 3) if len(b) >= 2 else None


def _dec_u16(b: List[int]) -> Optional[float]:
    return float((b[0] * 256) + b[1]) if len(b) >= 2 else None


def _dec_fuel_status(b: List[int]) -> Optional[str]:
    if not b:
        return None
    a = b[0]
    for mask, label in (
        (0x01, "OL-Cold"),
        (0x02, "CL"),
        (0x04, "OL-Drive"),
        (0x08, "OL-Fault"),
        (0x10, "CL-Fault"),
    ):
        if a & mask:
            return label
    return None


# SAE J1979 Service $01 PID 0x51 fuel type coding.
FUEL_TYPE_MAP: Dict[int, str] = {
    1: "Petrol", 2: "Methanol", 3: "Ethanol", 4: "Diesel", 5: "LPG", 6: "CNG",
    7: "Propane", 8: "Electric", 9: "Bifuel Petrol", 10: "Bifuel Methanol",
    11: "Bifuel Ethanol", 12: "Bifuel LPG", 13: "Bifuel CNG", 14: "Bifuel Propane",
    15: "Bifuel Electric", 16: "Bifuel Gas/Elec", 17: "Hybrid Petrol",
    18: "Hybrid Ethanol", 19: "Hybrid Diesel", 20: "Hybrid Electric",
    21: "Hybrid Comb", 22: "Hybrid Regen", 23: "Bifuel Diesel",
}


def _dec_fuel_type(b: List[int]) -> Optional[str]:
    if not b:
        return None
    return FUEL_TYPE_MAP.get(b[0])


def _dec_ctrl_mod_v(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) / 1000.0, 3) if len(b) >= 2 else None


def _dec_wb_lambda(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) * 2.0 / 65536.0, 3) if len(b) >= 2 else None


def _dec_wb_v(b: List[int]) -> Optional[float]:
    return round(((b[2] * 256) + b[3]) * 8.0 / 65536.0, 3) if len(b) >= 4 else None


def _dec_wb_ma(b: List[int]) -> Optional[float]:
    return round((((b[2] * 256) + b[3]) / 256.0) - 128.0, 2) if len(b) >= 4 else None


def _dec_abs_load(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) * 100.0 / 255.0, 1) if len(b) >= 2 else None


OBD_PIDS: List[PIDDefinition] = [
    PIDDefinition("0103", "fuel_status", "Fuel System Status", "", _dec_fuel_status, 2),
    PIDDefinition("010C", "rpm", "Engine RPM", "rpm", _dec_rpm, 2),
    PIDDefinition("010D", "speed", "Vehicle Speed", "km/h", _dec_u8, 1),
    PIDDefinition("0105", "coolant_temp", "Coolant Temp", "°C", _dec_temp, 1),
    PIDDefinition("0111", "throttle", "Throttle Position", "%", _dec_pct, 1),
    PIDDefinition("0149", "accel_pedal", "Accelerator Pedal", "%", _dec_pct, 1),
    PIDDefinition("0104", "engine_load", "Engine Load", "%", _dec_pct, 1),
    PIDDefinition("010F", "intake_temp", "Intake Air Temp", "°C", _dec_temp, 1),
    PIDDefinition("010B", "map_kpa", "Manifold Pressure", "kPa", _dec_u8, 1),
    PIDDefinition("0133", "baro_kpa", "Barometric Pressure", "kPa", _dec_u8, 1),
    PIDDefinition("0110", "maf_gps", "Mass Air Flow", "g/s", _dec_maf, 2),
    PIDDefinition("0123", "rail_pressure_kpa", "Fuel Rail Pressure", "kPa", _dec_rail_kpa, 2),
    PIDDefinition("012F", "fuel_level_pct", "Fuel Level", "%", _dec_pct, 1),
    PIDDefinition("010E", "timing_adv", "Timing Advance", "°", _dec_timing, 1),
    PIDDefinition("0106", "stft", "Short Fuel Trim", "%", _dec_trim, 1),
    PIDDefinition("0107", "ltft", "Long Fuel Trim", "%", _dec_trim, 1),
    PIDDefinition("0114", "o2_b1s1", "O2 Sensor B1S1", "V", _dec_o2, 2),
    PIDDefinition("0124", "o2_b1s1_wb_lambda", "O2 B1S1 Wideband (λ)", "λ", _dec_wb_lambda, 4),
    PIDDefinition("0134", "o2_b1s1_wb_lambda", "O2 B1S1 Wideband (λ)", "λ", _dec_wb_lambda, 4),
    PIDDefinition("0115", "o2_b1s2", "O2 Sensor B1S2 (Post-Cat)", "V", _dec_o2, 2),
    PIDDefinition("0142", "ctrl_mod_v", "Control Module Voltage", "V", _dec_ctrl_mod_v, 2),
    PIDDefinition("0143", "abs_load_pct", "Absolute Load", "%", _dec_abs_load, 2),
    PIDDefinition("0144", "equiv_ratio", "Cmd Lambda (Equiv)", "λ", _dec_equiv_ratio, 2),
    PIDDefinition("0145", "rel_throttle_pct", "Relative Throttle", "%", _dec_pct, 1),
    PIDDefinition("013C", "cat_temp_b1s1", "Catalyst Temp", "°C", _dec_cat_temp, 2),
    PIDDefinition("0146", "ambient_temp", "Ambient Air Temp", "°C", _dec_temp, 1),
    PIDDefinition("0151", "fuel_type", "Fuel Type", "", _dec_fuel_type, 1),
    PIDDefinition("015C", "oil_temp", "Engine Oil Temp", "°C", _dec_temp, 1),
    PIDDefinition("011F", "run_time_s", "Engine Run Time", "s", _dec_u16, 2),
    PIDDefinition("0121", "mil_dist_km", "Distance With MIL", "km", _dec_u16, 2),
    PIDDefinition("0130", "warmups_since_clear", "Warm-ups Since Clear", "cnt", _dec_u8, 1),
    PIDDefinition("0131", "dist_since_clear_km", "Distance Since Clear", "km", _dec_u16, 2),
]

PID_BY_CODE: Dict[str, PIDDefinition] = {p.pid: p for p in OBD_PIDS}
PID_BY_KEY: Dict[str, PIDDefinition] = {p.key: p for p in reversed(OBD_PIDS)}

_SCHEMA_DATA = json.loads(_SCHEMA_JSON.read_text(encoding="utf-8"))
DERIVED_PIDS: List[Dict[str, str]] = list(_SCHEMA_DATA.get("derived_pids", []))
