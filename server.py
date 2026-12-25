import asyncio
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional, Set

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from obd_elm327 import (
    OBD2Session,
    OBD_PIDS,
    VEHICLE_PROFILES,
    list_serial_ports,
    scan_ble_devices,
)
from session_store import SessionStore

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"

store = SessionStore(BASE_DIR / "logs" / "obd2_sessions.db")
session = OBD2Session()
ws_clients: Set[WebSocket] = set()
poll_task: Optional[asyncio.Task] = None
active_session_id: Optional[int] = None
conn_lock = asyncio.Lock()
_diag_lock = asyncio.Lock()
_io_lock = asyncio.Lock()
_poll_run = asyncio.Event()
_poll_run.set()


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    global active_session_id
    try:
        yield
    finally:
        if active_session_id is not None:
            store.end_session(active_session_id, status="interrupted")
            active_session_id = None
        store.close()


app = FastAPI(title="OBD2 Live Vehicle Monitor", lifespan=lifespan)


@asynccontextmanager
async def _pause_polling() -> AsyncIterator[None]:
    async with _diag_lock:
        _poll_run.clear()
        try:
            async with _io_lock:
                yield
        finally:
            _poll_run.set()


class ConnectRequest(BaseModel):
    mode: str  # "serial", "ble", "sim"
    address: str = ""
    baudrate: int = 38400
    vehicle: str = "i20_turbo_dct"
    custom_profile: Optional[Dict[str, Any]] = None


class RawCommandRequest(BaseModel):
    cmd: str


class FuelConfigRequest(BaseModel):
    petrol_price_inr: float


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
    global active_session_id

    tick = 0
    last_t = time.monotonic()
    last_mil_state: Optional[tuple[bool, int]] = None
    while session.is_connected:
        try:
            await _poll_run.wait()
            if not session.is_connected:
                break
            async with _io_lock:
                fast_only = (tick % 6) != 0
                metrics = await session.poll_live(fast_only=fast_only)
            now = time.monotonic()
            dt = max(0.001, now - last_t)
            last_t = now
            metrics["hz"] = round(1.0 / dt, 1)
            if active_session_id is not None:
                store.record_sample(active_session_id, metrics)
            await _broadcast(
                {
                    "type": "telemetry",
                    "status": session.status(),
                    "metrics": metrics,
                }
            )
            if tick == 5 or (tick > 0 and tick % 60 == 0):
                await _poll_run.wait()
                if not session.is_connected:
                    break
                dtcs = None
                async with _io_lock:
                    mil_status = await session.read_mil_status()
                    if mil_status is not None:
                        cur_state = (bool(mil_status["mil_on"]), int(mil_status["dtc_count"]))
                        if cur_state != last_mil_state:
                            last_mil_state = cur_state
                            dtcs = await session.read_dtcs()
                if dtcs is not None:
                    await _broadcast({"type": "dtcs", "data": dtcs})
            tick += 1
        except asyncio.CancelledError:
            break
        except ConnectionError as exc:
            if active_session_id is not None:
                store.end_session(active_session_id, status="interrupted")
                active_session_id = None
            session.last_error = str(exc)
            await session.disconnect()
            await _broadcast({"type": "error", "message": str(exc), "status": session.status()})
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
    return session.status()


@app.post("/api/connect")
async def connect_adapter(req: ConnectRequest) -> Dict[str, Any]:
    global poll_task, active_session_id
    async with conn_lock:
        if poll_task and not poll_task.done():
            poll_task.cancel()
            try:
                await poll_task
            except asyncio.CancelledError:
                pass
        if active_session_id is not None:
            store.end_session(active_session_id, status="completed")
            active_session_id = None

        try:
            status = await session.connect(
                req.mode,
                req.address,
                req.baudrate,
                vehicle=req.vehicle,
                custom_profile=req.custom_profile,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        profile = status.get("vehicle_profile") or {}
        active_session_id = store.start_session(
            mode=str(status.get("mode", req.mode)),
            address=str(status.get("address", req.address)),
            vehicle=str(status.get("vehicle", req.vehicle)),
            vehicle_name=str(profile.get("name", req.vehicle)),
            elm_version=str(status.get("elm_version", "")),
            protocol=str(status.get("protocol", "")),
            supported_pids=status.get("supported_pids", []),
        )
        poll_task = asyncio.create_task(_poll_loop())
        return status


@app.post("/api/disconnect")
async def disconnect_adapter() -> Dict[str, Any]:
    global poll_task, active_session_id
    async with conn_lock:
        if poll_task and not poll_task.done():
            poll_task.cancel()
            try:
                await poll_task
            except asyncio.CancelledError:
                pass
        await session.disconnect()
        if active_session_id is not None:
            store.end_session(active_session_id, status="completed")
            active_session_id = None
        return session.status()


@app.get("/api/dtcs")
async def get_dtcs() -> Dict[str, Any]:
    try:
        async with _pause_polling():
            return await session.read_dtcs()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/dtcs/clear")
async def clear_dtcs() -> Dict[str, Any]:
    try:
        async with _pause_polling():
            raw = await session.clear_dtcs()
        return {"cleared": True, "raw": raw}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/mode06")
async def get_mode06() -> Dict[str, Any]:
    try:
        async with _pause_polling():
            return await session.read_mode06()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/raw")
async def run_raw_command(req: RawCommandRequest) -> Dict[str, Any]:
    import re
    import time

    cmd = req.cmd.strip().upper()
    safe_at = {"ATRV", "ATDP", "ATDPN", "ATI", "AT@1", "AT@2"}
    if cmd not in safe_at and not re.fullmatch(
        r"^(03|07|0A|(01|02|03|06|07|09|0A|21|22)[0-9A-F]{2,8})$", cmd
    ):
        raise HTTPException(
            status_code=400,
            detail="Console is strict read-only (allowed: 01/02/03/06/07/09/0A/21/22 or ATRV/ATDP/ATI).",
        )

    t0 = time.monotonic()
    try:
        raw = await session.send_raw(cmd)
        return {
            "cmd": cmd,
            "response": raw,
            "ms": round((time.monotonic() - t0) * 1000.0, 1),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/fuel_config")
async def set_fuel_config(req: FuelConfigRequest) -> Dict[str, Any]:
    session.petrol_price_inr = max(1.0, float(req.petrol_price_inr))
    return {"petrol_price_inr": session.petrol_price_inr}


@app.post("/api/trip/reset")
async def reset_trip() -> Dict[str, Any]:
    session.reset_trip()
    return {"reset": True}


@app.get("/api/sessions")
async def get_sessions() -> Dict[str, Any]:
    return {"sessions": store.list_sessions()}


@app.get("/api/sessions/trends")
async def get_session_trends(limit: int = 30) -> Dict[str, Any]:
    clamped_limit = max(1, min(200, int(limit)))
    return store.get_session_trends(limit=clamped_limit)


@app.get("/api/sessions/{session_id}/export")
async def export_session(session_id: int) -> Response:
    exported = store.export_session_csv(session_id)
    if exported is None:
        raise HTTPException(status_code=404, detail="Session not found")
    filename, csv_text = exported
    return Response(
        content=csv_text,
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.delete("/api/sessions/{session_id}")
async def delete_session(session_id: int) -> Dict[str, Any]:
    result = store.delete_session(session_id)
    if result == "not_found":
        raise HTTPException(status_code=404, detail="Session not found")
    if result == "recording":
        raise HTTPException(status_code=409, detail="Cannot delete an active recording session")
    return {"deleted": True, "id": session_id}


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    await ws.accept()
    ws_clients.add(ws)
    try:
        await ws.send_json(
            {
                "type": "status",
                "status": session.status(),
            }
        )
        while True:
            await ws.receive_text()
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        ws_clients.discard(ws)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8765)
