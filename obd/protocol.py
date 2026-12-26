import re
from typing import Any, Dict, List, Optional, Tuple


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

    b0, b1, b2 = raw_bytes[0], raw_bytes[1], raw_bytes[2]
    is_iso9141 = b0 == 0x48 and b1 == 0x6B
    is_kwp = 0x80 <= b0 <= 0xBF and b1 == 0xF1
    if not (is_iso9141 or is_kwp):
        return None

    checksum_ok = (sum(raw_bytes[:-1]) & 0xFF) == raw_bytes[-1]
    data_bytes = raw_bytes[3:-1]
    if is_kwp:
        fmt_len = b0 & 0x3F
        if 0 < fmt_len <= len(data_bytes):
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


def _parse_can_isotp(lines: List[str], prefix_up: str) -> Optional[List[Dict[str, Any]]]:
    """Parse ATH1 CAN ISO-TP frames (spaced ATS1 or unspaced ATS0). Returns None if no CAN headers."""
    can_frames: List[Tuple[str, str]] = []
    for ln in lines:
        parsed_can = _parse_can_isotp_line(ln)
        if parsed_can is not None:
            can_frames.append(parsed_can)
    if not can_frames:
        return None

    isotp_state: Dict[str, Dict[str, Any]] = {}
    assembled: List[Tuple[str, str]] = []
    for ecu_id, rest in can_frames:
        pci_hi = int(rest[0], 16)
        if pci_hi == 0:
            sf_len = int(rest[1], 16)
            data_hex = rest[2 : 2 + sf_len * 2]
            if len(data_hex) >= sf_len * 2 and sf_len > 0:
                assembled.append((ecu_id, data_hex))
        elif pci_hi == 1 and len(rest) >= 6:
            total_len = int(rest[1:4], 16)
            data_hex = rest[4:]
            if total_len > 0:
                isotp_state[ecu_id] = {"len": total_len, "hex": data_hex}
                if len(data_hex) >= total_len * 2:
                    assembled.append((ecu_id, data_hex[: total_len * 2]))
                    del isotp_state[ecu_id]
        elif pci_hi == 2 and ecu_id in isotp_state:
            st = isotp_state[ecu_id]
            st["hex"] += rest[2:]
            if len(st["hex"]) >= st["len"] * 2:
                assembled.append((ecu_id, st["hex"][: st["len"] * 2]))
                del isotp_state[ecu_id]

    results: List[Dict[str, Any]] = []
    for ecu_id, data_hex in assembled:
        if _find_aligned_hex_prefix(data_hex, prefix_up) != 0:
            continue
        payload_hex = data_hex[len(prefix_up) :]
        if len(payload_hex) < 2:
            continue
        results.append({"ecu_id": ecu_id, "payload": _bytes_from_hex(payload_hex), "raw_hex": data_hex})
    return results


def _parse_legacy_frames(lines: List[str], prefix_up: str) -> Optional[List[Dict[str, Any]]]:
    """Parse ATH1 ISO 9141-2 / KWP2000 frames. Returns None if no legacy headers seen."""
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
        if _find_aligned_hex_prefix(data_hex, prefix_up) != 0:
            continue
        payload_hex = data_hex[len(prefix_up) :]
        if len(payload_hex) < 2:
            continue
        legacy_results.append({"ecu_id": ecu_id, "payload": _bytes_from_hex(payload_hex), "raw_hex": data_hex})
    return legacy_results if saw_legacy_header else None


def _parse_ath0_frames(lines: List[str], prefix_up: str) -> List[Dict[str, Any]]:
    """Parse ATH0 fallback (single-frame and 0:/1:/2: multi-frame)."""
    buffers: List[str] = []
    current: Optional[str] = None
    in_indexed_multiframe = False
    for ln in lines:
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
        out.append({"ecu_id": None, "payload": _bytes_from_hex(payload_hex), "raw_hex": data_hex})
    return out


def parse_ecu_responses(
    raw: str, expected_prefix: str, protocol: str = ""
) -> List[Dict[str, Any]]:
    """Parse ELM327 responses into ECU-attributed payloads with exact ISO-TP reassembly."""
    error_tokens = ("NO DATA", "ERROR", "UNABLE", "STOPPED", "SEARCHING", "BUSY", "?")
    prefix_up = expected_prefix.upper()
    lines = [ln.strip().upper() for ln in re.split(r"[\r\n]+", raw) if ln.strip()]
    lines = [ln for ln in lines if not any(tok in ln for tok in error_tokens)]
    if not lines:
        return []

    proto_up = (protocol or "").upper()
    is_legacy_proto = bool(proto_up) and ("9141" in proto_up or "14230" in proto_up or "KWP" in proto_up)

    if not is_legacy_proto:
        can_res = _parse_can_isotp(lines, prefix_up)
        if can_res is not None:
            return can_res

    legacy_res = _parse_legacy_frames(lines, prefix_up)
    if legacy_res is not None:
        return legacy_res

    return _parse_ath0_frames(lines, prefix_up)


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


MODE06_UASID_TABLE: Dict[int, Tuple[bool, float, float, str]] = {
    0x01: (False, 1.0, 0.0, "count"),
    0x02: (False, 0.1, 0.0, "count"),
    0x0A: (False, 0.122, 0.0, "mV"),
    0x0B: (False, 0.001, 0.0, "V"),
    0x0E: (False, 0.001, 0.0, "A"),
    0x10: (False, 1.0, 0.0, "ms"),
    0x16: (False, 0.1, -40.0, "°C"),
    0x20: (False, 0.00390625, 0.0, "ratio"),
    0x24: (False, 1.0, 0.0, "count"),
    0x3A: (False, 0.001, 0.0, "g"),
    0x81: (True, 1.0, 0.0, "count"),
    0x83: (True, 0.01, 0.0, "count"),
    0x85: (True, 0.0000305, 0.0, "count"),
    0x9C: (True, 0.01, 0.0, "°"),
    0xFE: (True, 0.25, 0.0, "Pa"),
}


def _to_s16(val_u16: int) -> int:
    return val_u16 - 0x10000 if val_u16 >= 0x8000 else val_u16


def _is_pad_only(data: List[int]) -> bool:
    return all(b in (0x00, 0xFF, 0xAA, 0x55) for b in data)


def parse_mode06_can_payload(
    mid: int, payload: List[int], ecu_id: Optional[str] = None
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Parse an ISO 15765-4 CAN Service $06 response payload (bytes after ``46 <MID>``)."""
    stream = [mid] + list(payload)
    tests: List[Dict[str, Any]] = []
    errors: List[Dict[str, Any]] = []
    i = 0
    while i < len(stream):
        rem = stream[i:]
        if _is_pad_only(rem):
            break
        if len(rem) < 9:
            errors.append({
                "ecu_id": ecu_id,
                "mid": f"0x{mid:02X}",
                "reason": f"Truncated trailing record ({len(rem)} bytes, expected 9)",
                "raw_hex": " ".join(f"{b:02X}" for b in rem),
            })
            break

        block = stream[i : i + 9]
        rec_mid = block[0]
        if rec_mid != mid:
            errors.append({
                "ecu_id": ecu_id,
                "mid": f"0x{mid:02X}",
                "reason": f"Unexpected OBDMID 0x{rec_mid:02X} at offset {i} (expected 0x{mid:02X})",
                "raw_hex": " ".join(f"{b:02X}" for b in rem),
            })
            break

        tid, uasid = block[1], block[2]
        val_u16 = (block[3] << 8) | block[4]
        min_u16 = (block[5] << 8) | block[6]
        max_u16 = (block[7] << 8) | block[8]
        raw_hex = " ".join(f"{b:02X}" for b in block)
        i += 9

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
                passed, status = None, "incomplete"
            elif min_u16 == 0 and max_u16 == 0:
                passed, status = None, "no_limits"
            elif mn_int > mx_int:
                passed, status = None, "invalid_limits"
            else:
                passed = mn_int <= v_int <= mx_int
                status = "pass" if passed else "fail"

        tests.append({
            "ecu_id": ecu_id, "mid": f"0x{mid:02X}", "tid": f"0x{tid:02X}",
            "uasid": f"0x{uasid:02X}", "value": val_out, "min": min_out,
            "max": max_out, "unit": unit, "raw_value": raw_val,
            "raw_min": raw_min, "raw_max": raw_max, "raw_hex": raw_hex,
            "passed": passed, "status": status,
        })
    return tests, errors


def parse_mode06_legacy_payload(
    tid: int, payload: List[int], ecu_id: Optional[str] = None
) -> List[Dict[str, Any]]:
    """Parse non-CAN (ISO 9141-2 / KWP2000) Mode 06 records as raw values without guesswork."""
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
        tests.append({
            "ecu_id": ecu_id, "mid": None, "tid": f"0x{tid:02X}",
            "cid": f"0x{cid:02X}", "is_max_limit": is_max, "uasid": None,
            "value": raw_val, "min": None if is_max else raw_lim,
            "max": raw_lim if is_max else None, "unit": None,
            "raw_value": raw_val, "raw_min": None if is_max else raw_lim,
            "raw_max": raw_lim if is_max else None,
            "raw_hex": " ".join(f"{b:02X}" for b in ([tid] + block)),
            "passed": None, "status": "legacy_raw",
        })
    return tests


def decode_dtc(b1: int, b2: int) -> Optional[str]:
    if b1 == 0 and b2 == 0:
        return None
    prefixes = ["P", "C", "B", "U"]
    first_char = prefixes[(b1 >> 6) & 0x03]
    second_char = str((b1 >> 4) & 0x03)
    return f"{first_char}{second_char}{b1 & 0x0F:X}{b2:02X}"


def extract_dtcs_from_response(
    raw_resp: str, prefix: str, is_can: Optional[bool] = None
) -> List[str]:
    """Parse DTCs from CAN (ISO 15765-4 with count byte) and KWP/ISO9141 (even-byte) responses."""
    found: List[str] = []
    for payload in parse_multi_ecu_hex_bytes(raw_resp, prefix):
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
