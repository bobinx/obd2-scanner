import asyncio
import re
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Dict, List, Optional, Set

from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from obd import (
    DERIVED_PIDS,
    OBD2Session,
    OBD_PIDS,
    VEHICLE_PROFILES,
    list_serial_ports,
    scan_ble_devices,
)
from session_store import SessionStore

BASE_DIR = Path(__file__).resolve().parent
STATIC_DIR = BASE_DIR / "static"


class AppState:
    """Encapsulates mutable runtime state, locks, and active connections for the server."""

    def __init__(self, db_path: Path) -> None:
        self.store = SessionStore(db_path)
        self.session = OBD2Session()
        self.ws_clients: Set[WebSocket] = set()
        self.poll_task: Optional[asyncio.Task] = None
        self.active_session_id: Optional[int] = None
        self.recording: bool = True
        self.active_keys: Optional[Set[str]] = None
        self.conn_lock = asyncio.Lock()
        self._diag_lock = asyncio.Lock()
        self._io_lock = asyncio.Lock()
        self._poll_run = asyncio.Event()
        self._poll_run.set()

    @asynccontextmanager
    async def pause_polling(self) -> AsyncIterator[None]:
        async with self._diag_lock:
            self._poll_run.clear()
            try:
                async with self._io_lock:
                    yield
            finally:
                self._poll_run.set()

    async def broadcast(self, payload: Dict[str, Any]) -> None:
        dead: List[WebSocket] = []
        for ws in list(self.ws_clients):
            try:
                await ws.send_json(payload)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.ws_clients.discard(ws)


_state = AppState(BASE_DIR / "logs" / "obd2_sessions.db")
# Module-level aliases kept for test compatibility (e.g. patch.object(server, "store", ...))
store = _state.store
session = _state.session


def _active_store() -> SessionStore:
    return store


def _active_session() -> OBD2Session:
    return session


@asynccontextmanager
async def lifespan(app_inst: FastAPI) -> AsyncIterator[None]:
    st: AppState = app_inst.state.obd
    try:
        yield
    finally:
        if st.active_session_id is not None:
            _active_store().end_session(st.active_session_id, status="interrupted")
            st.active_session_id = None
        _active_store().close()


app = FastAPI(title="OBD2 Live Vehicle Monitor", lifespan=lifespan)
app.state.obd = _state


class ConnectRequest(BaseModel):
    mode: str  # "serial", "ble", "sim"
    address: str = ""
    baudrate: int = 38400
    vehicle: str = "i20_turbo_dct"
    custom_profile: Optional[Dict[str, Any]] = None
    recording: bool = True
    active_keys: Optional[List[str]] = None


class PollingConfigRequest(BaseModel):
    recording: bool = True
    active_keys: Optional[List[str]] = None


class RawCommandRequest(BaseModel):
    cmd: str


class FuelConfigRequest(BaseModel):
    petrol_price_inr: float


async def _poll_loop() -> None:
    st: AppState = app.state.obd
    sess = _active_session()
    tick = 0
    last_t = time.monotonic()
    last_mil_state: Optional[tuple[bool, int]] = None
    while sess.is_connected:
        try:
            await st._poll_run.wait()
            if not sess.is_connected:
                break
            async with st._io_lock:
                fast_only = (tick % 6) != 0
                include_slow = (tick % 60) == 0
                only_keys = None if st.recording else st.active_keys
                metrics = await sess.poll_live(fast_only=fast_only, include_slow=include_slow, only_keys=only_keys)
            now = time.monotonic()
            dt = max(0.001, now - last_t)
            last_t = now
            metrics["hz"] = round(1.0 / dt, 1)
            if st.active_session_id is not None:
                await asyncio.to_thread(_active_store().record_sample, st.active_session_id, metrics)
            await st.broadcast(
                {
                    "type": "telemetry",
                    "status": sess.status(),
                    "metrics": metrics,
                }
            )
            if tick == 5 or (tick > 0 and tick % 60 == 0):
                await st._poll_run.wait()
                if not sess.is_connected:
                    break
                dtcs = None
                async with st._io_lock:
                    mil_status = await sess.read_mil_status()
                    if mil_status is not None:
                        cur_state = (bool(mil_status["mil_on"]), int(mil_status["dtc_count"]))
                        if cur_state != last_mil_state:
                            last_mil_state = cur_state
                            dtcs = await sess.read_dtcs()
                if dtcs is not None:
                    await st.broadcast({"type": "dtcs", "data": dtcs})
            tick += 1
        except asyncio.CancelledError:
            break
        except ConnectionError as exc:
            if st.active_session_id is not None:
                _active_store().end_session(st.active_session_id, status="interrupted")
                st.active_session_id = None
            sess.last_error = str(exc)
            await sess.disconnect()
            await st.broadcast({"type": "error", "message": str(exc), "status": sess.status()})
            break
        except Exception as exc:
            sess.last_error = str(exc)
            await st.broadcast({"type": "error", "message": str(exc), "status": sess.status()})
            await asyncio.sleep(0.5)
        await asyncio.sleep(0.01)


@app.get("/")
async def index() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/app.bundle.js")
async def app_bundle() -> FileResponse:
    return FileResponse(STATIC_DIR / "app.bundle.js", media_type="application/javascript")


@app.get("/api/vehicles")
async def get_vehicles() -> Dict[str, Any]:
    profiles = {
        k: {**v, "fast_keys": sorted(v.get("fast_keys", ()))}
        for k, v in VEHICLE_PROFILES.items()
    }
    pids = [
        {"pid": p.pid, "key": p.key, "label": p.label, "unit": p.unit}
        for p in OBD_PIDS
    ] + list(DERIVED_PIDS)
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
    return _active_session().status()


@app.post("/api/connect")
async def connect_adapter(req: ConnectRequest) -> Dict[str, Any]:
    st: AppState = app.state.obd
    sess = _active_session()
    cur_store = _active_store()
    async with st.conn_lock:
        if st.poll_task and not st.poll_task.done():
            st.poll_task.cancel()
            try:
                await st.poll_task
            except asyncio.CancelledError:
                pass
        if st.active_session_id is not None:
            cur_store.end_session(st.active_session_id, status="completed")
            st.active_session_id = None

        try:
            status = await sess.connect(
                req.mode,
                req.address,
                req.baudrate,
                vehicle=req.vehicle,
                custom_profile=req.custom_profile,
            )
        except Exception as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        profile = status.get("vehicle_profile") or {}
        st.recording = bool(req.recording)
        st.active_keys = set(req.active_keys) if (not st.recording and req.active_keys is not None) else None
        if st.recording:
            st.active_session_id = cur_store.start_session(
                mode=str(status.get("mode", req.mode)),
                address=str(status.get("address", req.address)),
                vehicle=str(status.get("vehicle", req.vehicle)),
                vehicle_name=str(profile.get("name", req.vehicle)),
                elm_version=str(status.get("elm_version", "")),
                protocol=str(status.get("protocol", "")),
                supported_pids=status.get("supported_pids", []),
            )
        st.poll_task = asyncio.create_task(_poll_loop())
        return status


@app.post("/api/polling")
async def update_polling_config(req: PollingConfigRequest) -> Dict[str, Any]:
    st: AppState = app.state.obd
    sess = _active_session()
    cur_store = _active_store()
    async with st.conn_lock:
        st.recording = bool(req.recording)
        st.active_keys = set(req.active_keys) if (not st.recording and req.active_keys is not None) else None
        if sess.is_connected:
            if not st.recording and st.active_session_id is not None:
                cur_store.end_session(st.active_session_id, status="completed")
                st.active_session_id = None
            elif st.recording and st.active_session_id is None:
                st_dict = sess.status()
                profile = st_dict.get("vehicle_profile") or {}
                st.active_session_id = cur_store.start_session(
                    mode=str(st_dict.get("mode", sess.mode)),
                    address=str(st_dict.get("address", sess.address)),
                    vehicle=str(st_dict.get("vehicle", sess.vehicle)),
                    vehicle_name=str(profile.get("name", sess.vehicle)),
                    elm_version=str(st_dict.get("elm_version", "")),
                    protocol=str(st_dict.get("protocol", "")),
                    supported_pids=st_dict.get("supported_pids", []),
                )
    return {
        "recording": st.recording,
        "active_keys": sorted(st.active_keys) if st.active_keys is not None else None,
    }


@app.post("/api/disconnect")
async def disconnect_adapter() -> Dict[str, Any]:
    st: AppState = app.state.obd
    sess = _active_session()
    async with st.conn_lock:
        if st.poll_task and not st.poll_task.done():
            st.poll_task.cancel()
            try:
                await st.poll_task
            except asyncio.CancelledError:
                pass
        await sess.disconnect()
        if st.active_session_id is not None:
            _active_store().end_session(st.active_session_id, status="completed")
            st.active_session_id = None
        return sess.status()


@app.get("/api/dtcs")
async def get_dtcs() -> Dict[str, Any]:
    st: AppState = app.state.obd
    try:
        async with st.pause_polling():
            return await _active_session().read_dtcs()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/dtcs/clear")
async def clear_dtcs() -> Dict[str, Any]:
    st: AppState = app.state.obd
    try:
        async with st.pause_polling():
            raw = await _active_session().clear_dtcs()
        return {"cleared": True, "raw": raw}
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/mode06")
async def get_mode06() -> Dict[str, Any]:
    st: AppState = app.state.obd
    try:
        async with st.pause_polling():
            return await _active_session().read_mode06()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/raw")
async def run_raw_command(req: RawCommandRequest) -> Dict[str, Any]:
    st: AppState = app.state.obd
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
        async with st.pause_polling():
            raw = await _active_session().send_raw(cmd)
        return {
            "cmd": cmd,
            "response": raw,
            "ms": round((time.monotonic() - t0) * 1000.0, 1),
        }
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/fuel_config")
async def set_fuel_config(req: FuelConfigRequest) -> Dict[str, Any]:
    sess = _active_session()
    sess.petrol_price_inr = max(1.0, float(req.petrol_price_inr))
    return {"petrol_price_inr": sess.petrol_price_inr}


@app.post("/api/trip/reset")
async def reset_trip() -> Dict[str, Any]:
    _active_session().reset_trip()
    return {"reset": True}


@app.get("/api/sessions")
async def get_sessions() -> Dict[str, Any]:
    return {"sessions": _active_store().list_sessions()}


@app.get("/api/sessions/{session_id}/export")
async def export_session(session_id: int) -> Response:
    exported = _active_store().export_session_csv(session_id)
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
    result = _active_store().delete_session(session_id)
    if result == "not_found":
        raise HTTPException(status_code=404, detail="Session not found")
    if result == "recording":
        raise HTTPException(status_code=409, detail="Cannot delete an active recording session")
    return {"deleted": True, "id": session_id}


@app.websocket("/ws/live")
async def websocket_live(ws: WebSocket) -> None:
    st: AppState = app.state.obd
    await ws.accept()
    st.ws_clients.add(ws)
    try:
        await ws.send_json(
            {
                "type": "status",
                "status": _active_session().status(),
            }
        )
        while True:
            await ws.receive_text()
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        st.ws_clients.discard(ws)


app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")

if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="127.0.0.1", port=8765)
