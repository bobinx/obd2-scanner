import csv
import io
import json
import re
import sqlite3
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

RAW_NUMERIC_COLUMNS: Tuple[str, ...] = (
    "rpm",
    "speed",
    "coolant_temp",
    "throttle",
    "accel_pedal",
    "engine_load",
    "intake_temp",
    "map_kpa",
    "baro_kpa",
    "maf_gps",
    "rail_pressure_kpa",
    "timing_adv",
    "stft",
    "ltft",
    "o2_b1s1",
    "o2_b1s1_stft",
    "o2_b1s2",
    "o2_b1s2_stft",
    "ctrl_mod_v",
    "battery_v",
    "equiv_ratio",
    "cat_temp_b1s1",
    "ambient_temp",
    "oil_temp",
    "fuel_level_pct",
    "run_time_s",
    "mil_dist_km",
    "warmups_since_clear",
    "dist_since_clear_km",
)

RAW_TEXT_COLUMNS: Tuple[str, ...] = (
    "fuel_status",
    "fuel_type",
)

RAW_TELEMETRY_COLUMNS: Tuple[str, ...] = (
    "rpm",
    "speed",
    "coolant_temp",
    "throttle",
    "accel_pedal",
    "engine_load",
    "intake_temp",
    "map_kpa",
    "baro_kpa",
    "maf_gps",
    "rail_pressure_kpa",
    "timing_adv",
    "stft",
    "ltft",
    "o2_b1s1",
    "o2_b1s1_stft",
    "o2_b1s2",
    "o2_b1s2_stft",
    "ctrl_mod_v",
    "battery_v",
    "equiv_ratio",
    "cat_temp_b1s1",
    "ambient_temp",
    "oil_temp",
    "fuel_level_pct",
    "fuel_status",
    "fuel_type",
    "run_time_s",
    "mil_dist_km",
    "warmups_since_clear",
    "dist_since_clear_km",
)

SAMPLE_DATA_COLUMNS: Tuple[str, ...] = ("hz", "poll_ms") + RAW_TELEMETRY_COLUMNS
CSV_COLUMNS: Tuple[str, ...] = ("timestamp_iso", "elapsed_s") + SAMPLE_DATA_COLUMNS

_NUMERIC_SAMPLE_SET = frozenset(("hz", "poll_ms") + RAW_NUMERIC_COLUMNS)
_TEXT_SAMPLE_SET = frozenset(RAW_TEXT_COLUMNS)

_SAFE_FILENAME_RE = re.compile(r"[^a-zA-Z0-9_-]")


def _format_iso_ms(ts: float) -> str:
    dt = datetime.fromtimestamp(ts, tz=timezone.utc)
    return f"{dt.strftime('%Y-%m-%dT%H:%M:%S')}.{dt.microsecond // 1000:03d}Z"


def _sanitize_slug(value: str, fallback: str = "unknown") -> str:
    cleaned = _SAFE_FILENAME_RE.sub("_", value or "").strip("_")
    return cleaned or fallback


def _coerce_numeric(value: Any) -> Optional[float]:
    if value is None or isinstance(value, bool):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _coerce_text(value: Any) -> Optional[str]:
    if value is None:
        return None
    return str(value)


class SessionStore:
    """SQLite-backed store for OBD2 recording sessions and raw telemetry samples."""

    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path) if str(db_path) != ":memory:" else db_path
        if str(db_path) != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)

        self._lock = threading.RLock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._session_starts: Dict[int, float] = {}

        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._create_schema()
            self.recover_interrupted()

    def _create_schema(self) -> None:
        self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                started_at REAL NOT NULL,
                ended_at REAL,
                status TEXT NOT NULL,
                mode TEXT NOT NULL,
                address TEXT NOT NULL DEFAULT '',
                vehicle TEXT NOT NULL,
                vehicle_name TEXT NOT NULL,
                elm_version TEXT NOT NULL DEFAULT '',
                protocol TEXT NOT NULL DEFAULT '',
                supported_pids TEXT NOT NULL DEFAULT '[]',
                sample_count INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS samples (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                ts REAL NOT NULL,
                elapsed_s REAL NOT NULL,
                hz REAL,
                poll_ms REAL,
                rpm REAL,
                speed REAL,
                coolant_temp REAL,
                throttle REAL,
                accel_pedal REAL,
                engine_load REAL,
                intake_temp REAL,
                map_kpa REAL,
                baro_kpa REAL,
                maf_gps REAL,
                rail_pressure_kpa REAL,
                timing_adv REAL,
                stft REAL,
                ltft REAL,
                o2_b1s1 REAL,
                o2_b1s1_stft REAL,
                o2_b1s2 REAL,
                o2_b1s2_stft REAL,
                ctrl_mod_v REAL,
                battery_v REAL,
                equiv_ratio REAL,
                cat_temp_b1s1 REAL,
                ambient_temp REAL,
                oil_temp REAL,
                fuel_level_pct REAL,
                fuel_status TEXT,
                fuel_type TEXT,
                run_time_s REAL,
                mil_dist_km REAL,
                warmups_since_clear REAL,
                dist_since_clear_km REAL
            );

            CREATE INDEX IF NOT EXISTS idx_samples_session_ts ON samples(session_id, ts);
            """
        )
        cols = {
            row[1]
            for row in self._conn.execute("PRAGMA table_info(samples)").fetchall()
        }
        if "fuel_level_pct" not in cols:
            self._conn.execute("ALTER TABLE samples ADD COLUMN fuel_level_pct REAL;")

    def recover_interrupted(self) -> int:
        """Mark any unclosed 'recording' sessions as 'interrupted'."""
        with self._lock, self._conn:
            cur = self._conn.execute(
                """
                UPDATE sessions
                SET status = 'interrupted',
                    ended_at = COALESCE(
                        (SELECT MAX(ts) FROM samples WHERE session_id = sessions.id),
                        started_at
                    )
                WHERE status = 'recording' AND ended_at IS NULL
                """
            )
            return cur.rowcount

    def start_session(
        self,
        mode: str,
        address: str,
        vehicle: str,
        vehicle_name: str,
        elm_version: str = "",
        protocol: str = "",
        supported_pids: Optional[Iterable[str]] = None,
        started_at: Optional[float] = None,
    ) -> int:
        ts = float(started_at) if started_at is not None else time.time()
        if isinstance(supported_pids, str):
            pids_json = supported_pids
        else:
            pids_json = json.dumps(list(supported_pids or ()))

        with self._lock, self._conn:
            cur = self._conn.execute(
                """
                INSERT INTO sessions (
                    started_at, status, mode, address, vehicle, vehicle_name,
                    elm_version, protocol, supported_pids
                )
                VALUES (?, 'recording', ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    mode,
                    address or "",
                    vehicle,
                    vehicle_name,
                    elm_version or "",
                    protocol or "",
                    pids_json,
                ),
            )
            session_id = int(cur.lastrowid)
            self._session_starts[session_id] = ts
            return session_id

    def record_sample(
        self,
        session_id: int,
        metrics: Dict[str, Any],
        ts: Optional[float] = None,
    ) -> None:
        sample_ts = float(metrics.get("timestamp") or ts or time.time())

        with self._lock:
            started_at = self._session_starts.get(session_id)
            if started_at is None:
                row = self._conn.execute(
                    "SELECT started_at FROM sessions WHERE id = ?",
                    (session_id,),
                ).fetchone()
                if row is None:
                    raise KeyError(f"Unknown session_id: {session_id}")
                started_at = float(row["started_at"])
                self._session_starts[session_id] = started_at

            elapsed_s = round(max(0.0, sample_ts - started_at), 3)

            values: List[Any] = [session_id, sample_ts, elapsed_s]
            for col in SAMPLE_DATA_COLUMNS:
                raw_val = metrics.get(col)
                if col in _TEXT_SAMPLE_SET:
                    values.append(_coerce_text(raw_val))
                elif col in _NUMERIC_SAMPLE_SET:
                    values.append(_coerce_numeric(raw_val))
                else:
                    values.append(None)

            placeholders = ", ".join("?" for _ in range(len(values)))
            col_names = ", ".join(("session_id", "ts", "elapsed_s") + SAMPLE_DATA_COLUMNS)

            with self._conn:
                self._conn.execute(
                    f"INSERT INTO samples ({col_names}) VALUES ({placeholders})",
                    values,
                )
                self._conn.execute(
                    "UPDATE sessions SET sample_count = sample_count + 1 WHERE id = ?",
                    (session_id,),
                )

    def end_session(
        self,
        session_id: int,
        status: str = "completed",
        ended_at: Optional[float] = None,
    ) -> None:
        ts = float(ended_at) if ended_at is not None else time.time()
        with self._lock, self._conn:
            self._conn.execute(
                """
                UPDATE sessions
                SET ended_at = ?, status = ?
                WHERE id = ? AND status = 'recording'
                """,
                (ts, status, session_id),
            )
            self._session_starts.pop(session_id, None)

    def list_sessions(self) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, started_at, ended_at, status, mode, address,
                       vehicle, vehicle_name, elm_version, protocol, sample_count
                FROM sessions
                ORDER BY started_at DESC, id DESC
                """
            ).fetchall()

        result: List[Dict[str, Any]] = []
        for row in rows:
            started_at = float(row["started_at"])
            ended_at = float(row["ended_at"]) if row["ended_at"] is not None else None
            duration_s = (
                round(max(0.0, ended_at - started_at), 3)
                if ended_at is not None
                else None
            )
            result.append(
                {
                    "id": int(row["id"]),
                    "started_at": started_at,
                    "started_at_iso": _format_iso_ms(started_at),
                    "ended_at": ended_at,
                    "ended_at_iso": _format_iso_ms(ended_at) if ended_at is not None else None,
                    "duration_s": duration_s,
                    "status": row["status"],
                    "mode": row["mode"],
                    "address": row["address"],
                    "vehicle": row["vehicle"],
                    "vehicle_name": row["vehicle_name"],
                    "elm_version": row["elm_version"],
                    "protocol": row["protocol"],
                    "sample_count": int(row["sample_count"]),
                }
            )
        return result

    def export_session_csv(self, session_id: int) -> Optional[Tuple[str, str]]:
        with self._lock:
            session_row = self._conn.execute(
                "SELECT id, started_at, mode, vehicle FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            if session_row is None:
                return None

            sample_cols_sql = ", ".join(("ts", "elapsed_s") + SAMPLE_DATA_COLUMNS)
            sample_rows = self._conn.execute(
                f"""
                SELECT {sample_cols_sql}
                FROM samples
                WHERE session_id = ?
                ORDER BY ts ASC, id ASC
                """,
                (session_id,),
            ).fetchall()

        started_dt = datetime.fromtimestamp(float(session_row["started_at"]), tz=timezone.utc)
        vehicle_slug = _sanitize_slug(session_row["vehicle"])
        mode_slug = _sanitize_slug(session_row["mode"])
        filename = f"obd2_{vehicle_slug}_{mode_slug}_{started_dt.strftime('%Y%m%d_%H%M%S')}Z_s{int(session_row['id'])}.csv"

        buf = io.StringIO()
        writer = csv.writer(buf, lineterminator="\n")
        writer.writerow(CSV_COLUMNS)
        for row in sample_rows:
            csv_row: List[Any] = [
                _format_iso_ms(float(row["ts"])),
                row["elapsed_s"],
            ]
            for col in SAMPLE_DATA_COLUMNS:
                val = row[col]
                csv_row.append("" if val is None else val)
            writer.writerow(csv_row)

        return filename, buf.getvalue()

    def delete_session(self, session_id: int) -> str:
        with self._lock, self._conn:
            row = self._conn.execute(
                "SELECT status FROM sessions WHERE id = ?",
                (session_id,),
            ).fetchone()
            if row is None:
                return "not_found"
            if row["status"] == "recording":
                return "recording"
            self._conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
            self._session_starts.pop(session_id, None)
            return "deleted"

    def close(self) -> None:
        with self._lock:
            self._conn.close()
