#!/usr/bin/env python3
"""Generate ios/OBD2Monitor/GeneratedSchema.swift from shared/*.json."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SCHEMA_PATH = ROOT / "shared" / "obd_schema.json"
PROFILES_PATH = ROOT / "shared" / "vehicle_profiles.json"
OUT_PATH = ROOT / "ios" / "OBD2Monitor" / "GeneratedSchema.swift"


def swift_str(s: str) -> str:
    return json.dumps(s, ensure_ascii=False)


def main() -> None:
    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    profiles = json.loads(PROFILES_PATH.read_text(encoding="utf-8"))

    lines = [
        "// GENERATED FILE — DO NOT EDIT BY HAND.",
        "// Regenerate with: python3 scripts/gen_swift_schema.py",
        "",
        "import Foundation",
        "",
        "enum SampleBindKind {",
        "    case double",
        "    case text",
        "    case intOrDouble",
        "}",
        "",
        "struct SampleColumn {",
        "    let key: String",
        "    let sqlType: String",
        "    let bind: SampleBindKind",
        "}",
        "",
        "enum GeneratedSchema {",
        "    static let sampleColumns: [SampleColumn] = [",
    ]

    bind_map = {
        "double": ".double",
        "text": ".text",
        "int_or_double": ".intOrDouble",
    }
    for col in schema["sample_columns"]:
        lines.append(
            f'        SampleColumn(key: {swift_str(col["key"])}, sqlType: {swift_str(col["sql_type"])}, bind: {bind_map[col["bind"]]}),'
        )
    lines.append("    ]")
    lines.append("")
    lines.append("    static let csvColumns: [String] = [")
    lines.append('        "timestamp_iso", "elapsed_s", "hz", "poll_ms",')
    for col in schema["sample_columns"]:
        lines.append(f'        {swift_str(col["key"])},')
    lines.append("    ]")
    lines.append("")
    lines.append("    static let vehicleProfiles: [String: VehicleProfile] = [")
    for pid, p in profiles.items():
        sp = p["specs"]
        rail_min = f'{float(sp["rail_idle_min_kpa"])}' if "rail_idle_min_kpa" in sp else "nil"
        rail_max = f'{float(sp["rail_max_kpa"])}' if "rail_max_kpa" in sp else "nil"
        fast_arr = ", ".join(swift_str(k) for k in p["fast_keys"])
        pref_arr = ", ".join(swift_str(k) for k in p["preferred_keys"])
        lines.extend([
            f'        {swift_str(pid)}: VehicleProfile(',
            f'            id: {swift_str(p["id"])},',
            f'            name: {swift_str(p["name"])},',
            f'            displacement_l: {float(p["displacement_l"])},',
            f'            max_rpm: {int(p["max_rpm"])},',
            f'            redline_rpm: {int(p["redline_rpm"])},',
            f'            max_speed: {int(p["max_speed"])},',
            f'            has_turbo: {"true" if p["has_turbo"] else "false"},',
            f'            specs: VehicleSpecs(',
            f'                cylinders: {int(sp["cylinders"])},',
            f'                aspiration: {swift_str(sp["aspiration"])},',
            f'                injection: {swift_str(sp["injection"])},',
            f'                fuel: {swift_str(sp["fuel"])},',
            f'                idle_rpm_min: {int(sp["idle_rpm_min"])},',
            f'                idle_rpm_max: {int(sp["idle_rpm_max"])},',
            f'                idle_map_max_kpa: {float(sp["idle_map_max_kpa"])},',
            f'                max_boost_psi: {float(sp["max_boost_psi"])},',
            f'                rail_idle_min_kpa: {rail_min},',
            f'                rail_max_kpa: {rail_max},',
            f'                coolant_normal_min: {float(sp["coolant_normal_min"])},',
            f'                coolant_max: {float(sp["coolant_max"])},',
            f'                iat_warn_c: {float(sp["iat_warn_c"])},',
            f'                fuel_trim_warn_pct: {float(sp["fuel_trim_warn_pct"])}',
            f'            ),',
            f'            fast_keys: [{fast_arr}],',
            f'            preferred_keys: [{pref_arr}]',
            f'        ),',
        ])
    lines.append("    ]")
    lines.append("}")
    lines.append("")

    OUT_PATH.write_text("\n".join(lines), encoding="utf-8")
    print(f"Wrote {OUT_PATH} ({len(lines)} lines)")


if __name__ == "__main__":
    main()
