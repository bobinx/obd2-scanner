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

_SCHEMA_PATH = Path(__file__).resolve().parent / "shared" / "obd_schema.json"
_SAMPLE_COLUMNS_SPEC: List[Dict[str, str]] = json.loads(
    _SCHEMA_PATH.read_text(encoding="utf-8")
)["sample_columns"]

RAW_NUMERIC_COLUMNS: Tuple[str, ...] = tuple(
    c["key"] for c in _SAMPLE_COLUMNS_SPEC if c["sql_type"] != "TEXT"
)
RAW_TEXT_COLUMNS: Tuple[str, ...] = tuple(
    c["key"] for c in _SAMPLE_COLUMNS_SPEC if c["sql_type"] == "TEXT"
)
RAW_TELEMETRY_COLUMNS: Tuple[str, ...] = tuple(
    c["key"] for c in _SAMPLE_COLUMNS_SPEC
)

SAMPLE_DATA_COLUMNS: Tuple[str, ...] = ("hz", "poll_ms") + RAW_TELEMETRY_COLUMNS
CSV_COLUMNS: Tuple[str, ...] = ("timestamp_iso", "elapsed_s") + SAMPLE_DATA_COLUMNS

_SAMPLES_DDL_COLS = ",\n                ".join(
    ["hz REAL", "poll_ms REAL"]
    + [f"{c['key']} {c['sql_type']}" for c in _SAMPLE_COLUMNS_SPEC]
)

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

        insert_cols = ("session_id", "ts", "elapsed_s") + SAMPLE_DATA_COLUMNS
        placeholders = ", ".join("?" for _ in insert_cols)
        self._insert_sample_sql = (
            f"INSERT INTO samples ({', '.join(insert_cols)}) VALUES ({placeholders})"
        )

        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._create_schema()
            self.recover_interrupted()

    def _create_schema(self) -> None:
        self._conn.executescript(
            f"""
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
                {_SAMPLES_DDL_COLS}
            );

            CREATE INDEX IF NOT EXISTS idx_samples_session_ts ON samples(session_id, ts);
            """
        )
        cols = {
            row[1]
            for row in self._conn.execute("PRAGMA table_info(samples)").fetchall()
        }
        for col in _SAMPLE_COLUMNS_SPEC:
            if col["key"] not in cols:
                self._conn.execute(
                    f"ALTER TABLE samples ADD COLUMN {col['key']} {col['sql_type']};"
                )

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

            with self._conn:
                self._conn.execute(self._insert_sample_sql, values)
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

    def _session_sample_stats(self) -> Dict[int, Dict[str, Any]]:
        stats: Dict[int, Dict[str, Any]] = {}
        agg_rows = self._conn.execute(
            """
            SELECT session_id,
                   AVG(battery_v) AS avg_battery_v,
                   MAX(coolant_temp) AS max_coolant_temp,
                   MAX(speed) AS max_speed,
                   MAX(rpm) AS max_rpm
            FROM samples
            GROUP BY session_id
            """
        ).fetchall()
        for r in agg_rows:
            sid = int(r["session_id"])
            stats[sid] = {
                "avg_battery_v": round(float(r["avg_battery_v"]), 2) if r["avg_battery_v"] is not None else None,
                "max_coolant_temp": round(float(r["max_coolant_temp"]), 1) if r["max_coolant_temp"] is not None else None,
                "max_speed": round(float(r["max_speed"]), 1) if r["max_speed"] is not None else None,
                "max_rpm": int(round(float(r["max_rpm"]))) if r["max_rpm"] is not None else None,
                "trip_km": None,
            }

        speed_rows = self._conn.execute(
            """
            SELECT session_id, ts, speed
            FROM samples
            WHERE speed IS NOT NULL
            ORDER BY session_id ASC, ts ASC, id ASC
            """
        ).fetchall()
        prev_sid: Optional[int] = None
        prev_ts: float = 0.0
        prev_speed: float = 0.0
        dist_by_sid: Dict[int, float] = {}
        speed_count: Dict[int, int] = {}
        for r in speed_rows:
            sid = int(r["session_id"])
            ts = float(r["ts"])
            spd = max(0.0, float(r["speed"]))
            speed_count[sid] = speed_count.get(sid, 0) + 1
            if prev_sid == sid:
                dt = ts - prev_ts
                if 0.0 < dt <= 5.0:
                    dist_by_sid[sid] = dist_by_sid.get(sid, 0.0) + ((prev_speed + spd) / 2.0) * (dt / 3600.0)
            prev_sid, prev_ts, prev_speed = sid, ts, spd

        for sid, cnt in speed_count.items():
            if cnt >= 2:
                stats.setdefault(sid, {})["trip_km"] = round(dist_by_sid.get(sid, 0.0), 2)
        return stats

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
            sample_stats = self._session_sample_stats()

        result: List[Dict[str, Any]] = []
        for row in rows:
            sid = int(row["id"])
            st = sample_stats.get(sid, {})
            started_at = float(row["started_at"])
            ended_at = float(row["ended_at"]) if row["ended_at"] is not None else None
            duration_s = (
                round(max(0.0, ended_at - started_at), 3)
                if ended_at is not None
                else None
            )
            result.append(
                {
                    "id": sid,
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
                    "trip_km": st.get("trip_km"),
                    "avg_battery_v": st.get("avg_battery_v"),
                    "max_coolant_temp": st.get("max_coolant_temp"),
                    "max_speed": st.get("max_speed"),
                    "max_rpm": st.get("max_rpm"),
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
