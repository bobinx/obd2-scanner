import asyncio
import csv
import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from obd_elm327 import (
    OBD2Session,
    OBD_PIDS,
    VEHICLE_PROFILES,
    list_serial_ports,
    scan_ble_devices,
)

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"
LOGS_DIR = BASE_DIR / "logs"
LOGS_DIR.mkdir(exist_ok=True)

app = FastAPI(title="OBD2 Live Vehicle Monitor")
session = OBD2Session()
ws_clients: Set[WebSocket] = set()
poll_task: Optional[asyncio.Task] = None

logging_enabled = False
log_file_path: Optional[Path] = None
log_fieldnames = (
    ["timestamp_iso"]
    + [p.key for p in OBD_PIDS]
    + [
        "boost_psi",
        "battery_v",
        "fuel_lph",
        "inst_kml",
        "trip_km",
        "trip_fuel_l",
        "trip_avg_kml",
        "trip_cost_inr",
    ]
)


class ConnectRequest(BaseModel):
    mode: str  # "serial", "ble", "sim"
    address: str = ""
    baudrate: int = 38400
    vehicle: str = "i20_turbo_dct"


class LoggingRequest(BaseModel):
    enabled: bool


class RawCommandRequest(BaseModel):
    cmd: str


class FuelConfigRequest(BaseModel):
    petrol_price_inr: float


def _append_csv_row(metrics: Dict[str, Any]) -> None:
    global log_file_path
    if not logging_enabled:
        return
    if log_file_path is None:
        stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        log_file_path = LOGS_DIR / f"{session.vehicle}_obd2_{stamp}.csv"

    file_exists = log_file_path.exists()
    row = {"timestamp_iso": datetime.datetime.now().isoformat(timespec="milliseconds")}
    for k in log_fieldnames[1:]:
        row[k] = metrics.get(k, "")

    with log_file_path.open("a", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=log_fieldnames)
        if not file_exists:
            writer.writeheader()
        writer.writerow(row)


async def _broadcast(payload: Dict[str, Any]) -> None:
    dead: List[WebSocket] = []
    for ws in list(ws_clients):
        try:
            await ws.send_json(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        ws_clients.discard(ws)


async def _poll_loop() -> None:
    import time

    tick = 0
    last_t = time.monotonic()
    while session.is_connected:
        try:
            fast_only = (tick % 6) != 0
            metrics = await session.poll_live(fast_only=fast_only)
            now = time.monotonic()
            dt = max(0.001, now - last_t)
            last_t = now
            metrics["hz"] = round(1.0 / dt, 1)
            _append_csv_row(metrics)
            await _broadcast(
                {
                    "type": "telemetry",
                    "status": session.status(),
                    "logging": logging_enabled,
                    "log_file": log_file_path.name if log_file_path else None,
                    "metrics": metrics,
                }
            )
            tick += 1
        except asyncio.CancelledError:
            break
        except Exception as exc:
            session.last_error = str(exc)
            await _broadcast({"type": "error", "message": str(exc), "status": session.status()})
            await asyncio.sleep(0.5)
        await asyncio.sleep(0.01)


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/vehicles")
async def get_vehicles() -> Dict[str, Any]:
    profiles = {
        k: {**v, "fast_keys": sorted(v.get("fast_keys", ()))}
        for k, v in VEHICLE_PROFILES.items()
    }
    pids = [
        {"pid": p.pid, "key": p.key, "label": p.label, "unit": p.unit}
        for p in OBD_PIDS
    ] + [
        {"pid": "CALC", "key": "boost_psi", "label": "Turbo Boost", "unit": "psi"},
        {"pid": "ATRV", "key": "battery_v", "label": "Battery Voltage", "unit": "V"},
        {"pid": "CALC", "key": "fuel_lph", "label": "Fuel Rate", "unit": "L/h"},
        {"pid": "CALC", "key": "inst_kml", "label": "Instant Efficiency", "unit": "km/L"},
        {"pid": "CALC", "key": "trip_km", "label": "Trip Distance", "unit": "km"},
        {"pid": "CALC", "key": "trip_fuel_l", "label": "Fuel Used", "unit": "L"},
        {"pid": "CALC", "key": "trip_avg_kml", "label": "Trip Avg Efficiency", "unit": "km/L"},
        {"pid": "CALC", "key": "trip_cost_inr", "label": "Amount Spent", "unit": "₹"},
    ]
    return {"profiles": profiles, "pids": pids}


@app.get("/api/devices")
async def get_devices(scan_ble: bool = True) -> Dict[str, Any]:
    serial_ports = list_serial_ports()
    ble_devices: List[Dict[str, Any]] = []
    ble_error: Optional[str] = None
    if scan_ble:
        try:
            ble_devices = await scan_ble_devices(timeout=3.5)
        except Exception as exc:
            ble_error = str(exc)
    return {
        "serial": serial_ports,
        "ble": ble_devices,
        "ble_error": ble_error,
    }


@app.get("/api/status")
async def get_status() -> Dict[str, Any]:
    return {
        **session.status(),
        "logging": logging_enabled,
        "log_file": log_file_path.name if log_file_path else None,
    }


@app.post("/api/connect")
async def connect_adapter(req: ConnectRequest) -> Dict[str, Any]:
    global poll_task
    if poll_task and not poll_task.done():
        poll_task.cancel()
        try:
            await poll_task
        except asyncio.CancelledError:
            pass

    try:
        status = await session.connect(
            req.mode, req.address, req.baudrate, vehicle=req.vehicle
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    poll_task = asyncio.create_task(_poll_loop())
    return status


@app.post("/api/disconnect")
async def disconnect_adapter() -> Dict[str, Any]:
    global poll_task
    if poll_task and not poll_task.done():
        poll_task.cancel()
        try:
            await poll_task
        except asyncio.CancelledError:
            pass
    await session.disconnect()
    return session.status()


@app.get("/api/dtcs")
async def get_dtcs() -> Dict[str, Any]:
    try:
        return await session.read_dtcs()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/dtcs/clear")
async def clear_dtcs() -> Dict[str, Any]:
    try:
        raw = await session.clear_dtcs()
        return {"cleared": True, "raw": raw}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/raw")
async def run_raw_command(req: RawCommandRequest) -> Dict[str, Any]:
    import time

    t0 = time.monotonic()
    try:
        raw = await session.send_raw(req.cmd)
        return {
            "cmd": req.cmd.strip().upper(),
            "response": raw,
            "ms": round((time.monotonic() - t0) * 1000.0, 1),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/logging")
async def toggle_logging(req: LoggingRequest) -> Dict[str, Any]:
    global logging_enabled, log_file_path
    logging_enabled = req.enabled
    if not logging_enabled:
        log_file_path = None
    return {"logging": logging_enabled, "log_file": log_file_path.name if log_file_path else None}


@app.post("/api/fuel_config")
async def set_fuel_config(req: FuelConfigRequest) -> Dict[str, Any]:
    session.petrol_price_inr = max(1.0, float(req.petrol_price_inr))
    return {"petrol_price_inr": session.petrol_price_inr}


@app.post("/api/trip/reset")
async def reset_trip() -> Dict[str, Any]:
    session.reset_trip()
    return {"reset": True}


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    await ws.accept()
    ws_clients.add(ws)
    await ws.send_json(
        {
            "type": "status",
            "status": session.status(),
            "logging": logging_enabled,
            "log_file": log_file_path.name if log_file_path else None,
        }
    )
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_clients.discard(ws)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8765)
