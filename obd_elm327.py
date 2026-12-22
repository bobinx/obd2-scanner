import asyncio
import glob
import json
import math
import random
import re
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import serial
from bleak import BleakClient, BleakScanner

# Common BLE UART/OBD2 GATT service UUIDs used by ELM327/Modaxe BLE adapters
BLE_CANDIDATE_SERVICES = {
    "0000fff0-0000-1000-8000-00805f9b34fb",
    "0000ffe0-0000-1000-8000-00805f9b34fb",
    "000018f0-0000-1000-8000-00805f9b34fb",
    "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
    "49535343-fe7d-4ae5-8fa9-9fafd205e455",
}


VEHICLE_PROFILES: Dict[str, Dict[str, Any]] = {
    "alto800": {
        "id": "alto800",
        "name": "Alto 800 (0.8L F8D)",
        "displacement_l": 0.796,
        "max_rpm": 7000,
        "redline_rpm": 5800,
        "max_speed": 140,
        "has_turbo": False,
        "specs": {
            "cylinders": 3,
            "aspiration": "NA",
            "injection": "MPFI",
            "fuel": "petrol",
            "idle_rpm_min": 750,
            "idle_rpm_max": 980,
            "idle_map_max_kpa": 42,
            "max_boost_psi": 0,
            "coolant_normal_min": 82,
            "coolant_max": 102,
            "iat_warn_c": 60,
            "fuel_trim_warn_pct": 10,
        },
        "fast_keys": {"rpm", "speed", "throttle", "map_kpa", "engine_load"},
        "preferred_keys": [
            "rpm", "speed", "coolant_temp", "battery_v",
            "throttle", "engine_load", "intake_temp", "map_kpa",
            "timing_adv", "stft", "ltft", "o2_b1s1", "o2_b1s2",
            "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr",
        ],
    },
    "i20_turbo_dct": {
        "id": "i20_turbo_dct",
        "name": "i20 Turbo DCT (1.0L T-GDi)",
        "displacement_l": 0.998,
        "max_rpm": 7000,
        "redline_rpm": 6200,
        "max_speed": 220,
        "has_turbo": True,
        "specs": {
            "cylinders": 3,
            "aspiration": "Turbo",
            "injection": "GDI",
            "fuel": "petrol",
            "idle_rpm_min": 750,
            "idle_rpm_max": 980,
            "idle_map_max_kpa": 50,
            "max_boost_psi": 20.5,
            "rail_idle_min_kpa": 3500,
            "rail_max_kpa": 21000,
            "coolant_normal_min": 85,
            "coolant_max": 105,
            "iat_warn_c": 72,
            "fuel_trim_warn_pct": 10,
        },
        "fast_keys": {"rpm", "speed", "throttle", "accel_pedal", "map_kpa", "engine_load"},
        "preferred_keys": [
            "rpm", "speed", "coolant_temp", "battery_v",
            "boost_psi", "map_kpa", "baro_kpa", "maf_gps",
            "throttle", "accel_pedal", "engine_load", "rail_pressure_kpa",
            "intake_temp", "oil_temp", "cat_temp_b1s1", "ambient_temp",
            "timing_adv", "stft", "ltft", "equiv_ratio", "o2_b1s1",
            "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr",
        ],
    },
    "generic": {
        "id": "generic",
        "name": "Generic OBD2 (Auto-Discover All PIDs)",
        "displacement_l": 1.2,
        "max_rpm": 8000,
        "redline_rpm": 6500,
        "max_speed": 220,
        "has_turbo": True,
        "specs": {
            "cylinders": 4,
            "aspiration": "Auto",
            "injection": "Auto",
            "fuel": "petrol",
            "idle_rpm_min": 650,
            "idle_rpm_max": 1000,
            "idle_map_max_kpa": 50,
            "max_boost_psi": 22.0,
            "coolant_normal_min": 82,
            "coolant_max": 105,
            "iat_warn_c": 70,
            "fuel_trim_warn_pct": 10,
        },
        "fast_keys": {"rpm", "speed", "throttle", "map_kpa", "engine_load"},
        "preferred_keys": [],
    },
}


def list_serial_ports() -> List[Dict[str, str]]:
    """List macOS serial ports, prioritizing likely OBD2/Bluetooth devices."""
    ports = sorted(glob.glob("/dev/cu.*"))
    results = []
    for p in ports:
        name = p.replace("/dev/cu.", "")
        if name in ("debug-console", "wlan-debug"):
            continue
        likely = any(
            k in name.lower()
            for k in ("obd", "elm", "modaxe", "vlink", "spp")
        )
        if name == "Bluetooth-Incoming-Port":
            likely = False
        results.append(
            {
                "mode": "serial",
                "address": p,
                "name": name,
                "likely_obd": likely,
            }
        )
    results.sort(key=lambda x: (not x["likely_obd"], x["name"]))
    return results


async def scan_ble_devices(timeout: float = 4.0) -> List[Dict[str, Any]]:
    """Scan for nearby BLE devices and already-connected macOS BLE peripherals."""
    devices = await BleakScanner.discover(timeout=timeout, return_adv=True)
    seen_addrs = set()
    results = []
    for _addr, (dev, adv) in devices.items():
        name = dev.name or adv.local_name or ""
        uuids = {u.lower() for u in (adv.service_uuids or [])}
        likely = bool(uuids & BLE_CANDIDATE_SERVICES) or any(
            k in name.lower()
            for k in ("obd", "elm", "modaxe", "vlink", "v-link", "viecar", "konnwei")
        )
        if not name and not likely:
            continue
        seen_addrs.add(dev.address)
        results.append(
            {
                "mode": "ble",
                "address": dev.address,
                "name": name or f"BLE Device ({dev.address[:8]})",
                "rssi": adv.rssi,
                "likely_obd": likely,
            }
        )

    try:
        from CoreBluetooth import CBCentralManager, CBUUID
        from Foundation import NSDate, NSRunLoop

        mgr = CBCentralManager.alloc().initWithDelegate_queue_(None, None)
        NSRunLoop.currentRunLoop().runUntilDate_(NSDate.dateWithTimeIntervalSinceNow_(0.2))
        cb_uuids = [CBUUID.UUIDWithString_(u) for u in BLE_CANDIDATE_SERVICES]
        connected = mgr.retrieveConnectedPeripheralsWithServices_(cb_uuids) or []
        for p in connected:
            p_id = str(p.identifier().UUIDString())
            if p_id in seen_addrs:
                continue
            p_name = str(p.name() or f"Connected BLE OBD ({p_id[:8]})")
            seen_addrs.add(p_id)
            results.append(
                {
                    "mode": "ble",
                    "address": p_id,
                    "name": p_name,
                    "rssi": None,
                    "likely_obd": True,
                }
            )
    except Exception:
        pass

    results.sort(key=lambda x: (not x["likely_obd"], -(x.get("rssi") or -100)))
    return results


def _find_aligned_hex_prefix(hex_str: str, prefix: str) -> int:
    pos = 0
    while True:
        idx = hex_str.find(prefix, pos)
        if idx == -1 or idx % 2 == 0:
            return idx
        pos = idx + 1


def _strip_hex(s: str) -> str:
    return re.sub(r"[^0-9A-F]", "", s.upper())


def _bytes_from_hex(hex_str: str) -> List[int]:
    return [int(hex_str[i : i + 2], 16) for i in range(0, len(hex_str) - (len(hex_str) % 2), 2)]


def _parse_can_isotp_line(line_up: str) -> Optional[Tuple[str, str]]:
    """Return (ecu_id, pci_and_data_hex) for an ATH1 CAN frame, or None."""
    # Match spaced or unspaced 29-bit (18DAF1xx) or 11-bit (7E8..7EF) CAN response IDs
    m = re.match(r"^(18DAF1[0-9A-F]{2}|7E[8-9A-F])\s*(.*)$", line_up)
    if not m:
        return None
    ecu_id = m.group(1)
    rest = _strip_hex(m.group(2))
    if len(rest) < 4:
        return None
    return ecu_id, rest


def _parse_legacy_header_line(line_up: str) -> Optional[Tuple[str, str, bool]]:
    """Parse an ATH1 ISO 9141-2 / KWP2000 frame (3-byte header + data + 1-byte checksum).

    Returns (ecu_id, data_hex, checksum_ok), or None if line is not a legacy header frame.
    """
    tokens = line_up.split()
    if len(tokens) >= 5 and all(re.fullmatch(r"[0-9A-F]{2}", t) for t in tokens):
        raw_bytes = [int(t, 16) for t in tokens]
    else:
        hex_part = _strip_hex(line_up)
        if len(hex_part) < 10 or len(hex_part) % 2 != 0:
            return None
        raw_bytes = _bytes_from_hex(hex_part)
        if len(raw_bytes) < 5:
            return None

    # Standard OBD-II ISO 9141-2 response header is 0x48 0x6B <ECU>
    # KWP2000 response header typically starts with 0x80..0x8F (length in low 6 bits) + target (0xF1) + <ECU>
    b0, b1, b2 = raw_bytes[0], raw_bytes[1], raw_bytes[2]
    is_iso9141 = (b0 == 0x48 and b1 == 0x6B)
    is_kwp = (0x80 <= b0 <= 0xBF and b1 == 0xF1)
    if not (is_iso9141 or is_kwp):
        return None

    checksum_ok = (sum(raw_bytes[:-1]) & 0xFF) == raw_bytes[-1]
    data_bytes = raw_bytes[3:-1]
    if is_kwp:
        fmt_len = b0 & 0x3F
        if fmt_len > 0 and fmt_len <= len(data_bytes):
            data_bytes = data_bytes[:fmt_len]
    return f"{b2:02X}", "".join(f"{b:02X}" for b in data_bytes), checksum_ok


def select_primary_ecu(by_ecu: Dict[str, Any]) -> Tuple[Optional[str], Any]:
    """Deterministically pick primary engine ECU without relying on bus response order."""
    if not by_ecu:
        return None, None
    for preferred in ("7E8", "18DAF110", "10"):
        if preferred in by_ecu:
            return preferred, by_ecu[preferred]
    first_key = sorted(by_ecu.keys())[0]
    return first_key, by_ecu[first_key]


def parse_ecu_responses(
    raw: str, expected_prefix: str, protocol: str = ""
) -> List[Dict[str, Any]]:
    """Parse ELM327 responses into ECU-attributed payloads with exact ISO-TP reassembly.

    Each entry is ``{"ecu_id": Optional[str], "payload": List[int], "raw_hex": str}``.
    Supports:
    - ATH1 11-bit (7E8..7EF) and 29-bit (18DAF1xx) CAN with ISO-TP PCI (0L, 1LLL, 2N)
      both spaced (ATS1) and unspaced (ATS0), truncating strictly to declared length.
    - ATH1 ISO 9141-2 (48 6B <ECU>) and KWP2000 (8x F1 <ECU>) with checksum validation.
    - ATH0 fallback (single-frame and 0:/1:/2: multi-frame), fixing the continuation split bug.
    """
    error_tokens = ("NO DATA", "ERROR", "UNABLE", "STOPPED", "SEARCHING", "BUSY", "?")
    prefix_up = expected_prefix.upper()
    lines = [ln.strip().upper() for ln in re.split(r"[\r\n]+", raw) if ln.strip()]
    lines = [ln for ln in lines if not any(tok in ln for tok in error_tokens)]
    if not lines:
        return []

    proto_up = (protocol or "").upper()
    is_legacy_proto = bool(proto_up) and ("9141" in proto_up or "14230" in proto_up or "KWP" in proto_up)

    # 1) Try ATH1 CAN ISO-TP (spaced ATS1 or unspaced ATS0)
    if not is_legacy_proto:
        can_frames: List[Tuple[str, str]] = []
        for ln in lines:
            parsed_can = _parse_can_isotp_line(ln)
            if parsed_can is not None:
                can_frames.append(parsed_can)
        if can_frames:
            isotp_state: Dict[str, Dict[str, Any]] = {}
            assembled: List[Tuple[str, str]] = []
            for ecu_id, rest in can_frames:
                pci_hi = int(rest[0], 16)
                if pci_hi == 0:
                    # Single frame: 0L <L bytes>
                    sf_len = int(rest[1], 16)
                    data_hex = rest[2 : 2 + sf_len * 2]
                    if len(data_hex) >= sf_len * 2 and sf_len > 0:
                        assembled.append((ecu_id, data_hex))
                elif pci_hi == 1 and len(rest) >= 6:
                    # First frame: 1LLL <bytes>
                    total_len = int(rest[1:4], 16)
                    data_hex = rest[4:]
                    if total_len > 0:
                        isotp_state[ecu_id] = {"len": total_len, "hex": data_hex}
                        if len(data_hex) >= total_len * 2:
                            assembled.append((ecu_id, data_hex[: total_len * 2]))
                            del isotp_state[ecu_id]
                elif pci_hi == 2 and ecu_id in isotp_state:
                    # Consecutive frame: 2N <bytes>
                    st = isotp_state[ecu_id]
                    st["hex"] += rest[2:]
                    if len(st["hex"]) >= st["len"] * 2:
                        assembled.append((ecu_id, st["hex"][: st["len"] * 2]))
                        del isotp_state[ecu_id]
            # Flush any incomplete multi-frame buffers? No — incomplete frames are truncated/corrupt; skip!
            results: List[Dict[str, Any]] = []
            for ecu_id, data_hex in assembled:
                idx = _find_aligned_hex_prefix(data_hex, prefix_up)
                if idx != 0:
                    continue
                payload_hex = data_hex[len(prefix_up) :]
                if len(payload_hex) < 2:
                    continue
                results.append(
                    {
                        "ecu_id": ecu_id,
                        "payload": _bytes_from_hex(payload_hex),
                        "raw_hex": data_hex,
                    }
                )
            return results

    # 2) Try ATH1 ISO 9141-2 / KWP2000 (3-byte header + trailing checksum)
    legacy_results: List[Dict[str, Any]] = []
    saw_legacy_header = False
    for ln in lines:
        parsed_leg = _parse_legacy_header_line(ln)
        if parsed_leg is None:
            continue
        saw_legacy_header = True
        ecu_id, data_hex, checksum_ok = parsed_leg
        if not checksum_ok:
            continue
        idx = _find_aligned_hex_prefix(data_hex, prefix_up)
        if idx != 0:
            continue
        payload_hex = data_hex[len(prefix_up) :]
        if len(payload_hex) < 2:
            continue
        legacy_results.append(
            {
                "ecu_id": ecu_id,
                "payload": _bytes_from_hex(payload_hex),
                "raw_hex": data_hex,
            }
        )
    if saw_legacy_header:
        return legacy_results

    # 3) ATH0 fallback (single-frame and 0:/1:/2: multi-frame)
    # Only frame_idx == 0 starts a new multi-frame buffer (never split on payload bytes matching prefix).
    buffers: List[str] = []
    current: Optional[str] = None
    in_indexed_multiframe = False
    for ln in lines:
        # Handle optional spaced 11-bit/29-bit header without PCI byte in synthetic inputs
        ln_clean = re.sub(r"^(?:18DA[0-9A-F]{4}|7[0-9A-F]{2})\s+", "", ln)
        frame_match = re.match(r"^([0-9A-F]+):\s*(.*)$", ln_clean)
        if frame_match:
            frame_idx = int(frame_match.group(1), 16)
            hex_part = _strip_hex(frame_match.group(2))
            in_indexed_multiframe = True
            if frame_idx == 0:
                if current is not None:
                    buffers.append(current)
                current = hex_part
            elif current is not None:
                current += hex_part
            continue

        hex_part = _strip_hex(ln_clean)
        if len(hex_part) <= 3:
            continue
        if in_indexed_multiframe:
            # A bare non-indexed line ends previous indexed buffer
            if current is not None:
                buffers.append(current)
                current = None
            in_indexed_multiframe = False
        idx = _find_aligned_hex_prefix(hex_part, prefix_up)
        if idx != -1:
            if current is not None:
                buffers.append(current)
            current = hex_part[idx:]

    if current is not None:
        buffers.append(current)

    out: List[Dict[str, Any]] = []
    for buf in buffers:
        idx = _find_aligned_hex_prefix(buf, prefix_up)
        if idx == -1:
            continue
        data_hex = buf[idx:]
        payload_hex = data_hex[len(prefix_up) :]
        if len(payload_hex) < 2:
            continue
        out.append(
            {
                "ecu_id": None,
                "payload": _bytes_from_hex(payload_hex),
                "raw_hex": data_hex,
            }
        )
    return out


def parse_multi_ecu_hex_bytes(
    raw: str, expected_prefix: str, protocol: str = ""
) -> List[List[int]]:
    """Extract data byte lists for each ECU/frame-group from an ELM327 hex response."""
    return [r["payload"] for r in parse_ecu_responses(raw, expected_prefix, protocol=protocol)]


def parse_hex_bytes(
    raw: str, expected_prefix: str, protocol: str = ""
) -> Optional[List[int]]:
    """Extract data bytes from the primary/sole ECU response, ignoring non-hex/error lines."""
    responses = parse_ecu_responses(raw, expected_prefix, protocol=protocol)
    if not responses:
        return None
    if any(r["ecu_id"] is not None for r in responses):
        by_ecu = {r["ecu_id"]: r["payload"] for r in responses if r["ecu_id"] is not None}
        _, chosen = select_primary_ecu(by_ecu)
        return chosen
    return responses[0]["payload"]


# Verified subset of ISO 15031-5 / SAE J1979 Annex E (Table E.1) UASIDs:
# mapping -> (signed, scale, offset, unit).
# 0x00 and 0xFF are reserved; unverified UASIDs intentionally stay raw-only (no guesswork).
MODE06_UASID_TABLE: Dict[int, Tuple[bool, float, float, str]] = {
    0x01: (False, 1.0, 0.0, "count"),
    0x02: (False, 0.1, 0.0, "count"),
    0x0A: (False, 0.122, 0.0, "mV"),
    0x0B: (False, 0.001, 0.0, "V"),
    0x81: (True, 1.0, 0.0, "count"),
    0x83: (True, 0.01, 0.0, "count"),
}


def _to_s16(val_u16: int) -> int:
    return val_u16 - 0x10000 if val_u16 >= 0x8000 else val_u16


def _is_pad_only(data: List[int]) -> bool:
    return all(b in (0x00, 0xFF) for b in data)


def parse_mode06_can_payload(
    mid: int, payload: List[int], ecu_id: Optional[str] = None
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Parse an ISO 15765-4 CAN Service $06 response payload (bytes after ``46 <MID>``).

    SAE J1979 defines every record as 9 bytes:
      ``[OBDMID, TID, UASID, valH, valL, minH, minL, maxH, maxL]``
    Prepending ``mid`` aligns record 1 with records 2..N uniformly with zero guessing.
    Returns ``(tests, parse_errors)``.
    """
    stream = [mid] + list(payload)
    tests: List[Dict[str, Any]] = []
    errors: List[Dict[str, Any]] = []
    i = 0
    while i < len(stream):
        rem = stream[i:]
        if _is_pad_only(rem):
            break
        if len(rem) < 9:
            errors.append(
                {
                    "ecu_id": ecu_id,
                    "mid": f"0x{mid:02X}",
                    "reason": f"Truncated trailing record ({len(rem)} bytes, expected 9)",
                    "raw_hex": " ".join(f"{b:02X}" for b in rem),
                }
            )
            break

        block = stream[i : i + 9]
        rec_mid = block[0]
        if rec_mid != mid:
            errors.append(
                {
                    "ecu_id": ecu_id,
                    "mid": f"0x{mid:02X}",
                    "reason": f"Unexpected OBDMID 0x{rec_mid:02X} at offset {i} (expected 0x{mid:02X})",
                    "raw_hex": " ".join(f"{b:02X}" for b in rem),
                }
            )
            break

        tid = block[1]
        uasid = block[2]
        val_u16 = (block[3] << 8) | block[4]
        min_u16 = (block[5] << 8) | block[6]
        max_u16 = (block[7] << 8) | block[8]
        raw_hex = " ".join(f"{b:02X}" for b in block)
        i += 9

        # Skip reserved filler TIDs
        if tid in (0x00, 0xFF):
            continue

        is_reserved_uasid = uasid in (0x00, 0xFF)
        is_signed_bit = 0x80 <= uasid <= 0xFE
        spec = None if is_reserved_uasid else MODE06_UASID_TABLE.get(uasid)

        raw_val = _to_s16(val_u16) if is_signed_bit else val_u16
        raw_min = _to_s16(min_u16) if is_signed_bit else min_u16
        raw_max = _to_s16(max_u16) if is_signed_bit else max_u16

        if spec is None:
            unit = None
            val_out: Any = raw_val
            min_out: Any = raw_min
            max_out: Any = raw_max
            passed: Optional[bool] = None
            status = "unknown_uasid"
        else:
            signed, scale, offset, unit = spec
            v_int = _to_s16(val_u16) if signed else val_u16
            mn_int = _to_s16(min_u16) if signed else min_u16
            mx_int = _to_s16(max_u16) if signed else max_u16
            val_out = round(v_int * scale + offset, 6)
            min_out = round(mn_int * scale + offset, 6)
            max_out = round(mx_int * scale + offset, 6)
            if val_u16 == 0 and min_u16 == 0 and max_u16 == 0:
                passed = None
                status = "incomplete"
            elif min_u16 == 0 and max_u16 == 0:
                passed = None
                status = "no_limits"
            elif mn_int > mx_int:
                passed = None
                status = "invalid_limits"
            else:
                passed = mn_int <= v_int <= mx_int
                status = "pass" if passed else "fail"

        tests.append(
            {
                "ecu_id": ecu_id,
                "mid": f"0x{mid:02X}",
                "tid": f"0x{tid:02X}",
                "uasid": f"0x{uasid:02X}",
                "value": val_out,
                "min": min_out,
                "max": max_out,
                "unit": unit,
                "raw_value": raw_val,
                "raw_min": raw_min,
                "raw_max": raw_max,
                "raw_hex": raw_hex,
                "passed": passed,
                "status": status,
            }
        )
    return tests, errors


def parse_mode06_legacy_payload(
    tid: int, payload: List[int], ecu_id: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Parse non-CAN (ISO 9141-2 / KWP2000) Mode 06 records as raw values without guesswork.

    Legacy format after ``46 <TID>`` uses 5-byte records:
      ``[CID_and_limit_type, valH, valL, limH, limL]``
    Scaling is OEM-specific, so ``unit`` and ``passed`` remain ``None``.
    """
    tests: List[Dict[str, Any]] = []
    for i in range(0, len(payload) - 4, 5):
        block = payload[i : i + 5]
        if _is_pad_only(block):
            continue
        cid_byte = block[0]
        is_max = bool(cid_byte & 0x80)
        cid = cid_byte & 0x7F
        raw_val = (block[1] << 8) | block[2]
        raw_lim = (block[3] << 8) | block[4]
        tests.append(
            {
                "ecu_id": ecu_id,
                "mid": None,
                "tid": f"0x{tid:02X}",
                "cid": f"0x{cid:02X}",
                "is_max_limit": is_max,
                "uasid": None,
                "value": raw_val,
                "min": None if is_max else raw_lim,
                "max": raw_lim if is_max else None,
                "unit": None,
                "raw_value": raw_val,
                "raw_min": None if is_max else raw_lim,
                "raw_max": raw_lim if is_max else None,
                "raw_hex": " ".join(f"{b:02X}" for b in ([tid] + block)),
                "passed": None,
                "status": "legacy_raw",
            }
        )
    return tests


def decode_dtc(b1: int, b2: int) -> Optional[str]:
    if b1 == 0 and b2 == 0:
        return None
    prefixes = ["P", "C", "B", "U"]
    first_char = prefixes[(b1 >> 6) & 0x03]
    second_char = str((b1 >> 4) & 0x03)
    rest = f"{b1 & 0x0F:X}{b2:02X}"
    return f"{first_char}{second_char}{rest}"


def extract_dtcs_from_response(
    raw_resp: str, prefix: str, is_can: Optional[bool] = None
) -> List[str]:
    """Parse DTCs from CAN (ISO 15765-4 with count byte) and KWP/ISO9141 (even-byte) responses."""
    found: List[str] = []
    for payload in parse_multi_ecu_hex_bytes(raw_resp, prefix):
        use_count_byte: bool
        if is_can is True:
            use_count_byte = True
        elif is_can is False:
            use_count_byte = False
        elif len(payload) % 2 == 1:
            use_count_byte = True
        elif len(payload) == 6:
            use_count_byte = False
        else:
            count_cand = payload[0]
            end_cand = 1 + count_cand * 2
            use_count_byte = (
                count_cand > 0
                and end_cand <= len(payload)
                and all(b == 0 for b in payload[end_cand:])
            )

        if use_count_byte:
            count = payload[0]
            if count == 0:
                continue
            start = 1
            limit = start + min(count, (len(payload) - start) // 2) * 2
        else:
            start = 0
            limit = len(payload) - (len(payload) % 2)
        for i in range(start, limit - 1, 2):
            code = decode_dtc(payload[i], payload[i + 1])
            if code and code not in found:
                found.append(code)
    return found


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


# Non-identifying VIN WMI (chars 1-3) -> manufacturer lookup (make ONLY; no guessed engine specs).
WMI_MAKE_MAP: Dict[str, str] = {
    "MA1": "Mahindra (India)",
    "MA3": "Maruti Suzuki (India)",
    "MAJ": "Ford (India)",
    "MAK": "Honda (India)",
    "MAL": "Hyundai (India)",
    "MAT": "Tata (India)",
    "MBH": "Maruti Suzuki (India)",
    "MBJ": "Toyota (India)",
    "MCA": "Fiat / Jeep (India)",
    "MDH": "Nissan (India)",
    "MEE": "Renault (India)",
    "MEX": "Skoda / Volkswagen (India)",
    "MZ7": "MG (India)",
    "MZB": "Kia (India)",
}

# Verified exact WMI+VDS (chars 1-8) -> VEHICLE_PROFILES key.
# Add entries ONLY once verified against the real vehicle's masked VIN prefix (no guesswork).
VIN_PREFIX_MAP: Dict[str, str] = {}

# Standard ISO 3779 position-10 model year codes (2010-2030 cycle).
VIN_YEAR_MAP: Dict[str, int] = {
    "A": 2010, "B": 2011, "C": 2012, "D": 2013, "E": 2014,
    "F": 2015, "G": 2016, "H": 2017, "J": 2018, "K": 2019,
    "L": 2020, "M": 2021, "N": 2022, "P": 2023, "R": 2024,
    "S": 2025, "T": 2026, "V": 2027, "W": 2028, "X": 2029, "Y": 2030,
}

# SAE J1979 Service $01 PID 0x51 fuel type coding.
FUEL_TYPE_MAP: Dict[int, str] = {
    1: "Petrol", 2: "Methanol", 3: "Ethanol", 4: "Diesel", 5: "LPG", 6: "CNG",
    7: "Propane", 8: "Electric", 9: "Bifuel Petrol", 10: "Bifuel Methanol",
    11: "Bifuel Ethanol", 12: "Bifuel LPG", 13: "Bifuel CNG", 14: "Bifuel Propane",
    15: "Bifuel Electric", 16: "Bifuel Gas/Elec", 17: "Hybrid Petrol",
    18: "Hybrid Ethanol", 19: "Hybrid Diesel", 20: "Hybrid Electric",
    21: "Hybrid Comb", 22: "Hybrid Regen", 23: "Bifuel Diesel",
}


def mask_vin(raw_vin: str) -> str:
    """Keep only non-identifying VIN chars 1-8 (WMI+VDS) and 10 (model year); mask 9 and 11-17."""
    clean = re.sub(r"[^A-HJ-NPR-Z0-9]", "", (raw_vin or "").upper())
    if len(clean) < 8:
        return ""
    if len(clean) >= 10:
        return f"{clean[:8]}*{clean[9]}{'*' * 7}"
    return f"{clean[:8]}{'*' * 9}"


def lookup_vin_info(raw_vin: str) -> Dict[str, Any]:
    """Derive privacy-safe vehicle metadata from chars 1-8 and 10 ONLY (serial never stored)."""
    clean = re.sub(r"[^A-HJ-NPR-Z0-9]", "", (raw_vin or "").upper())
    masked = mask_vin(clean)
    if not masked:
        return {"masked_vin": "", "wmi": None, "make": None, "model_year_est": None, "matched_profile": None}
    wmi = clean[:3]
    vds_prefix = clean[:8]
    year_est = VIN_YEAR_MAP.get(clean[9]) if len(clean) >= 10 else None
    matched = VIN_PREFIX_MAP.get(vds_prefix)
    if matched and matched not in VEHICLE_PROFILES:
        matched = None
    return {
        "masked_vin": masked,
        "wmi": wmi,
        "make": WMI_MAKE_MAP.get(wmi),
        "model_year_est": year_est,
        "matched_profile": matched,
    }


def _dec_fuel_type(b: List[int]) -> Optional[str]:
    if not b:
        return None
    return FUEL_TYPE_MAP.get(b[0])


def _dec_ctrl_mod_v(b: List[int]) -> Optional[float]:
    return round(((b[0] * 256) + b[1]) / 1000.0, 3) if len(b) >= 2 else None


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
    PIDDefinition("010E", "timing_adv", "Timing Advance", "°", _dec_timing, 1),
    PIDDefinition("0106", "stft", "Short Fuel Trim", "%", _dec_trim, 1),
    PIDDefinition("0107", "ltft", "Long Fuel Trim", "%", _dec_trim, 1),
    PIDDefinition("0114", "o2_b1s1", "O2 Sensor B1S1", "V", _dec_o2, 2),
    PIDDefinition("0115", "o2_b1s2", "O2 Sensor B1S2 (Post-Cat)", "V", _dec_o2, 2),
    PIDDefinition("0142", "ctrl_mod_v", "Control Module Voltage", "V", _dec_ctrl_mod_v, 2),
    PIDDefinition("0144", "equiv_ratio", "Cmd Lambda (Equiv)", "λ", _dec_equiv_ratio, 2),
    PIDDefinition("013C", "cat_temp_b1s1", "Catalyst Temp", "°C", _dec_cat_temp, 2),
    PIDDefinition("0146", "ambient_temp", "Ambient Air Temp", "°C", _dec_temp, 1),
    PIDDefinition("0151", "fuel_type", "Fuel Type", "", _dec_fuel_type, 1),
    PIDDefinition("015C", "oil_temp", "Engine Oil Temp", "°C", _dec_temp, 1),
    PIDDefinition("011F", "run_time_s", "Engine Run Time", "s", _dec_u16, 2),
    PIDDefinition("0121", "mil_dist_km", "Distance With MIL", "km", _dec_u16, 2),
    PIDDefinition("0130", "warmups_since_clear", "Warm-ups Since Clear", "cnt", _dec_u8, 1),
    PIDDefinition("0131", "dist_since_clear_km", "Distance Since Clear", "km", _dec_u16, 2),
]


class BaseTransport:
    async def connect(self) -> None:
        raise NotImplementedError

    async def send_command(self, cmd: str, timeout: float = 2.0) -> str:
        raise NotImplementedError

    async def close(self) -> None:
        raise NotImplementedError


class SerialTransport(BaseTransport):
    def __init__(self, port: str, baudrate: int = 38400):
        self.port = port
        self.baudrate = baudrate
        self._ser: Optional[serial.Serial] = None
        self._lock = asyncio.Lock()

    async def connect(self) -> None:
        def _open():
            self._ser = serial.Serial(
                self.port,
                baudrate=self.baudrate,
                timeout=0.3,
                write_timeout=1.0,
            )
            self._ser.reset_input_buffer()
            self._ser.reset_output_buffer()

        await asyncio.to_thread(_open)

    async def send_command(self, cmd: str, timeout: float = 2.0) -> str:
        async with self._lock:
            if not self._ser or not self._ser.is_open:
                raise ConnectionError("Serial port is not open")

            def _exchange() -> str:
                assert self._ser is not None
                self._ser.reset_input_buffer()
                self._ser.write((cmd.strip() + "\r").encode("ascii"))
                self._ser.flush()
                deadline = time.monotonic() + timeout
                buf = bytearray()
                while time.monotonic() < deadline:
                    chunk = self._ser.read(256)
                    if chunk:
                        buf.extend(chunk)
                        if b">" in buf:
                            break
                return buf.decode("ascii", errors="ignore").replace(">", "").strip()

            return await asyncio.to_thread(_exchange)

    async def close(self) -> None:
        if self._ser and self._ser.is_open:
            await asyncio.to_thread(self._ser.close)
        self._ser = None


class BLETransport(BaseTransport):
    def __init__(self, address: str):
        self.address = address
        self._client: Optional[BleakClient] = None
        self._write_char: Optional[str] = None
        self._notify_char: Optional[str] = None
        self._buffer = bytearray()
        self._prompt_event = asyncio.Event()
        self._lock = asyncio.Lock()

    def _on_notify(self, _sender: int, data: bytearray) -> None:
        self._buffer.extend(data)
        if b">" in self._buffer:
            self._prompt_event.set()

    async def connect(self) -> None:
        target: Any = self.address
        try:
            from Foundation import NSUUID
            from bleak.backends.corebluetooth.CentralManagerDelegate import CentralManagerDelegate
            from bleak.backends.device import BLEDevice

            cmd = CentralManagerDelegate()
            await asyncio.sleep(0.2)
            ns_uuid = NSUUID.alloc().initWithUUIDString_(self.address)
            if ns_uuid is not None:
                periphs = cmd.central_manager.retrievePeripheralsWithIdentifiers_([ns_uuid])
                if periphs:
                    p = periphs[0]
                    target = BLEDevice(str(p.identifier().UUIDString()), p.name(), (p, cmd))
        except Exception:
            pass

        self._client = BleakClient(target, timeout=12.0)
        await self._client.connect()

        write_uuid = None
        notify_uuid = None
        for svc in self._client.services:
            svc_match = svc.uuid.lower() in BLE_CANDIDATE_SERVICES
            for ch in svc.characteristics:
                props = set(ch.properties)
                if ("notify" in props or "indicate" in props) and (svc_match or notify_uuid is None):
                    notify_uuid = ch.uuid
                if ("write" in props or "write-without-response" in props) and (svc_match or write_uuid is None):
                    write_uuid = ch.uuid
            if svc_match and write_uuid and notify_uuid:
                break

        if not write_uuid or not notify_uuid:
            await self.close()
            raise RuntimeError("Could not find OBD2 BLE write/notify characteristics on device")

        self._write_char = write_uuid
        self._notify_char = notify_uuid
        await self._client.start_notify(self._notify_char, self._on_notify)

    async def send_command(self, cmd: str, timeout: float = 2.5) -> str:
        async with self._lock:
            if not self._client or not self._client.is_connected:
                raise ConnectionError("BLE device is not connected")
            self._buffer.clear()
            self._prompt_event.clear()
            payload = (cmd.strip() + "\r").encode("ascii")
            assert self._write_char is not None
            await self._client.write_gatt_char(self._write_char, payload)
            try:
                await asyncio.wait_for(self._prompt_event.wait(), timeout=timeout)
            except asyncio.TimeoutError:
                pass
            return self._buffer.decode("ascii", errors="ignore").replace(">", "").strip()

    async def close(self) -> None:
        if self._client:
            try:
                if self._notify_char and self._client.is_connected:
                    await self._client.stop_notify(self._notify_char)
            except Exception:
                pass
            try:
                if self._client.is_connected:
                    await self._client.disconnect()
            except Exception:
                pass
        self._client = None


class SimulatedTransport(BaseTransport):
    """Simulates either an Alto 800 (NA) or Hyundai i20 Turbo DCT (1.0L T-GDi)."""

    def __init__(self, vehicle: str = "alto800") -> None:
        self._t0 = time.monotonic()
        self.vehicle = vehicle

    async def connect(self) -> None:
        self._t0 = time.monotonic()

    async def send_command(self, cmd: str, timeout: float = 2.0) -> str:
        await asyncio.sleep(0.012)
        c = cmd.strip().upper()
        t = time.monotonic() - self._t0
        is_turbo = self.vehicle in ("i20_turbo_dct", "generic")

        if c == "ATZ":
            return "ELM327 v2.2"
        if c.startswith("AT") and c not in ("ATRV", "ATDP"):
            return "OK"
        if c == "ATDP":
            return "ISO 15765-4 (CAN 11/500)"
        if c == "ATRV":
            v = 14.3 + 0.1 * math.sin(t * 0.7)
            return f"{v:.1f}V"
        if c == "0100":
            return "4100BE3F9803" if is_turbo else "4100BE3E9801"
        if c == "0120":
            return "4120A001A011" if is_turbo else "412080018001"
        if c == "0140":
            return "414054800011" if is_turbo else "414040000000"
        if c == "0160":
            return "416000000000"
        if c == "0101":
            return "410100076500"
        if c == "03":
            return "4300"
        if c == "07":
            return "4700"
        if c == "0A":
            return "4A00"
        if c == "0600":
            return "4600C0000000"
        if c == "0601":
            # Two valid 9-byte CAN Mode 06 records (OBDMID 0x01 repeated before record 2)
            # plus one incomplete (0x0000) record to exercise multi-frame/9-byte parsing.
            return (
                "01C\r\n"
                "0: 46 01 01 0A 01 00 00 C8\r\n"
                "1: 01 F4 01 02 0A 01 50 00\r\n"
                "2: 64 02 58 01 03 0B 00 00\r\n"
                "3: 00 00 00 00"
            )
        if c == "0602":
            return "4602010B019000640258"
        if c == "0902":
            vin = "MALBM51BLMM123456" if is_turbo else "MA3EUA61S00123456"
            payload = [0x49, 0x02, 0x01] + [ord(ch) for ch in vin]
            lines = [f"{len(payload):03X}"]
            chunks = [payload[:6], payload[6:13], payload[13:20]]
            for idx, chunk in enumerate(chunks):
                lines.append(f"{idx}: " + " ".join(f"{b:02X}" for b in chunk))
            return "\r\n".join(lines)

        pedal = max(10.0, min(85.0, 26.0 + 25.0 * math.sin(t * 0.4) + 12.0 * math.sin(t * 0.9)))
        rpm = 900.0 + (pedal - 10.0) * (62.0 if is_turbo else 55.0) + random.uniform(-20, 20)
        speed = max(0.0, min(140.0 if is_turbo else 85.0, (rpm - 900.0) * (0.028 if is_turbo else 0.021)))
        coolant = min(92.0, 78.0 + t * 0.25)
        load = min(96.0, 20.0 + pedal * 0.9)
        intake = 38.0 + 3.0 * math.sin(t * 0.15)
        map_kpa = (32.0 + pedal * 1.95) if is_turbo else (28.0 + pedal * 0.75)
        baro = 100.0
        maf = (rpm * map_kpa / 14500.0) if is_turbo else 0.0
        rail_kpa = (3800.0 + pedal * 180.0) if is_turbo else 0.0
        timing = 8.0 + (rpm / 380.0)
        stft = 1.4 * math.sin(t * 0.8)
        ltft = 2.3
        o2 = 0.45 + 0.35 * math.sin(t * 2.5)
        cat_temp = 480.0 + pedal * 2.2
        oil_temp = 94.0 + min(8.0, t * 0.1)
        ambient = 29.0
        equiv = 1.0 - (0.06 if pedal > 65 else 0.0)

        if c == "0103":
            return "41030200"
        if c == "0142":
            return "41423710"
        if c == "011F" and is_turbo:
            val = int(t)
            return f"411F{(val >> 8) & 0xFF:02X}{val & 0xFF:02X}"
        if c == "010C":
            val = int(rpm * 4)
            return f"410C{(val >> 8) & 0xFF:02X}{val & 0xFF:02X}"
        if c == "010D":
            return f"410D{int(speed) & 0xFF:02X}"
        if c == "0105":
            return f"4105{int(coolant + 40) & 0xFF:02X}"
        if c == "0111":
            return f"4111{int(pedal * 255 / 100) & 0xFF:02X}"
        if c == "0149" and is_turbo:
            return f"4149{int(pedal * 255 / 100) & 0xFF:02X}"
        if c == "0104":
            return f"4104{int(load * 255 / 100) & 0xFF:02X}"
        if c == "010F":
            return f"410F{int(intake + 40) & 0xFF:02X}"
        if c == "010B":
            return f"410B{min(255, int(map_kpa)) & 0xFF:02X}"
        if c == "0133" and is_turbo:
            return f"4133{int(baro) & 0xFF:02X}"
        if c == "0110" and is_turbo:
            val = int(maf * 100)
            return f"4110{(val >> 8) & 0xFF:02X}{val & 0xFF:02X}"
        if c == "0123" and is_turbo:
            val = int(rail_kpa / 10)
            return f"4123{(val >> 8) & 0xFF:02X}{val & 0xFF:02X}"
        if c == "010E":
            return f"410E{int((timing + 64) * 2) & 0xFF:02X}"
        if c == "0106":
            return f"4106{int((stft * 128 / 100) + 128) & 0xFF:02X}"
        if c == "0107":
            return f"4107{int((ltft * 128 / 100) + 128) & 0xFF:02X}"
        if c == "0114":
            return f"4114{int(o2 * 200) & 0xFF:02X}FF"
        if c == "0115":
            return "411570FF"
        if c == "0121":
            return "41210000"
        if c == "0130":
            return "41300C"
        if c == "0131":
            return "413101F4"
        if c == "0144" and is_turbo:
            val = int(equiv * 65536 / 2)
            return f"4144{(val >> 8) & 0xFF:02X}{val & 0xFF:02X}"
        if c == "013C" and is_turbo:
            val = int((cat_temp + 40) * 10)
            return f"413C{(val >> 8) & 0xFF:02X}{val & 0xFF:02X}"
        if c == "0146" and is_turbo:
            return f"4146{int(ambient + 40) & 0xFF:02X}"
        if c == "015C" and is_turbo:
            return f"415C{int(oil_temp + 40) & 0xFF:02X}"
        return "NO DATA"

    async def close(self) -> None:
        pass


class FaultEvaluator:
    """Evaluates live telemetry against vehicle specs with context gating and 3-sample debounce."""

    DEBOUNCE_SAMPLES = 3

    def __init__(self, history_path: Optional[Path] = None) -> None:
        self.history_path = history_path or (
            Path(__file__).resolve().parent / "logs" / "fault_history.jsonl"
        )
        self._bad_counts: Dict[str, int] = {}
        self._ok_counts: Dict[str, int] = {}
        self._active: Dict[str, Dict[str, Any]] = {}
        self.timeline: List[Dict[str, Any]] = []

    def reset(self) -> None:
        self._bad_counts.clear()
        self._ok_counts.clear()
        self._active.clear()
        self.timeline.clear()

    def _record_event(self, event: Dict[str, Any]) -> None:
        self.timeline.append(event)
        if len(self.timeline) > 50:
            self.timeline = self.timeline[-50:]
        try:
            self.history_path.parent.mkdir(parents=True, exist_ok=True)
            with self.history_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(event) + "\n")
        except Exception:
            pass

    def _check(
        self,
        rule_id: str,
        condition_bad: bool,
        severity: str,
        title: str,
        detail: str,
        pid: str,
        value: Any,
        now: float,
    ) -> None:
        if condition_bad:
            self._ok_counts[rule_id] = 0
            cnt = self._bad_counts.get(rule_id, 0) + 1
            self._bad_counts[rule_id] = cnt
            if cnt >= self.DEBOUNCE_SAMPLES:
                if rule_id not in self._active:
                    alert = {
                        "id": rule_id,
                        "severity": severity,
                        "title": title,
                        "detail": detail,
                        "pid": pid,
                        "value": value,
                        "started_at": now,
                        "count": cnt,
                    }
                    self._active[rule_id] = alert
                    self._record_event({**alert, "event": "activated", "timestamp": now})
                else:
                    self._active[rule_id]["count"] = cnt
                    self._active[rule_id]["value"] = value
                    self._active[rule_id]["detail"] = detail
        else:
            self._bad_counts[rule_id] = 0
            if rule_id in self._active:
                ok_cnt = self._ok_counts.get(rule_id, 0) + 1
                self._ok_counts[rule_id] = ok_cnt
                if ok_cnt >= self.DEBOUNCE_SAMPLES:
                    resolved = self._active.pop(rule_id)
                    self._ok_counts[rule_id] = 0
                    self._record_event(
                        {**resolved, "event": "resolved", "timestamp": now, "resolved_at": now}
                    )

    def evaluate(
        self, metrics: Dict[str, Any], profile: Dict[str, Any]
    ) -> tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        specs = profile.get("specs", {})
        now = time.time()
        coolant = metrics.get("coolant_temp")
        throttle = metrics.get("throttle")
        rpm = metrics.get("rpm")

        # Fuel trims: gate on closed-loop operation (or warm, non-WOT if 0103 unavailable)
        fuel_status = metrics.get("fuel_status")
        cl_ok = (fuel_status in ("CL", "CL-Fault")) or (
            fuel_status is None
            and coolant is not None
            and float(coolant) >= 60.0
            and (throttle is None or float(throttle) < 75.0)
        )
        if cl_ok:
            trim_warn = float(specs.get("fuel_trim_warn_pct", 10.0))
            if "stft" in metrics:
                stft = float(metrics["stft"])
                self._check(
                    "stft_high",
                    abs(stft) > trim_warn,
                    "warn",
                    "Short Fuel Trim Out of Range",
                    f"STFT {stft:+.1f}% exceeds ±{trim_warn:.0f}%",
                    "stft",
                    stft,
                    now,
                )
            if "ltft" in metrics:
                ltft = float(metrics["ltft"])
                self._check(
                    "ltft_high",
                    abs(ltft) > trim_warn,
                    "warn",
                    "Long Fuel Trim Out of Range",
                    f"LTFT {ltft:+.1f}% exceeds ±{trim_warn:.0f}%",
                    "ltft",
                    ltft,
                    now,
                )
            if "stft" in metrics and "ltft" in metrics:
                comb = float(metrics["stft"]) + float(metrics["ltft"])
                self._check(
                    "fuel_trim_combined",
                    abs(comb) > trim_warn * 1.5,
                    "critical",
                    "Combined Fuel Trim Excessive",
                    f"STFT+LTFT {comb:+.1f}% exceeds ±{trim_warn * 1.5:.0f}%",
                    "stft",
                    round(comb, 1),
                    now,
                )

        # Battery / Control Module Voltage
        v = metrics.get("ctrl_mod_v", metrics.get("battery_v"))
        if v is not None and rpm is not None:
            v_pid = "ctrl_mod_v" if "ctrl_mod_v" in metrics else "battery_v"
            vf = float(v)
            rpmf = float(rpm)
            if rpmf > 0:
                self._check(
                    "voltage_range",
                    vf < 13.0 or vf > 14.9,
                    "warn",
                    "Charging Voltage Out of Range",
                    f"{vf:.2f} V at {rpmf:.0f} rpm (expected 13.0–14.9 V)",
                    v_pid,
                    vf,
                    now,
                )
            else:
                self._check(
                    "voltage_range",
                    vf < 11.8,
                    "warn",
                    "Low Battery Voltage",
                    f"{vf:.2f} V with engine off (< 11.8 V)",
                    v_pid,
                    vf,
                    now,
                )

        # Coolant overheat, thermostat stuck-open, startup thermal plausibility
        run_time = metrics.get("run_time_s")
        ambient = metrics.get("ambient_temp")
        if coolant is not None:
            cf = float(coolant)
            c_max = float(specs.get("coolant_max", 105.0))
            c_min = float(specs.get("coolant_normal_min", 82.0))
            self._check(
                "coolant_overheat",
                cf >= c_max,
                "critical",
                "Coolant Overheat",
                f"Coolant {cf:.0f}°C >= {c_max:.0f}°C",
                "coolant_temp",
                cf,
                now,
            )
            if run_time is not None:
                rt = float(run_time)
                self._check(
                    "thermostat_stuck_open",
                    rt > 420.0 and cf < (c_min - 10.0),
                    "warn",
                    "Thermostat Stuck Open",
                    f"Coolant {cf:.0f}°C < {c_min - 10.0:.0f}°C after {rt:.0f}s",
                    "coolant_temp",
                    cf,
                    now,
                )
                if ambient is not None and rt < 30.0:
                    af = float(ambient)
                    # Warm restart has coolant > ambient + 25 (skip); coolant << ambient is implausible
                    implausible = cf < (af - 25.0)
                    self._check(
                        "thermal_plausibility",
                        implausible,
                        "warn",
                        "Startup Thermal Plausibility",
                        f"Coolant {cf:.0f}°C vs Ambient {af:.0f}°C at startup",
                        "coolant_temp",
                        cf,
                        now,
                    )

        # Intake Air Temp
        if "intake_temp" in metrics:
            iat = float(metrics["intake_temp"])
            iat_warn = float(specs.get("iat_warn_c", 70.0))
            self._check(
                "iat_high",
                iat >= iat_warn,
                "warn",
                "High Intake Air Temp",
                f"IAT {iat:.0f}°C >= {iat_warn:.0f}°C",
                "intake_temp",
                iat,
                now,
            )

        # Turbo Overboost / Underboost
        if profile.get("has_turbo") and float(specs.get("max_boost_psi", 0)) > 0 and "boost_psi" in metrics:
            boost = float(metrics["boost_psi"])
            max_boost = float(specs["max_boost_psi"])
            self._check(
                "turbo_overboost",
                boost > max_boost,
                "critical",
                "Turbo Overboost",
                f"Boost {boost:.1f} psi > {max_boost:.1f} psi",
                "boost_psi",
                boost,
                now,
            )
            if throttle is not None and rpm is not None:
                thr = float(throttle)
                rpmf = float(rpm)
                self._check(
                    "turbo_underboost",
                    thr > 70.0 and rpmf > 2500.0 and boost < 2.0,
                    "warn",
                    "Turbo Underboost",
                    f"Boost {boost:.1f} psi at {thr:.0f}% throttle / {rpmf:.0f} rpm",
                    "boost_psi",
                    boost,
                    now,
                )

        # Post-cat O2 sensor stuck high/low (ignore 0xFF unsupported >= 1.27 V, skip during DFCO)
        if "o2_b1s2" in metrics and not metrics.get("dfco"):
            o2_2 = float(metrics["o2_b1s2"])
            if o2_2 < 1.27 and rpm is not None and float(rpm) > 0:
                if coolant is None or float(coolant) >= 60.0:
                    self._check(
                        "o2_b1s2_stuck",
                        o2_2 < 0.15 or o2_2 > 0.85,
                        "warn",
                        "Post-Cat O2 Sensor Stuck",
                        f"O2 B1S2 at {o2_2:.3f} V",
                        "o2_b1s2",
                        o2_2,
                        now,
                    )

        return list(self._active.values()), list(self.timeline)


class OBD2Session:
    def __init__(self) -> None:
        self.transport: Optional[BaseTransport] = None
        self.mode: str = "disconnected"
        self.address: str = ""
        self.vehicle: str = "i20_turbo_dct"
        self.elm_version: str = ""
        self.protocol: str = ""
        self.supported_pids: set[str] = set()
        self.last_error: Optional[str] = None
        self._last_baro_kpa: float = 101.3
        self._last_intake_temp: float = 35.0
        self._last_map_kpa: Optional[float] = None
        self._last_equiv_ratio: float = 1.0
        self._last_stft: float = 0.0
        self._last_ltft: float = 0.0
        self._last_trim_pct: float = 0.0
        self._last_fuel_status: Optional[str] = None
        self._last_fuel_t: Optional[float] = None
        self.petrol_price_inr: float = 115.0
        self.trip_km: float = 0.0
        self.trip_fuel_l: float = 0.0
        self._can_batch_supported: bool = False
        self._multi_ecu: bool = False
        self._cached_dist_since_clear: Optional[int] = None
        self._cached_dist_ecu: Optional[str] = None
        self._cached_dist_by_ecu: Dict[str, int] = {}
        self._cached_warmups: Optional[int] = None
        self._cached_warmups_ecu: Optional[str] = None
        self._cached_warmups_by_ecu: Dict[str, int] = {}
        self.vin: str = ""
        self.vin_info: Dict[str, Any] = {}
        self._cap_ignition: Optional[str] = None
        self._cap_fuel_type: Optional[str] = None
        self._cap_direct_injection: Optional[bool] = None
        self._cap_turbo_detected: Optional[bool] = None
        self.fault_evaluator = FaultEvaluator()

    def reset_trip(self) -> None:
        self.trip_km = 0.0
        self.trip_fuel_l = 0.0
        self._last_fuel_t = None

    @property
    def is_connected(self) -> bool:
        return self.transport is not None

    async def connect(
        self,
        mode: str,
        address: str = "",
        baudrate: int = 38400,
        vehicle: str = "i20_turbo_dct",
    ) -> Dict[str, Any]:
        await self.disconnect()
        self.last_error = None
        self.vehicle = vehicle if vehicle in VEHICLE_PROFILES else "generic"
        self._last_baro_kpa = 101.3
        self._last_intake_temp = 35.0
        self._last_map_kpa = None
        self._last_equiv_ratio = 1.0
        self._last_stft = 0.0
        self._last_ltft = 0.0
        self._last_trim_pct = 0.0
        self._last_fuel_status = None
        self._cached_dist_since_clear = None
        self._cached_dist_ecu = None
        self._cached_dist_by_ecu = {}
        self._cached_warmups = None
        self._cached_warmups_ecu = None
        self._cached_warmups_by_ecu = {}
        self.vin = ""
        self.vin_info = {}
        self._cap_ignition = None
        self._cap_fuel_type = None
        self._cap_direct_injection = None
        self._cap_turbo_detected = None
        self.fault_evaluator.reset()
        self.reset_trip()

        if mode == "serial":
            transport: BaseTransport = SerialTransport(address, baudrate=baudrate)
        elif mode == "ble":
            transport = BLETransport(address)
        elif mode == "sim":
            transport = SimulatedTransport(vehicle=self.vehicle)
            address = f"{self.vehicle}-sim"
        else:
            raise ValueError(f"Unsupported connection mode: {mode}")

        await transport.connect()
        self.transport = transport
        self.mode = mode
        self.address = address

        try:
            atz = await transport.send_command("ATZ", timeout=2.5)
            self.elm_version = atz.splitlines()[-1] if atz else "ELM327"
            for at_cmd in ("ATE0", "ATL0", "ATS0", "ATH0", "ATAT2", "ATSP0"):
                await transport.send_command(at_cmd, timeout=1.5)

            self.supported_pids = await self._discover_supported_pids()
            self.protocol = await transport.send_command("ATDP", timeout=1.5)
            self._can_batch_supported = "CAN" in self.protocol.upper()
            try:
                await self.read_vin()
            except Exception:
                pass
        except Exception as exc:
            self.last_error = str(exc)
            await self.disconnect()
            raise

        return self.status()

    async def _discover_supported_pids(self) -> set[str]:
        assert self.transport is not None
        supported: set[str] = set()
        ecu_count = 1
        for base in ("0100", "0120", "0140", "0160"):
            timeout = 6.0 if base == "0100" else 2.0
            resp = await self.transport.send_command(base, timeout=timeout)
            prefix = "41" + base[2:]
            ecu_responses = parse_multi_ecu_hex_bytes(resp, prefix)
            matched_any = False
            any_more = False
            ecu_count = max(ecu_count, len(ecu_responses))
            for data in ecu_responses:
                if len(data) < 4:
                    continue
                matched_any = True
                mask = (data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]
                start_pid = int(base[2:], 16)
                for i in range(32):
                    if mask & (1 << (31 - i)):
                        supported.add(f"01{start_pid + i + 1:02X}")
                if mask & 1:
                    any_more = True
            if not matched_any or not any_more:
                break
        self._multi_ecu = ecu_count > 1
        return supported

    async def disconnect(self) -> None:
        if self.transport:
            await self.transport.close()
        self.transport = None
        self.mode = "disconnected"
        self.address = ""
        self.elm_version = ""
        self.protocol = ""
        self.vin = ""
        self.vin_info = {}
        self._cap_ignition = None
        self._cap_fuel_type = None
        self._cap_direct_injection = None
        self._cap_turbo_detected = None
        self._last_stft = 0.0
        self._last_ltft = 0.0
        self._last_trim_pct = 0.0
        self._last_fuel_status = None
        self._cached_dist_since_clear = None
        self._cached_dist_ecu = None
        self._cached_dist_by_ecu = {}
        self._cached_warmups = None
        self._cached_warmups_ecu = None
        self._cached_warmups_by_ecu = {}
        self.supported_pids.clear()
        self.fault_evaluator.reset()

    def _capabilities_dict(self) -> Dict[str, Any]:
        return {
            "ignition": self._cap_ignition,
            "fuel_type": self._cap_fuel_type,
            "direct_injection": self._cap_direct_injection,
            "turbo_detected": self._cap_turbo_detected,
            "has_maf": "0110" in self.supported_pids,
            "has_baro": "0133" in self.supported_pids,
            "has_rail_pressure": "0123" in self.supported_pids,
            "has_o2_b1s2": "0115" in self.supported_pids,
            "has_vin": bool(self.vin),
        }

    def status(self) -> Dict[str, Any]:
        raw_profile = VEHICLE_PROFILES.get(self.vehicle, VEHICLE_PROFILES["generic"])
        profile = {
            **raw_profile,
            "fast_keys": sorted(raw_profile.get("fast_keys", ())),
        }
        return {
            "connected": self.is_connected,
            "mode": self.mode,
            "address": self.address,
            "vehicle": self.vehicle,
            "vehicle_profile": profile,
            "elm_version": self.elm_version,
            "protocol": self.protocol,
            "vin": self.vin,
            "vin_info": self.vin_info or None,
            "capabilities": self._capabilities_dict(),
            "supported_pids": sorted(self.supported_pids),
            "supported_pid_count": len(self.supported_pids),
            "petrol_price_inr": self.petrol_price_inr,
            "last_error": self.last_error,
        }

    async def poll_live(self, fast_only: bool = False) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")

        t_start = time.monotonic()
        profile = VEHICLE_PROFILES.get(self.vehicle, VEHICLE_PROFILES["generic"])
        fast_keys = profile["fast_keys"]
        metrics: Dict[str, Any] = {"timestamp": time.time()}
        is_can_hw = self._can_batch_supported and self.mode != "sim"
        use_one_suffix = is_can_hw and not self._multi_ecu

        target_pids = [
            p
            for p in OBD_PIDS
            if (not fast_only or p.key in fast_keys)
            and (not self.supported_pids or p.pid in self.supported_pids)
        ]

        # Try CAN multi-PID batching (up to 4 PIDs per round-trip) when on fast_only
        if is_can_hw and fast_only and len(target_pids) > 1:
            batch = target_pids[:4]
            expected_bytes = 1 + sum(1 + p.n_bytes for p in batch)
            batch_suffix = "1" if (use_one_suffix and expected_bytes <= 7) else ""
            batch_cmd = "01" + "".join(p.pid[2:] for p in batch) + batch_suffix
            raw = await self.transport.send_command(batch_cmd, timeout=0.9)
            if not any(tok in raw.upper() for tok in ("NO DATA", "ERROR", "UNABLE", "?")):
                data_41 = parse_hex_bytes(raw, "41")
                parsed = self._parse_multi_pid(data_41, batch) if data_41 else {}
                if parsed:
                    metrics.update(parsed)
                    target_pids = target_pids[4:]
                else:
                    self._can_batch_supported = False
            else:
                self._can_batch_supported = False

        for p in target_pids:
            # Never append "1" to multi-ECU diagnostic status PIDs (0101, 0130, 0131),
            # and skip unattributed ATH0 0130/0131 polling when multiple ECUs respond.
            if self._multi_ecu and p.pid in ("0130", "0131"):
                continue
            allow_one = use_one_suffix and p.pid not in ("0101", "0130", "0131") and (1 + 1 + p.n_bytes) <= 7
            cmd = f"{p.pid}1" if allow_one else p.pid
            raw = await self.transport.send_command(cmd, timeout=0.8)
            if "NO DATA" in raw.upper() or "ERROR" in raw.upper():
                continue
            expected = "41" + p.pid[2:]
            data = parse_hex_bytes(raw, expected, protocol=self.protocol)
            if data:
                self._apply_pid_result(p, data, metrics)

        if self._multi_ecu:
            if self._cached_dist_since_clear is not None:
                metrics["dist_since_clear_km"] = self._cached_dist_since_clear
                if self._cached_dist_ecu:
                    metrics["dist_since_clear_ecu"] = self._cached_dist_ecu
                if len(self._cached_dist_by_ecu) > 1:
                    metrics["dist_since_clear_by_ecu"] = dict(self._cached_dist_by_ecu)
            if self._cached_warmups is not None:
                metrics["warmups_since_clear"] = self._cached_warmups
                if self._cached_warmups_ecu:
                    metrics["warmups_since_clear_ecu"] = self._cached_warmups_ecu
                if len(self._cached_warmups_by_ecu) > 1:
                    metrics["warmups_since_clear_by_ecu"] = dict(self._cached_warmups_by_ecu)

        if "baro_kpa" in metrics:
            self._last_baro_kpa = float(metrics["baro_kpa"])
        if "intake_temp" in metrics:
            self._last_intake_temp = float(metrics["intake_temp"])
        if "map_kpa" in metrics:
            self._last_map_kpa = float(metrics["map_kpa"])
        if "equiv_ratio" in metrics:
            self._last_equiv_ratio = max(0.6, float(metrics["equiv_ratio"]))
        if "stft" in metrics:
            self._last_stft = float(metrics["stft"])
        if "ltft" in metrics:
            self._last_ltft = float(metrics["ltft"])
        if "stft" in metrics or "ltft" in metrics:
            self._last_trim_pct = self._last_stft + self._last_ltft
        if "fuel_status" in metrics:
            self._last_fuel_status = str(metrics["fuel_status"])
        if "fuel_type" in metrics:
            self._cap_fuel_type = str(metrics["fuel_type"])
        if "rail_pressure_kpa" in metrics and float(metrics["rail_pressure_kpa"]) > 2000.0:
            self._cap_direct_injection = True

        if "map_kpa" in metrics:
            boost_kpa = float(metrics["map_kpa"]) - self._last_baro_kpa
            if boost_kpa > 15.0:
                self._cap_turbo_detected = True
            if profile.get("has_turbo"):
                metrics["boost_psi"] = round(boost_kpa * 0.145038, 2)

        # Fuel flow (L/h), instant efficiency (km/L), and trip cost (INR)
        specs = profile.get("specs", {})
        fuel_type = str(specs.get("fuel", "petrol")).lower()
        fuel_props = {
            "petrol": (14.7, 745.0),
            "e20": (13.5, 755.0),
            "diesel": (14.5, 835.0),
        }
        stoich_afr, fuel_density = fuel_props.get(fuel_type, (14.7, 745.0))

        rpm_val = metrics.get("rpm")
        speed_val = float(metrics.get("speed", 0.0))
        throttle_val = metrics.get("throttle")
        fuel_status_val = self._last_fuel_status
        maf_gps = metrics.get("maf_gps")
        if maf_gps is None and rpm_val is not None and self._last_map_kpa is not None:
            disp_l = float(profile.get("displacement_l", 1.0))
            base_ve = float(specs.get("ve", 0.85))
            ve_low = max(0.55, base_ve * (0.60 / 0.85))
            if self._last_map_kpa < 40.0:
                ve = ve_low
            elif self._last_map_kpa >= 85.0:
                ve = base_ve
            else:
                ve = ve_low + ((self._last_map_kpa - 40.0) / 45.0) * (base_ve - ve_low)
            t_k = self._last_intake_temp + 273.15
            # R_air = 0.28705 J/(g·K); kPa * L = J -> result is directly in g/s
            maf_gps = (float(rpm_val) / 120.0) * disp_l * ve * (self._last_map_kpa / (0.28705 * t_k))

        is_dfco = (
            (
                fuel_status_val == "OL-Drive"
                and (throttle_val is None or float(throttle_val) < 15.0)
            )
            or (
                throttle_val is not None
                and float(throttle_val) < 3.0
                and rpm_val is not None
                and float(rpm_val) > 1200.0
                and speed_val > 15.0
            )
        )

        if is_dfco:
            fuel_lph = 0.0
        elif maf_gps is not None and (rpm_val is None or float(rpm_val) > 100):
            afr = stoich_afr * self._last_equiv_ratio
            trim_factor = 1.0 + (self._last_trim_pct / 100.0)
            fuel_gps = (float(maf_gps) / afr) * max(0.7, min(1.3, trim_factor))
            fuel_lph = (fuel_gps / fuel_density) * 3600.0
        else:
            fuel_lph = 0.0

        now_t = time.monotonic()
        if self._last_fuel_t is not None:
            dt = min(2.0, max(0.0, now_t - self._last_fuel_t))
            self.trip_km += (speed_val / 3600.0) * dt
            self.trip_fuel_l += (fuel_lph / 3600.0) * dt
        self._last_fuel_t = now_t

        metrics["dfco"] = is_dfco
        metrics["fuel_lph"] = round(fuel_lph, 2)
        metrics["inst_kml"] = round(speed_val / fuel_lph, 2) if (speed_val > 2.0 and fuel_lph > 0.05) else 0.0
        metrics["trip_km"] = round(self.trip_km, 3)
        metrics["trip_fuel_l"] = round(self.trip_fuel_l, 4)
        metrics["trip_avg_kml"] = round(self.trip_km / self.trip_fuel_l, 2) if self.trip_fuel_l > 0.0005 else 0.0
        metrics["trip_cost_inr"] = round(self.trip_fuel_l * self.petrol_price_inr, 2)

        if not fast_only:
            rv = await self.transport.send_command("ATRV", timeout=0.8)
            m = re.search(r"(\d+\.\d+|\d+)", rv)
            if m:
                metrics["battery_v"] = float(m.group(1))

        alerts, timeline = self.fault_evaluator.evaluate(metrics, profile)
        metrics["alerts"] = alerts
        metrics["fault_timeline"] = timeline
        metrics["poll_ms"] = round((time.monotonic() - t_start) * 1000.0, 1)
        return metrics

    @staticmethod
    def _apply_pid_result(p: PIDDefinition, data: List[int], out: Dict[str, Any]) -> None:
        val = p.decoder(data)
        if val is not None:
            out[p.key] = val
        if p.key in ("o2_b1s1", "o2_b1s2") and len(data) >= 2 and data[1] != 0xFF:
            out[f"{p.key}_stft"] = round((data[1] - 128) * 100.0 / 128.0, 1)

    def _parse_multi_pid(self, data_bytes: List[int], pids: List[PIDDefinition]) -> Dict[str, Any]:
        """Parse concatenated 41 <pid1><data1><pid2><data2>... CAN multi-PID payload."""
        out: Dict[str, Any] = {}
        idx = 0
        pid_set = {int(p.pid[2:], 16): p for p in pids}
        while idx < len(data_bytes):
            code = data_bytes[idx]
            idx += 1
            p = pid_set.get(code)
            if not p:
                return {}
            if idx + p.n_bytes > len(data_bytes):
                break
            chunk = data_bytes[idx : idx + p.n_bytes]
            idx += p.n_bytes
            self._apply_pid_result(p, chunk, out)
        return out

    async def send_raw(self, cmd: str) -> str:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        return await self.transport.send_command(cmd, timeout=3.0)

    async def _set_headers_mode(self, enabled: bool) -> bool:
        if not self.transport or self.mode == "sim":
            return False
        h_cmd = "ATH1" if enabled else "ATH0"
        s_cmd = "ATS1" if enabled else "ATS0"
        r1 = await self.transport.send_command(h_cmd, timeout=1.0)
        r2 = await self.transport.send_command(s_cmd, timeout=1.0)
        ok1 = "ERROR" not in r1.upper() and "?" not in r1
        ok2 = "ERROR" not in r2.upper() and "?" not in r2
        return ok1 and ok2

    async def read_mil_status(self) -> Optional[Dict[str, Any]]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        raw_0101 = await self.transport.send_command("0101", timeout=2.0)
        b0101 = parse_hex_bytes(raw_0101, "4101", protocol=self.protocol)
        if b0101 and len(b0101) >= 4:
            return {
                "mil_on": bool(b0101[0] & 0x80),
                "dtc_count": b0101[0] & 0x7F,
            }
        return None

    async def read_dtcs(self) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")

        mil_on = False
        dtc_count = 0
        monitors: List[Dict[str, Any]] = []
        headers_on = await self._set_headers_mode(True)
        try:
            raw_0101 = await self.transport.send_command("0101", timeout=2.0)
            b0101 = parse_hex_bytes(raw_0101, "4101", protocol=self.protocol)
            if b0101 and len(b0101) >= 4:
                mil_on = bool(b0101[0] & 0x80)
                dtc_count = b0101[0] & 0x7F
                cont_names = ["Misfire", "Fuel System", "Components"]
                for i, name in enumerate(cont_names):
                    if b0101[1] & (1 << i):
                        monitors.append({"name": name, "ready": not bool(b0101[1] & (1 << (i + 4)))})
                is_diesel = bool(b0101[1] & 0x08)
                self._cap_ignition = "compression" if is_diesel else "spark"
                if is_diesel:
                    monitor_names = [
                        (0, "NMHC Cat"),
                        (1, "NOx/SCR"),
                        (3, "Boost Pres"),
                        (5, "Exhaust Gas"),
                        (6, "PM Filter"),
                        (7, "EGR/VVT"),
                    ]
                else:
                    monitor_names = [
                        (0, "Catalyst"),
                        (1, "Heated Catalyst"),
                        (2, "Evap System"),
                        (3, "Secondary Air"),
                        (5, "O2 Sensor"),
                        (6, "O2 Heater"),
                        (7, "EGR/VVT"),
                    ]
                for bit, name in monitor_names:
                    if b0101[2] & (1 << bit):
                        monitors.append({"name": name, "ready": not bool(b0101[3] & (1 << bit))})

            is_can: Optional[bool] = ("CAN" in self.protocol.upper()) if self.protocol else None
            raw_03 = await self.transport.send_command("03", timeout=3.0)
            dtcs = extract_dtcs_from_response(raw_03, "43", is_can=is_can)

            raw_07 = await self.transport.send_command("07", timeout=2.5)
            pending_dtcs = extract_dtcs_from_response(raw_07, "47", is_can=is_can)

            raw_0a = await self.transport.send_command("0A", timeout=2.0)
            permanent_dtcs = extract_dtcs_from_response(raw_0a, "4A", is_can=is_can)

            dist_since_clear: Optional[int] = None
            dist_ecu: Optional[str] = None
            dist_by_ecu: Dict[str, int] = {}
            warmups_since_clear: Optional[int] = None
            warmups_ecu: Optional[str] = None
            warmups_by_ecu: Dict[str, int] = {}

            if not self.supported_pids or "0131" in self.supported_pids:
                r31 = await self.transport.send_command("0131", timeout=1.5)
                resps_31 = parse_ecu_responses(r31, "4131", protocol=self.protocol)
                if any(r["ecu_id"] is not None for r in resps_31):
                    for r in resps_31:
                        if r["ecu_id"] is not None and len(r["payload"]) >= 2:
                            dist_by_ecu[r["ecu_id"]] = (r["payload"][0] * 256) + r["payload"][1]
                    dist_ecu, dist_since_clear = select_primary_ecu(dist_by_ecu)
                    if len(dist_by_ecu) > 1:
                        self._multi_ecu = True
                elif resps_31 and len(resps_31[0]["payload"]) >= 2:
                    dist_since_clear = (resps_31[0]["payload"][0] * 256) + resps_31[0]["payload"][1]

            if not self.supported_pids or "0130" in self.supported_pids:
                r30 = await self.transport.send_command("0130", timeout=1.5)
                resps_30 = parse_ecu_responses(r30, "4130", protocol=self.protocol)
                if any(r["ecu_id"] is not None for r in resps_30):
                    for r in resps_30:
                        if r["ecu_id"] is not None and len(r["payload"]) >= 1:
                            warmups_by_ecu[r["ecu_id"]] = r["payload"][0]
                    warmups_ecu, warmups_since_clear = select_primary_ecu(warmups_by_ecu)
                    if len(warmups_by_ecu) > 1:
                        self._multi_ecu = True
                elif resps_30 and len(resps_30[0]["payload"]) >= 1:
                    warmups_since_clear = resps_30[0]["payload"][0]

            freeze_frame = await self._read_freeze_frame()
        finally:
            if headers_on:
                await self._set_headers_mode(False)

        if dist_since_clear is not None:
            self._cached_dist_since_clear = dist_since_clear
            self._cached_dist_ecu = dist_ecu
            self._cached_dist_by_ecu = dict(dist_by_ecu)
        if warmups_since_clear is not None:
            self._cached_warmups = warmups_since_clear
            self._cached_warmups_ecu = warmups_ecu
            self._cached_warmups_by_ecu = dict(warmups_by_ecu)

        return {
            "captured_at": time.time(),
            "mil_on": mil_on,
            "dtc_count": dtc_count,
            "dtcs": dtcs,
            "pending_dtcs": pending_dtcs,
            "permanent_dtcs": permanent_dtcs,
            "dist_since_clear_km": dist_since_clear,
            "dist_since_clear_ecu": dist_ecu,
            "dist_since_clear_by_ecu": dist_by_ecu,
            "warmups_since_clear": warmups_since_clear,
            "warmups_since_clear_ecu": warmups_ecu,
            "warmups_since_clear_by_ecu": warmups_by_ecu,
            "freeze_frame": freeze_frame,
            "monitors": monitors,
            "raw": raw_03,
        }

    async def _read_freeze_frame(self) -> Dict[str, Any]:
        if not self.transport:
            return {}
        ff: Dict[str, Any] = {}
        r0202 = await self.transport.send_command("020200", timeout=1.5)
        b0202 = parse_hex_bytes(r0202, "420200")
        if b0202 and len(b0202) >= 2:
            code = decode_dtc(b0202[0], b0202[1])
            if code:
                ff["dtc"] = code
            else:
                return {}
        else:
            return {}

        supported_ff_pids: set[int] = set()
        r0200 = await self.transport.send_command("020000", timeout=1.5)
        b0200 = parse_hex_bytes(r0200, "420000")
        if b0200 and len(b0200) >= 4:
            mask = (b0200[0] << 24) | (b0200[1] << 16) | (b0200[2] << 8) | b0200[3]
            for i in range(32):
                if mask & (1 << (31 - i)):
                    supported_ff_pids.add(i + 1)

        ff_pids = [
            (0x03, "020300", "420300", "fuel_status", _dec_fuel_status),
            (0x04, "020400", "420400", "engine_load", _dec_pct),
            (0x05, "020500", "420500", "coolant_temp", _dec_temp),
            (0x06, "020600", "420600", "stft", _dec_trim),
            (0x07, "020700", "420700", "ltft", _dec_trim),
            (0x0B, "020B00", "420B00", "map_kpa", _dec_u8),
            (0x0C, "020C00", "420C00", "rpm", _dec_rpm),
            (0x0D, "020D00", "420D00", "speed", _dec_u8),
            (0x0F, "020F00", "420F00", "intake_temp", _dec_temp),
            (0x10, "021000", "421000", "maf_gps", _dec_maf),
            (0x11, "021100", "421100", "throttle", _dec_pct),
            (0x23, "022300", "422300", "rail_pressure_kpa", _dec_rail_kpa),
            (0x42, "024200", "424200", "ctrl_mod_v", _dec_ctrl_mod_v),
        ]
        for pid_num, cmd, prefix, key, dec in ff_pids:
            if supported_ff_pids and pid_num <= 0x20 and pid_num not in supported_ff_pids:
                continue
            raw = await self.transport.send_command(cmd, timeout=1.2)
            data = parse_hex_bytes(raw, prefix)
            if data:
                val = dec(data)
                if val is not None:
                    ff[key] = val
        return ff

    async def read_mode06(self) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")

        is_can = "CAN" in (self.protocol or "").upper()
        supported_mids: List[int] = []
        tests: List[Dict[str, Any]] = []
        parse_errors: List[Dict[str, Any]] = []
        nrc: Optional[str] = None
        status = "ok"

        headers_on = await self._set_headers_mode(True)
        try:
            for base in (0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0, 0xE0):
                cmd = f"06{base:02X}"
                raw = await self.transport.send_command(cmd, timeout=2.0)
                neg = parse_hex_bytes(raw, "7F06", protocol=self.protocol)
                if neg:
                    nrc = f"0x{neg[0]:02X}"
                    status = "unsupported"
                    break
                prefix = f"46{base:02X}"
                responses = parse_ecu_responses(raw, prefix, protocol=self.protocol)
                any_more = False
                matched = False
                for resp in responses:
                    data = resp["payload"]
                    if len(data) < 4:
                        continue
                    matched = True
                    mask = (data[0] << 24) | (data[1] << 16) | (data[2] << 8) | data[3]
                    for i in range(32):
                        if mask & (1 << (31 - i)):
                            mid = base + i + 1
                            if mid % 0x20 != 0 and mid not in supported_mids:
                                supported_mids.append(mid)
                    if mask & 1:
                        any_more = True
                if not matched or not any_more:
                    break

            if not supported_mids:
                return {
                    "protocol_mode": "can" if is_can else "legacy_non_can",
                    "status": status if nrc else "unsupported",
                    "nrc": nrc,
                    "supported_mids": [],
                    "queried_mids": [],
                    "truncated": False,
                    "tests": [],
                    "parse_errors": [],
                }

            for mid in supported_mids:
                cmd = f"06{mid:02X}"
                raw = await self.transport.send_command(cmd, timeout=2.2)
                prefix = f"46{mid:02X}"
                for resp in parse_ecu_responses(raw, prefix, protocol=self.protocol):
                    if is_can:
                        rec_tests, rec_errs = parse_mode06_can_payload(
                            mid, resp["payload"], ecu_id=resp["ecu_id"]
                        )
                        tests.extend(rec_tests)
                        parse_errors.extend(rec_errs)
                    else:
                        tests.extend(
                            parse_mode06_legacy_payload(
                                mid, resp["payload"], ecu_id=resp["ecu_id"]
                            )
                        )
        finally:
            if headers_on:
                await self._set_headers_mode(False)

        return {
            "protocol_mode": "can" if is_can else "legacy_non_can",
            "status": "ok",
            "nrc": None,
            "supported_mids": [f"0x{m:02X}" for m in supported_mids],
            "queried_mids": [f"0x{m:02X}" for m in supported_mids],
            "truncated": False,
            "tests": tests,
            "parse_errors": parse_errors,
        }

    async def read_vin(self) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        headers_on = await self._set_headers_mode(True)
        try:
            raw = await self.transport.send_command("0902", timeout=2.5)
        finally:
            if headers_on:
                await self._set_headers_mode(False)
        data = parse_hex_bytes(raw, "4902", protocol=self.protocol)
        raw_vin = ""
        if data:
            payload = data[1:] if (len(data) >= 18 and data[0] < 0x20) else data
            chars = [chr(b) for b in payload if 0x20 <= b <= 0x7E]
            raw_vin = "".join(chars).strip()
        if raw_vin:
            info = lookup_vin_info(raw_vin)
            if info["masked_vin"]:
                # Store ONLY the masked VIN and non-identifying metadata (never chars 11-17 serial).
                self.vin = info["masked_vin"]
                self.vin_info = info
                if self.vehicle == "generic" and info.get("matched_profile"):
                    self.vehicle = info["matched_profile"]
        return {
            "vin": self.vin or None,
            "vin_info": self.vin_info or None,
            "matched_profile": self.vin_info.get("matched_profile") if self.vin_info else None,
            "capabilities": self._capabilities_dict(),
        }

    async def clear_dtcs(self) -> str:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        return await self.transport.send_command("04", timeout=3.0)
