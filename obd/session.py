import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Set, Tuple

from obd.faults import FaultEvaluator
from obd.pids import OBD_PIDS, PID_BY_CODE, PIDDefinition, _dec_wb_ma, _dec_wb_v
from obd.profiles import VEHICLE_PROFILES, normalize_custom_profile
from obd.protocol import (
    decode_dtc, extract_dtcs_from_response, parse_ecu_responses,
    parse_hex_bytes, parse_mode06_can_payload, parse_mode06_legacy_payload,
    parse_multi_ecu_hex_bytes, select_primary_ecu,
)
from obd.transports import BLETransport, BaseTransport, SerialTransport, SimulatedTransport

_DIESEL_MONITORS = ((0, "NMHC Cat"), (1, "NOx/SCR"), (3, "Boost Pres"), (5, "Exhaust Gas"), (6, "PM Filter"), (7, "EGR/VVT"))
_SPARK_MONITORS = ((0, "Catalyst"), (1, "Heated Catalyst"), (2, "Evap System"), (3, "Secondary Air"), (5, "O2 Sensor"), (6, "O2 Heater"), (7, "EGR/VVT"))
_FF_PID_NUMS = (0x03, 0x04, 0x05, 0x06, 0x07, 0x0B, 0x0C, 0x0D, 0x0F, 0x10, 0x11, 0x23, 0x42)
STATIC_PIDS = frozenset({"0151"})
SLOW_PIDS = frozenset({"0133", "012F", "0146", "0121", "0130", "0131"})


@dataclass
class SessionRuntimeState:
    last_baro_kpa: float = 101.3
    last_intake_temp: float = 35.0
    last_map_kpa: Optional[float] = None
    last_equiv_ratio: float = 1.0
    last_stft: float = 0.0
    last_ltft: float = 0.0
    last_trim_pct: float = 0.0
    last_fuel_status: Optional[str] = None
    last_fuel_t: Optional[float] = None
    trip_km: float = 0.0
    trip_fuel_l: float = 0.0
    can_batch_supported: bool = False
    multi_ecu: bool = False
    cached_dist_since_clear: Optional[int] = None
    cached_dist_ecu: Optional[str] = None
    cached_dist_by_ecu: Dict[str, int] = field(default_factory=dict)
    cached_warmups: Optional[int] = None
    cached_warmups_ecu: Optional[str] = None
    cached_warmups_by_ecu: Dict[str, int] = field(default_factory=dict)
    cap_ignition: Optional[str] = None
    cap_fuel_type: Optional[str] = None
    cap_direct_injection: Optional[bool] = None
    cap_turbo_detected: Optional[bool] = None
    polled_static_pids: Set[str] = field(default_factory=set)
    polled_slow_pids: Set[str] = field(default_factory=set)
    dead_pids: Set[str] = field(default_factory=set)


class TripFuelEstimator:
    """Computes speed-density MAF fallback, DFCO state, fuel rate, and trip totals."""

    _FUEL_PROPS: Dict[str, Tuple[float, float]] = {"petrol": (14.7, 745.0), "e20": (13.5, 755.0), "diesel": (14.5, 835.0)}

    @classmethod
    def update(cls, rt: SessionRuntimeState, metrics: Dict[str, Any], profile: Dict[str, Any], petrol_price_inr: float) -> None:
        specs = profile.get("specs", {})
        stoich_afr, fuel_density = cls._FUEL_PROPS.get(str(specs.get("fuel", "petrol")).lower(), (14.7, 745.0))
        rpm_val = metrics.get("rpm")
        speed_val = float(metrics.get("speed", 0.0))
        throttle_val = metrics.get("throttle")
        maf_gps = metrics.get("maf_gps")
        if maf_gps is None and rpm_val is not None and rt.last_map_kpa is not None:
            disp_l = float(profile.get("displacement_l", 1.0))
            base_ve = float(specs.get("ve", 0.85))
            ve_low = max(0.55, base_ve * (0.60 / 0.85))
            if rt.last_map_kpa < 40.0:
                ve = ve_low
            elif rt.last_map_kpa >= 85.0:
                ve = base_ve
            else:
                ve = ve_low + ((rt.last_map_kpa - 40.0) / 45.0) * (base_ve - ve_low)
            maf_gps = (float(rpm_val) / 120.0) * disp_l * ve * (rt.last_map_kpa / (0.28705 * (rt.last_intake_temp + 273.15)))

        is_dfco = (
            rt.last_fuel_status == "OL-Drive" and (throttle_val is None or float(throttle_val) < 15.0)
        ) or (
            throttle_val is not None and float(throttle_val) < 3.0
            and rpm_val is not None and float(rpm_val) > 1200.0 and speed_val > 15.0
        )

        if is_dfco:
            fuel_lph = 0.0
        elif maf_gps is not None and (rpm_val is None or float(rpm_val) > 100):
            afr = stoich_afr * rt.last_equiv_ratio
            trim_factor = max(0.7, min(1.3, 1.0 + (rt.last_trim_pct / 100.0)))
            fuel_lph = ((float(maf_gps) / afr) * trim_factor / fuel_density) * 3600.0
        else:
            fuel_lph = 0.0

        now_t = time.monotonic()
        if rt.last_fuel_t is not None:
            dt = min(2.0, max(0.0, now_t - rt.last_fuel_t))
            rt.trip_km += (speed_val / 3600.0) * dt
            rt.trip_fuel_l += (fuel_lph / 3600.0) * dt
        rt.last_fuel_t = now_t

        metrics["dfco"] = is_dfco
        metrics["fuel_lph"] = round(fuel_lph, 2)
        metrics["inst_kml"] = round(speed_val / fuel_lph, 2) if (speed_val > 2.0 and fuel_lph > 0.05) else 0.0
        metrics["trip_km"] = round(rt.trip_km, 3)
        metrics["trip_fuel_l"] = round(rt.trip_fuel_l, 4)
        metrics["trip_avg_kml"] = round(rt.trip_km / rt.trip_fuel_l, 2) if rt.trip_fuel_l > 0.0005 else 0.0
        metrics["trip_cost_inr"] = round(rt.trip_fuel_l * petrol_price_inr, 2)


class OBD2Session:
    def __init__(self) -> None:
        self.transport: Optional[BaseTransport] = None
        self.mode: str = "disconnected"
        self.address: str = ""
        self.vehicle: str = "generic"
        self._custom_profile: Optional[Dict[str, Any]] = None
        self.elm_version: str = ""
        self.protocol: str = ""
        self.supported_pids: set[str] = set()
        self.last_error: Optional[str] = None
        self.petrol_price_inr: float = 115.0
        self._rt = SessionRuntimeState()
        self.fault_evaluator = FaultEvaluator()

    def reset_trip(self) -> None:
        self._rt.trip_km = 0.0
        self._rt.trip_fuel_l = 0.0
        self._rt.last_fuel_t = None

    @property
    def is_connected(self) -> bool:
        return self.transport is not None

    async def connect(
        self, mode: str, address: str = "", baudrate: int = 38400,
        vehicle: str = "i20_turbo_dct", custom_profile: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        await self.disconnect()
        self.last_error = None
        if custom_profile is not None:
            vid = str(vehicle or "").strip() or "custom"
            self.vehicle = vid
            self._custom_profile = normalize_custom_profile(vid, custom_profile)
        else:
            self.vehicle = vehicle if vehicle in VEHICLE_PROFILES else "generic"
            self._custom_profile = None
        self._rt = SessionRuntimeState()
        self.fault_evaluator.reset()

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
        self.transport, self.mode, self.address = transport, mode, address
        try:
            atz = await transport.send_command("ATZ", timeout=2.5)
            self.elm_version = atz.splitlines()[-1] if atz else "ELM327"
            for at_cmd in ("ATE0", "ATL0", "ATS0", "ATH0", "ATAT2", "ATSP0"):
                await transport.send_command(at_cmd, timeout=1.5)
            self.supported_pids = await self._discover_supported_pids()
            self.protocol = await transport.send_command("ATDP", timeout=1.5)
            self._rt.can_batch_supported = "CAN" in self.protocol.upper()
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
            resp = await self.transport.send_command(base, timeout=6.0 if base == "0100" else 2.0)
            ecu_responses = parse_multi_ecu_hex_bytes(resp, "41" + base[2:])
            matched_any, any_more = False, False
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
        self._rt.multi_ecu = ecu_count > 1
        return supported

    async def disconnect(self) -> None:
        if self.transport:
            await self.transport.close()
        self.transport, self.mode, self.address = None, "disconnected", ""
        self._custom_profile = None
        self.elm_version, self.protocol = "", ""
        self._rt = SessionRuntimeState()
        self.supported_pids.clear()
        self.fault_evaluator.reset()

    def _capabilities_dict(self) -> Dict[str, Any]:
        return {
            "ignition": self._rt.cap_ignition,
            "fuel_type": self._rt.cap_fuel_type,
            "direct_injection": self._rt.cap_direct_injection,
            "turbo_detected": self._rt.cap_turbo_detected,
            "has_maf": "0110" in self.supported_pids,
            "has_baro": "0133" in self.supported_pids,
            "has_rail_pressure": "0123" in self.supported_pids,
            "has_o2_b1s2": "0115" in self.supported_pids,
        }

    def _active_profile(self) -> Dict[str, Any]:
        if self._custom_profile is not None:
            return self._custom_profile
        return VEHICLE_PROFILES.get(self.vehicle, VEHICLE_PROFILES["generic"])

    def status(self) -> Dict[str, Any]:
        raw_profile = self._active_profile()
        return {
            "connected": self.is_connected, "mode": self.mode, "address": self.address,
            "vehicle": self.vehicle,
            "vehicle_profile": {**raw_profile, "fast_keys": sorted(raw_profile.get("fast_keys", ()))},
            "elm_version": self.elm_version, "protocol": self.protocol,
            "capabilities": self._capabilities_dict(),
            "supported_pids": sorted(self.supported_pids),
            "supported_pid_count": len(self.supported_pids),
            "petrol_price_inr": self.petrol_price_inr, "last_error": self.last_error,
        }

    def _update_runtime_from_metrics(self, metrics: Dict[str, Any], profile: Dict[str, Any]) -> None:
        rt = self._rt
        if rt.multi_ecu:
            for key, val, ecu, by_ecu in (
                ("dist_since_clear", rt.cached_dist_since_clear, rt.cached_dist_ecu, rt.cached_dist_by_ecu),
                ("warmups_since_clear", rt.cached_warmups, rt.cached_warmups_ecu, rt.cached_warmups_by_ecu),
            ):
                if val is not None:
                    out_key = "dist_since_clear_km" if key == "dist_since_clear" else key
                    metrics[out_key] = val
                    if ecu:
                        metrics[f"{key}_ecu"] = ecu
                    if len(by_ecu) > 1:
                        metrics[f"{key}_by_ecu"] = dict(by_ecu)
        if "baro_kpa" in metrics:
            rt.last_baro_kpa = float(metrics["baro_kpa"])
        if "intake_temp" in metrics:
            rt.last_intake_temp = float(metrics["intake_temp"])
        if "map_kpa" in metrics:
            rt.last_map_kpa = float(metrics["map_kpa"])
        if "equiv_ratio" in metrics:
            rt.last_equiv_ratio = max(0.6, float(metrics["equiv_ratio"]))
        if "stft" in metrics:
            rt.last_stft = float(metrics["stft"])
        if "ltft" in metrics:
            rt.last_ltft = float(metrics["ltft"])
        if "stft" in metrics or "ltft" in metrics:
            rt.last_trim_pct = rt.last_stft + rt.last_ltft
        if "fuel_status" in metrics:
            rt.last_fuel_status = str(metrics["fuel_status"])
        if "fuel_type" in metrics:
            rt.cap_fuel_type = str(metrics["fuel_type"])
        if "rail_pressure_kpa" in metrics and float(metrics["rail_pressure_kpa"]) > 2000.0:
            rt.cap_direct_injection = True
        if "map_kpa" in metrics:
            boost_kpa = float(metrics["map_kpa"]) - rt.last_baro_kpa
            if boost_kpa > 15.0:
                rt.cap_turbo_detected = True
            if profile.get("has_turbo"):
                metrics["boost_psi"] = round(boost_kpa * 0.145038, 2)

    async def poll_live(
        self,
        fast_only: bool = False,
        include_slow: bool = False,
        only_keys: Optional[Set[str]] = None,
    ) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        t_start = time.monotonic()
        profile = self._active_profile()
        fast_keys = profile["fast_keys"]
        metrics: Dict[str, Any] = {"timestamp": time.time()}
        is_can_hw = self._rt.can_batch_supported and self.mode != "sim"
        use_one_suffix = is_can_hw and not self._rt.multi_ecu
        active_pids = [
            p for p in OBD_PIDS
            if p.pid not in self._rt.dead_pids
            and (not self.supported_pids or p.pid in self.supported_pids)
            and (p.pid not in STATIC_PIDS or p.pid not in self._rt.polled_static_pids)
            and (only_keys is None or p.key in only_keys)
        ]
        # Avoid polling both 0124 and 0134 when both share o2_b1s1_wb_lambda.
        if any(p.pid == "0124" for p in active_pids):
            active_pids = [p for p in active_pids if p.pid != "0134"]
        if only_keys is not None:
            eligible_pids = [
                p for p in active_pids
                if include_slow or p.pid not in SLOW_PIDS or p.pid not in self._rt.polled_slow_pids
            ]
            fast_subset = [p for p in eligible_pids if p.key in fast_keys]
            target_pids = fast_subset if (fast_only and fast_subset) else eligible_pids
        else:
            target_pids = [
                p for p in active_pids
                if (p.key in fast_keys if fast_only else (include_slow or p.pid not in SLOW_PIDS))
            ]
        if is_can_hw and (fast_only or only_keys is not None) and len(target_pids) > 1:
            batch = target_pids[:4]
            batch_suffix = "1" if (use_one_suffix and (1 + sum(1 + p.n_bytes for p in batch)) <= 7) else ""
            raw = await self.transport.send_command("01" + "".join(p.pid[2:] for p in batch) + batch_suffix, timeout=0.9)
            if not any(tok in raw.upper() for tok in ("NO DATA", "ERROR", "UNABLE", "?")):
                data_41 = parse_hex_bytes(raw, "41")
                parsed = self._parse_multi_pid(data_41, batch) if data_41 else {}
                if parsed:
                    metrics.update(parsed)
                    for bp in batch:
                        if bp.pid in SLOW_PIDS:
                            self._rt.polled_slow_pids.add(bp.pid)
                    target_pids = target_pids[4:]
                else:
                    self._rt.can_batch_supported = False
            else:
                self._rt.can_batch_supported = False

        for p in target_pids:
            if self._rt.multi_ecu and p.pid in ("0130", "0131"):
                continue
            allow_one = use_one_suffix and p.pid not in ("0101", "0130", "0131") and (1 + 1 + p.n_bytes) <= 7
            raw = await self.transport.send_command(f"{p.pid}1" if allow_one else p.pid, timeout=0.8)
            raw_upper = raw.upper()
            if p.pid in STATIC_PIDS:
                self._rt.polled_static_pids.add(p.pid)
            if p.pid in SLOW_PIDS:
                self._rt.polled_slow_pids.add(p.pid)
            if any(tok in raw_upper for tok in ("NO DATA", "ERROR", "7F 01 11", "7F 01 12", "7F0111", "7F0112")):
                self._rt.dead_pids.add(p.pid)
                continue
            data = parse_hex_bytes(raw, "41" + p.pid[2:], protocol=self.protocol)
            if data:
                self._apply_pid_result(p, data, metrics)

        self._update_runtime_from_metrics(metrics, profile)
        TripFuelEstimator.update(self._rt, metrics, profile, self.petrol_price_inr)
        if not fast_only and (only_keys is None or "battery_v" in only_keys):
            rv = await self.transport.send_command("ATRV", timeout=0.8)
            m = re.search(r"(\d+\.\d+|\d+)", rv)
            if m:
                metrics["battery_v"] = float(m.group(1))
        alerts, timeline = self.fault_evaluator.evaluate(metrics, profile)
        metrics["alerts"], metrics["fault_timeline"] = alerts, timeline
        metrics["poll_ms"] = round((time.monotonic() - t_start) * 1000.0, 1)
        return metrics

    @staticmethod
    def _apply_pid_result(p: PIDDefinition, data: List[int], out: Dict[str, Any]) -> None:
        val = p.decoder(data)
        if val is not None:
            out[p.key] = val
        if p.key in ("o2_b1s1", "o2_b1s2") and len(data) >= 2 and data[1] != 0xFF:
            out[f"{p.key}_stft"] = round((data[1] - 128) * 100.0 / 128.0, 1)
        if p.pid == "0124" and len(data) >= 4:
            v = _dec_wb_v(data)
            if v is not None:
                out["o2_b1s1_wb_v"] = v
        if p.pid == "0134" and len(data) >= 4:
            ma = _dec_wb_ma(data)
            if ma is not None:
                out["o2_b1s1_wb_ma"] = ma

    def _parse_multi_pid(self, data_bytes: List[int], pids: List[PIDDefinition]) -> Dict[str, Any]:
        """Parse concatenated 41 <pid1><data1><pid2><data2>... CAN multi-PID payload."""
        out: Dict[str, Any] = {}
        idx, pid_set = 0, {int(p.pid[2:], 16): p for p in pids}
        while idx < len(data_bytes):
            p = pid_set.get(data_bytes[idx])
            idx += 1
            if not p:
                return {}
            if idx + p.n_bytes > len(data_bytes):
                break
            self._apply_pid_result(p, data_bytes[idx : idx + p.n_bytes], out)
            idx += p.n_bytes
        return out

    async def send_raw(self, cmd: str) -> str:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        return await self.transport.send_command(cmd, timeout=3.0)

    async def _set_headers_mode(self, enabled: bool) -> bool:
        if not self.transport or self.mode == "sim":
            return False
        r1 = await self.transport.send_command("ATH1" if enabled else "ATH0", timeout=1.0)
        r2 = await self.transport.send_command("ATS1" if enabled else "ATS0", timeout=1.0)
        return ("ERROR" not in r1.upper() and "?" not in r1) and ("ERROR" not in r2.upper() and "?" not in r2)

    async def read_mil_status(self) -> Optional[Dict[str, Any]]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        b0101 = parse_hex_bytes(await self.transport.send_command("0101", timeout=2.0), "4101", protocol=self.protocol)
        if b0101 and len(b0101) >= 4:
            return {"mil_on": bool(b0101[0] & 0x80), "dtc_count": b0101[0] & 0x7F}
        return None

    async def _read_ecu_pid(self, pid_cmd: str, resp_prefix: str, n_bytes: int) -> Tuple[Optional[int], Optional[str], Dict[str, int]]:
        """Read an integer PID with multi-ECU attribution (used for 0131 / 0130)."""
        assert self.transport is not None
        val: Optional[int] = None
        ecu: Optional[str] = None
        by_ecu: Dict[str, int] = {}
        if self.supported_pids and pid_cmd not in self.supported_pids:
            return val, ecu, by_ecu
        resps = parse_ecu_responses(await self.transport.send_command(pid_cmd, timeout=1.5), resp_prefix, protocol=self.protocol)
        if any(r["ecu_id"] is not None for r in resps):
            for r in resps:
                pl = r["payload"]
                if r["ecu_id"] is not None and len(pl) >= n_bytes:
                    by_ecu[r["ecu_id"]] = (pl[0] * 256 + pl[1]) if n_bytes == 2 else pl[0]
            ecu, val = select_primary_ecu(by_ecu)
            if len(by_ecu) > 1:
                self._rt.multi_ecu = True
        elif resps and len(resps[0]["payload"]) >= n_bytes:
            pl = resps[0]["payload"]
            val = (pl[0] * 256 + pl[1]) if n_bytes == 2 else pl[0]
        return val, ecu, by_ecu

    async def read_dtcs(self) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        mil_on, dtc_count, monitors = False, 0, []
        headers_on = await self._set_headers_mode(True)
        try:
            b0101 = parse_hex_bytes(await self.transport.send_command("0101", timeout=2.0), "4101", protocol=self.protocol)
            if b0101 and len(b0101) >= 4:
                mil_on, dtc_count = bool(b0101[0] & 0x80), b0101[0] & 0x7F
                for i, name in enumerate(("Misfire", "Fuel System", "Components")):
                    if b0101[1] & (1 << i):
                        monitors.append({"name": name, "ready": not bool(b0101[1] & (1 << (i + 4)))})
                is_diesel = bool(b0101[1] & 0x08)
                self._rt.cap_ignition = "compression" if is_diesel else "spark"
                for bit, name in (_DIESEL_MONITORS if is_diesel else _SPARK_MONITORS):
                    if b0101[2] & (1 << bit):
                        monitors.append({"name": name, "ready": not bool(b0101[3] & (1 << bit))})

            is_can: Optional[bool] = ("CAN" in self.protocol.upper()) if self.protocol else None
            raw_03 = await self.transport.send_command("03", timeout=3.0)
            dtcs = extract_dtcs_from_response(raw_03, "43", is_can=is_can)
            pending_dtcs = extract_dtcs_from_response(await self.transport.send_command("07", timeout=2.5), "47", is_can=is_can)
            permanent_dtcs = extract_dtcs_from_response(await self.transport.send_command("0A", timeout=2.0), "4A", is_can=is_can)
            dist_since_clear, dist_ecu, dist_by_ecu = await self._read_ecu_pid("0131", "4131", 2)
            warmups_since_clear, warmups_ecu, warmups_by_ecu = await self._read_ecu_pid("0130", "4130", 1)
            freeze_frame = await self._read_freeze_frame()
        finally:
            if headers_on:
                await self._set_headers_mode(False)

        if dist_since_clear is not None:
            self._rt.cached_dist_since_clear, self._rt.cached_dist_ecu, self._rt.cached_dist_by_ecu = dist_since_clear, dist_ecu, dict(dist_by_ecu)
        if warmups_since_clear is not None:
            self._rt.cached_warmups, self._rt.cached_warmups_ecu, self._rt.cached_warmups_by_ecu = warmups_since_clear, warmups_ecu, dict(warmups_by_ecu)

        return {
            "captured_at": time.time(), "mil_on": mil_on, "dtc_count": dtc_count,
            "dtcs": dtcs, "pending_dtcs": pending_dtcs, "permanent_dtcs": permanent_dtcs,
            "dist_since_clear_km": dist_since_clear, "dist_since_clear_ecu": dist_ecu, "dist_since_clear_by_ecu": dist_by_ecu,
            "warmups_since_clear": warmups_since_clear, "warmups_since_clear_ecu": warmups_ecu, "warmups_since_clear_by_ecu": warmups_by_ecu,
            "freeze_frame": freeze_frame, "monitors": monitors, "raw": raw_03,
        }

    async def _read_freeze_frame(self) -> Dict[str, Any]:
        if not self.transport:
            return {}
        b0202 = parse_hex_bytes(await self.transport.send_command("020200", timeout=1.5), "420200")
        code = decode_dtc(b0202[0], b0202[1]) if (b0202 and len(b0202) >= 2) else None
        if not code:
            return {}
        ff: Dict[str, Any] = {"dtc": code}
        supported_ff_pids: set[int] = set()
        b0200 = parse_hex_bytes(await self.transport.send_command("020000", timeout=1.5), "420000")
        if b0200 and len(b0200) >= 4:
            mask = (b0200[0] << 24) | (b0200[1] << 16) | (b0200[2] << 8) | b0200[3]
            supported_ff_pids = {i + 1 for i in range(32) if mask & (1 << (31 - i))}
        for pid_num in _FF_PID_NUMS:
            if supported_ff_pids and pid_num <= 0x20 and pid_num not in supported_ff_pids:
                continue
            pdef = PID_BY_CODE[f"01{pid_num:02X}"]
            data = parse_hex_bytes(await self.transport.send_command(f"02{pid_num:02X}00", timeout=1.2), f"42{pid_num:02X}00")
            if data:
                val = pdef.decoder(data)
                if val is not None:
                    ff[pdef.key] = val
        return ff

    async def read_mode06(self) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        is_can = "CAN" in (self.protocol or "").upper()
        supported_mids: List[int] = []
        tests: List[Dict[str, Any]] = []
        parse_errors: List[Dict[str, Any]] = []
        nrc, status = None, "ok"
        headers_on = await self._set_headers_mode(True)
        try:
            for base in (0x00, 0x20, 0x40, 0x60, 0x80, 0xA0, 0xC0, 0xE0):
                any_more, matched = False, False
                max_attempts = 2 if base == 0x00 else 1
                for attempt in range(max_attempts):
                    raw = await self.transport.send_command(f"06{base:02X}", timeout=2.5)
                    neg = parse_hex_bytes(raw, "7F06", protocol=self.protocol)
                    if neg:
                        nrc, status = f"0x{neg[0]:02X}", "unsupported"
                        break
                    for resp in parse_ecu_responses(raw, f"46{base:02X}", protocol=self.protocol):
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
                    if matched or nrc is not None or attempt + 1 >= max_attempts:
                        break
                    await asyncio.sleep(0.1)
                if nrc is not None or not matched or not any_more:
                    break

            if not supported_mids:
                return {
                    "protocol_mode": "can" if is_can else "legacy_non_can",
                    "status": status if nrc else "unsupported", "nrc": nrc,
                    "supported_mids": [], "queried_mids": [], "truncated": False, "tests": [], "parse_errors": [],
                }

            for mid in supported_mids:
                raw = await self.transport.send_command(f"06{mid:02X}", timeout=2.2)
                for resp in parse_ecu_responses(raw, f"46{mid:02X}", protocol=self.protocol):
                    if is_can:
                        rec_tests, rec_errs = parse_mode06_can_payload(mid, resp["payload"], ecu_id=resp["ecu_id"])
                        tests.extend(rec_tests)
                        parse_errors.extend(rec_errs)
                    else:
                        tests.extend(parse_mode06_legacy_payload(mid, resp["payload"], ecu_id=resp["ecu_id"]))
        finally:
            if headers_on:
                await self._set_headers_mode(False)

        return {
            "protocol_mode": "can" if is_can else "legacy_non_can", "status": "ok", "nrc": None,
            "supported_mids": [f"0x{m:02X}" for m in supported_mids],
            "queried_mids": [f"0x{m:02X}" for m in supported_mids],
            "truncated": False, "tests": tests, "parse_errors": parse_errors,
        }

    async def clear_dtcs(self) -> str:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        return await self.transport.send_command("04", timeout=3.0)
