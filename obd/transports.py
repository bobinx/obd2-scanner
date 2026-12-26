import asyncio
import glob
import math
import random
import time
from dataclasses import dataclass
from typing import Any, Callable, Dict, List, Optional

import serial
from bleak import BleakClient, BleakScanner

# Common BLE UART/OBD2 GATT service UUIDs used by ELM327 BLE adapters
BLE_CANDIDATE_SERVICES = {
    "0000fff0-0000-1000-8000-00805f9b34fb",
    "0000ffe0-0000-1000-8000-00805f9b34fb",
    "000018f0-0000-1000-8000-00805f9b34fb",
    "e7810a71-73ae-499d-8c15-faa9aef0c3f2",
    "49535343-fe7d-4ae5-8fa9-9fafd205e455",
}


def list_serial_ports() -> List[Dict[str, str]]:
    """List serial ports across platforms, prioritizing likely OBD2/Bluetooth devices."""
    ports: List[tuple[str, str]] = []
    try:
        from serial.tools import list_ports

        for info in list_ports.comports():
            ports.append((info.device, info.description or info.device))
    except Exception:
        pass

    if not ports:
        for p in sorted(glob.glob("/dev/cu.*")):
            ports.append((p, p.replace("/dev/cu.", "")))

    results = []
    for dev, desc in ports:
        name = dev.replace("/dev/cu.", "")
        if name in ("debug-console", "wlan-debug"):
            continue
        hay = f"{name} {desc}".lower()
        likely = any(k in hay for k in ("obd", "elm", "modaxe", "vlink", "spp"))
        if name == "Bluetooth-Incoming-Port":
            likely = False
        results.append(
            {
                "mode": "serial",
                "address": dev,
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


@dataclass
class _SimSnapshot:
    t: float
    is_turbo: bool
    pedal: float
    rpm: float
    speed: float
    coolant: float
    load: float
    intake: float
    map_kpa: float
    baro: float
    maf: float
    rail_kpa: float
    timing: float
    stft: float
    ltft: float
    o2: float
    cat_temp: float
    oil_temp: float
    ambient: float
    equiv: float


def _sim_vin(is_turbo: bool) -> str:
    vin = "MALBM51BLMM123456" if is_turbo else "MA3EUA61S00123456"
    payload = [0x49, 0x02, 0x01] + [ord(ch) for ch in vin]
    lines = [f"{len(payload):03X}"]
    for idx, chunk in enumerate((payload[:6], payload[6:13], payload[13:20])):
        lines.append(f"{idx}: " + " ".join(f"{b:02X}" for b in chunk))
    return "\r\n".join(lines)


_STATIC_SIM_RESPONSES: Dict[str, str] = {
    "ATZ": "ELM327 v2.2",
    "ATDP": "ISO 15765-4 (CAN 11/500)",
    "0160": "416000000000",
    "0101": "410100076500",
    "03": "4300",
    "07": "4700",
    "0A": "4A00",
    "0600": "4600C0000000",
    "0601": (
        "01C\r\n"
        "0: 46 01 01 0A 01 00 00 C8\r\n"
        "1: 01 F4 01 02 0A 01 50 00\r\n"
        "2: 64 02 58 01 03 0B 00 00\r\n"
        "3: 00 00 00 00"
    ),
    "0602": "4602010B019000640258",
    "0103": "41030200",
    "0142": "41423710",
    "012F": "412FA6",
    "0115": "411570FF",
    "0121": "41210000",
    "0130": "41300C",
    "0131": "413101F4",
}

_PID_SIM_ENCODERS: Dict[str, Callable[[_SimSnapshot], Optional[str]]] = {
    "011F": lambda s: f"411F{(int(s.t) >> 8) & 0xFF:02X}{int(s.t) & 0xFF:02X}" if s.is_turbo else None,
    "010C": lambda s: f"410C{(int(s.rpm * 4) >> 8) & 0xFF:02X}{int(s.rpm * 4) & 0xFF:02X}",
    "010D": lambda s: f"410D{int(s.speed) & 0xFF:02X}",
    "0105": lambda s: f"4105{int(s.coolant + 40) & 0xFF:02X}",
    "0111": lambda s: f"4111{int(s.pedal * 255 / 100) & 0xFF:02X}",
    "0149": lambda s: f"4149{int(s.pedal * 255 / 100) & 0xFF:02X}" if s.is_turbo else None,
    "0104": lambda s: f"4104{int(s.load * 255 / 100) & 0xFF:02X}",
    "010F": lambda s: f"410F{int(s.intake + 40) & 0xFF:02X}",
    "010B": lambda s: f"410B{min(255, int(s.map_kpa)) & 0xFF:02X}",
    "0133": lambda s: f"4133{int(s.baro) & 0xFF:02X}" if s.is_turbo else None,
    "0110": lambda s: f"4110{(int(s.maf * 100) >> 8) & 0xFF:02X}{int(s.maf * 100) & 0xFF:02X}" if s.is_turbo else None,
    "0123": lambda s: f"4123{(int(s.rail_kpa / 10) >> 8) & 0xFF:02X}{int(s.rail_kpa / 10) & 0xFF:02X}" if s.is_turbo else None,
    "010E": lambda s: f"410E{int((s.timing + 64) * 2) & 0xFF:02X}",
    "0106": lambda s: f"4106{int((s.stft * 128 / 100) + 128) & 0xFF:02X}",
    "0107": lambda s: f"4107{int((s.ltft * 128 / 100) + 128) & 0xFF:02X}",
    "0114": lambda s: f"4114{int(s.o2 * 200) & 0xFF:02X}FF",
    "0124": lambda s: (
        f"4124{(int(s.equiv * 65536 / 2) >> 8) & 0xFF:02X}{int(s.equiv * 65536 / 2) & 0xFF:02X}3000"
        if s.is_turbo else None
    ),
    "0134": lambda s: (
        f"4134{(int(s.equiv * 65536 / 2) >> 8) & 0xFF:02X}{int(s.equiv * 65536 / 2) & 0xFF:02X}8000"
        if s.is_turbo else None
    ),
    "0143": lambda s: (
        f"4143{(int(s.load * 1.15 * 255 / 100) >> 8) & 0xFF:02X}{int(s.load * 1.15 * 255 / 100) & 0xFF:02X}"
        if s.is_turbo else None
    ),
    "0144": lambda s: f"4144{(int(s.equiv * 65536 / 2) >> 8) & 0xFF:02X}{int(s.equiv * 65536 / 2) & 0xFF:02X}" if s.is_turbo else None,
    "0145": lambda s: f"4145{int(max(0.0, s.pedal - 10.0) * 255 / 100) & 0xFF:02X}" if s.is_turbo else None,
    "013C": lambda s: f"413C{(int((s.cat_temp + 40) * 10) >> 8) & 0xFF:02X}{int((s.cat_temp + 40) * 10) & 0xFF:02X}" if s.is_turbo else None,
    "0146": lambda s: f"4146{int(s.ambient + 40) & 0xFF:02X}" if s.is_turbo else None,
    "015C": lambda s: f"415C{int(s.oil_temp + 40) & 0xFF:02X}" if s.is_turbo else None,
}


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

        if c in _STATIC_SIM_RESPONSES:
            return _STATIC_SIM_RESPONSES[c]
        if c.startswith("AT") and c not in ("ATRV", "ATDP"):
            return "OK"
        if c == "ATRV":
            return f"{14.3 + 0.1 * math.sin(t * 0.7):.1f}V"
        if c == "0100":
            return "4100BE3F9803" if is_turbo else "4100BE3E9801"
        if c == "0120":
            return "4120B003A011" if is_turbo else "412080018001"
        if c == "0140":
            return "41406C800011" if is_turbo else "414040000000"
        if c == "0902":
            return _sim_vin(is_turbo)

        encoder = _PID_SIM_ENCODERS.get(c)
        if encoder is None:
            return "NO DATA"

        pedal = max(10.0, min(85.0, 26.0 + 25.0 * math.sin(t * 0.4) + 12.0 * math.sin(t * 0.9)))
        rpm = 900.0 + (pedal - 10.0) * (62.0 if is_turbo else 55.0) + random.uniform(-20, 20)
        map_kpa = (32.0 + pedal * 1.95) if is_turbo else (28.0 + pedal * 0.75)
        snap = _SimSnapshot(
            t=t,
            is_turbo=is_turbo,
            pedal=pedal,
            rpm=rpm,
            speed=max(0.0, min(140.0 if is_turbo else 85.0, (rpm - 900.0) * (0.028 if is_turbo else 0.021))),
            coolant=min(92.0, 78.0 + t * 0.25),
            load=min(96.0, 20.0 + pedal * 0.9),
            intake=38.0 + 3.0 * math.sin(t * 0.15),
            map_kpa=map_kpa,
            baro=100.0,
            maf=(rpm * map_kpa / 14500.0) if is_turbo else 0.0,
            rail_kpa=(3800.0 + pedal * 180.0) if is_turbo else 0.0,
            timing=8.0 + (rpm / 380.0),
            stft=1.4 * math.sin(t * 0.8),
            ltft=2.3,
            o2=0.45 + 0.35 * math.sin(t * 2.5),
            cat_temp=480.0 + pedal * 2.2,
            oil_temp=94.0 + min(8.0, t * 0.1),
            ambient=29.0,
            equiv=1.0 - (0.06 if pedal > 65 else 0.0),
        )
        return encoder(snap) or "NO DATA"

    async def close(self) -> None:
        pass
