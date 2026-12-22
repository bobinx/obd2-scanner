import asyncio
import glob
import math
import random
import re
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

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
        "name": "Maruti Suzuki Alto 800 (0.8L F8D)",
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
        "fast_keys": {"rpm", "speed", "throttle", "engine_load"},
        "preferred_keys": [
            "rpm", "speed", "coolant_temp", "battery_v",
            "throttle", "engine_load", "intake_temp", "map_kpa",
            "timing_adv", "stft", "ltft", "o2_b1s1", "o2_b1s2",
            "fuel_lph", "inst_kml", "trip_km", "trip_fuel_l", "trip_cost_inr",
        ],
    },
    "i20_turbo_dct": {
        "id": "i20_turbo_dct",
        "name": "Hyundai i20 Turbo DCT (1.0L T-GDi)",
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


def parse_hex_bytes(raw: str, expected_prefix: str) -> Optional[List[int]]:
    """Extract data bytes from an ELM327 hex response, ignoring non-hex/error lines."""
    error_tokens = ("NO DATA", "ERROR", "UNABLE", "STOPPED", "SEARCHING", "BUSY", "?")
    prefix_up = expected_prefix.upper()
    for line in re.split(r"[\r\n]+", raw):
        up = line.upper()
        if any(tok in up for tok in error_tokens):
            continue
        cleaned = re.sub(r"[^0-9A-Fa-f]", "", up)
        idx = cleaned.find(prefix_up)
        if idx == -1:
            continue
        payload = cleaned[idx + len(prefix_up) :]
        if len(payload) < 2:
            continue
        return [int(payload[i : i + 2], 16) for i in range(0, len(payload) - (len(payload) % 2), 2)]
    return None


def decode_dtc(b1: int, b2: int) -> Optional[str]:
    if b1 == 0 and b2 == 0:
        return None
    prefixes = ["P", "C", "B", "U"]
    first_char = prefixes[(b1 >> 6) & 0x03]
    second_char = str((b1 >> 4) & 0x03)
    rest = f"{b1 & 0x0F:X}{b2:02X}"
    return f"{first_char}{second_char}{rest}"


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


OBD_PIDS: List[PIDDefinition] = [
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
    PIDDefinition("0114", "o2_b1s1", "O2 Sensor B1S1", "V", _dec_o2, 1),
    PIDDefinition("0115", "o2_b1s2", "O2 Sensor B1S2 (Post-Cat)", "V", _dec_o2, 1),
    PIDDefinition("0144", "equiv_ratio", "Cmd Lambda (Equiv)", "λ", _dec_equiv_ratio, 2),
    PIDDefinition("013C", "cat_temp_b1s1", "Catalyst Temp", "°C", _dec_cat_temp, 2),
    PIDDefinition("0146", "ambient_temp", "Ambient Air Temp", "°C", _dec_temp, 1),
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
            return "4100BE3EB813"
        if c == "0120":
            return "4120A005A001" if is_turbo else "41208005A001"
        if c == "0140":
            return "414048100001" if is_turbo else "414000000000"
        if c == "0160":
            return "416000000000"
        if c == "0101":
            return "410100076500"
        if c == "03":
            return "4300"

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
        self._last_trim_pct: float = 0.0
        self._last_fuel_t: Optional[float] = None
        self.petrol_price_inr: float = 115.0
        self.trip_km: float = 0.0
        self.trip_fuel_l: float = 0.0
        self._can_batch_supported: bool = False
        self._multi_ecu: bool = False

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
        self._last_trim_pct = 0.0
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
            lines = [ln.strip() for ln in re.split(r"[\r\n]+", resp) if ln.strip()]
            matched_any = False
            any_more = False
            ecu_count = max(ecu_count, sum(1 for ln in lines if prefix in ln.replace(" ", "").upper()))
            for ln in lines:
                data = parse_hex_bytes(ln, prefix)
                if not data or len(data) < 4:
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
        self.supported_pids.clear()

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
            batch_cmd = "01" + "".join(p.pid[2:] for p in target_pids[:4]) + ("1" if use_one_suffix else "")
            raw = await self.transport.send_command(batch_cmd, timeout=0.9)
            cleaned = re.sub(r"[^0-9A-Fa-f]", "", raw).upper()
            if cleaned.startswith("41") and not any(tok in raw.upper() for tok in ("NO DATA", "ERROR", "UNABLE", "?")):
                parsed = self._parse_multi_pid(cleaned[2:], target_pids[:4])
                if parsed:
                    metrics.update(parsed)
                    target_pids = target_pids[4:]
                else:
                    self._can_batch_supported = False
            else:
                self._can_batch_supported = False

        for p in target_pids:
            cmd = f"{p.pid}1" if use_one_suffix else p.pid
            raw = await self.transport.send_command(cmd, timeout=0.8)
            if "NO DATA" in raw.upper() or "ERROR" in raw.upper():
                continue
            expected = "41" + p.pid[2:]
            data = parse_hex_bytes(raw, expected)
            if data:
                val = p.decoder(data)
                if val is not None:
                    metrics[p.key] = val

        if "baro_kpa" in metrics:
            self._last_baro_kpa = float(metrics["baro_kpa"])
        if "intake_temp" in metrics:
            self._last_intake_temp = float(metrics["intake_temp"])
        if "map_kpa" in metrics:
            self._last_map_kpa = float(metrics["map_kpa"])
        if "equiv_ratio" in metrics:
            self._last_equiv_ratio = max(0.6, float(metrics["equiv_ratio"]))
        if "stft" in metrics or "ltft" in metrics:
            self._last_trim_pct = float(metrics.get("stft", 0.0)) + float(metrics.get("ltft", 0.0))

        if "map_kpa" in metrics and profile.get("has_turbo"):
            boost_kpa = float(metrics["map_kpa"]) - self._last_baro_kpa
            metrics["boost_psi"] = round(boost_kpa * 0.145038, 2)

        # Fuel flow (L/h), instant efficiency (km/L), and trip cost (INR)
        rpm_val = metrics.get("rpm")
        speed_val = float(metrics.get("speed", 0.0))
        maf_gps = metrics.get("maf_gps")
        if maf_gps is None and rpm_val is not None and self._last_map_kpa is not None:
            disp_l = float(profile.get("displacement_l", 1.0))
            ve = 0.85
            t_k = self._last_intake_temp + 273.15
            # R_air = 0.28705 J/(g·K); kPa * L = J -> result is directly in g/s
            maf_gps = (float(rpm_val) / 120.0) * disp_l * ve * (self._last_map_kpa / (0.28705 * t_k))

        if maf_gps is not None and (rpm_val is None or float(rpm_val) > 100):
            afr = 14.7 * self._last_equiv_ratio
            trim_factor = 1.0 + (self._last_trim_pct / 100.0)
            fuel_gps = (float(maf_gps) / afr) * max(0.7, min(1.3, trim_factor))
            fuel_lph = (fuel_gps / 745.0) * 3600.0
        else:
            fuel_lph = 0.0

        now_t = time.monotonic()
        if self._last_fuel_t is not None:
            dt = min(2.0, max(0.0, now_t - self._last_fuel_t))
            self.trip_km += (speed_val / 3600.0) * dt
            self.trip_fuel_l += (fuel_lph / 3600.0) * dt
        self._last_fuel_t = now_t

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

        metrics["poll_ms"] = round((time.monotonic() - t_start) * 1000.0, 1)
        return metrics

    def _parse_multi_pid(self, hex_body: str, pids: List[PIDDefinition]) -> Dict[str, Any]:
        """Parse concatenated 41 <pid1><data1><pid2><data2>... CAN multi-PID payload."""
        out: Dict[str, Any] = {}
        idx = 0
        pid_set = {p.pid[2:].upper(): p for p in pids}
        while idx + 2 <= len(hex_body):
            code = hex_body[idx : idx + 2]
            idx += 2
            p = pid_set.get(code)
            if not p:
                return {}
            n_bytes = p.n_bytes
            if idx + n_bytes * 2 > len(hex_body):
                break
            chunk = hex_body[idx : idx + n_bytes * 2]
            idx += n_bytes * 2
            data = [int(chunk[i : i + 2], 16) for i in range(0, len(chunk), 2)]
            val = p.decoder(data)
            if val is not None:
                out[p.key] = val
        return out

    async def send_raw(self, cmd: str) -> str:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        return await self.transport.send_command(cmd, timeout=3.0)

    async def read_dtcs(self) -> Dict[str, Any]:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")

        mil_on = False
        dtc_count = 0
        monitors: List[Dict[str, Any]] = []
        raw_0101 = await self.transport.send_command("0101", timeout=2.0)
        b0101 = parse_hex_bytes(raw_0101, "4101")
        if b0101 and len(b0101) >= 4:
            mil_on = bool(b0101[0] & 0x80)
            dtc_count = b0101[0] & 0x7F
            cont_names = ["Misfire", "Fuel System", "Components"]
            for i, name in enumerate(cont_names):
                if b0101[1] & (1 << i):
                    monitors.append({"name": name, "ready": not bool(b0101[1] & (1 << (i + 4)))})
            spark_names = [
                (0, "Catalyst"),
                (1, "Heated Catalyst"),
                (2, "Evap System"),
                (3, "Secondary Air"),
                (5, "O2 Sensor"),
                (6, "O2 Heater"),
                (7, "EGR/VVT"),
            ]
            for bit, name in spark_names:
                if b0101[2] & (1 << bit):
                    monitors.append({"name": name, "ready": not bool(b0101[3] & (1 << bit))})

        raw_03 = await self.transport.send_command("03", timeout=3.0)
        dtcs: List[str] = []
        b03 = parse_hex_bytes(raw_03, "43")
        if b03:
            start = 1 if (len(b03) % 2 == 1) else 0
            for i in range(start, len(b03) - 1, 2):
                code = decode_dtc(b03[i], b03[i + 1])
                if code and code not in dtcs:
                    dtcs.append(code)

        raw_07 = await self.transport.send_command("07", timeout=2.5)
        pending_dtcs: List[str] = []
        b07 = parse_hex_bytes(raw_07, "47")
        if b07:
            start = 1 if (len(b07) % 2 == 1) else 0
            for i in range(start, len(b07) - 1, 2):
                code = decode_dtc(b07[i], b07[i + 1])
                if code and code not in pending_dtcs:
                    pending_dtcs.append(code)

        raw_0a = await self.transport.send_command("0A", timeout=2.0)
        permanent_dtcs: List[str] = []
        b0a = parse_hex_bytes(raw_0a, "4A")
        if b0a:
            start = 1 if (len(b0a) % 2 == 1) else 0
            for i in range(start, len(b0a) - 1, 2):
                code = decode_dtc(b0a[i], b0a[i + 1])
                if code and code not in permanent_dtcs:
                    permanent_dtcs.append(code)

        dist_since_clear = None
        warmups_since_clear = None
        if not self.supported_pids or "0131" in self.supported_pids:
            r31 = await self.transport.send_command("0131", timeout=1.5)
            b31 = parse_hex_bytes(r31, "4131")
            if b31 and len(b31) >= 2:
                dist_since_clear = (b31[0] * 256) + b31[1]
        if not self.supported_pids or "0130" in self.supported_pids:
            r30 = await self.transport.send_command("0130", timeout=1.5)
            b30 = parse_hex_bytes(r30, "4130")
            if b30:
                warmups_since_clear = b30[0]

        return {
            "mil_on": mil_on,
            "dtc_count": dtc_count,
            "dtcs": dtcs,
            "pending_dtcs": pending_dtcs,
            "permanent_dtcs": permanent_dtcs,
            "dist_since_clear_km": dist_since_clear,
            "warmups_since_clear": warmups_since_clear,
            "freeze_frame": await self._read_freeze_frame(),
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

        ff_pids = [
            ("020C00", "420C00", "rpm", lambda b: round(((b[0] * 256) + b[1]) / 4.0, 1) if len(b) >= 2 else None),
            ("020D00", "420D00", "speed", _dec_u8),
            ("020500", "420500", "coolant_temp", _dec_temp),
            ("020400", "420400", "engine_load", _dec_pct),
            ("020B00", "420B00", "map_kpa", _dec_u8),
            ("020600", "420600", "stft", _dec_trim),
            ("020700", "420700", "ltft", _dec_trim),
        ]
        for cmd, prefix, key, dec in ff_pids:
            raw = await self.transport.send_command(cmd, timeout=1.2)
            data = parse_hex_bytes(raw, prefix)
            if data:
                val = dec(data)
                if val is not None:
                    ff[key] = val
        return ff

    async def clear_dtcs(self) -> str:
        if not self.transport:
            raise ConnectionError("Not connected to OBD2 adapter")
        return await self.transport.send_command("04", timeout=3.0)
