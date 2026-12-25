import asyncio
import csv
import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from fastapi import HTTPException

import server
from obd_elm327 import OBD2Session, _normalize_custom_profile
from session_store import CSV_COLUMNS, RAW_TELEMETRY_COLUMNS, SessionStore


class TestSessionStore(unittest.TestCase):
    def setUp(self) -> None:
        self._tmpdir = tempfile.TemporaryDirectory()
        self.db_path = Path(self._tmpdir.name) / "nested" / "obd2_sessions.db"
        self.store = SessionStore(self.db_path)

    def tearDown(self) -> None:
        self.store.close()
        self._tmpdir.cleanup()

    def test_lifecycle_start_record_end_and_list(self) -> None:
        s1 = self.store.start_session(
            mode="sim",
            address="",
            vehicle="i20_turbo_dct",
            vehicle_name="1.0L Turbo GDi DCT",
            elm_version="ELM327 v1.5",
            protocol="ISO 15765-4 (CAN 11/500)",
            supported_pids=["010C", "010D"],
            started_at=1700000000.000,
        )
        self.store.record_sample(
            s1,
            {
                "timestamp": 1700000000.123,
                "hz": 12.5,
                "poll_ms": 42.3,
                "rpm": 1850,
                "speed": 44,
            },
        )
        self.store.record_sample(
            s1,
            {
                "timestamp": 1700000001.500,
                "hz": 11.0,
                "poll_ms": 48.1,
                "rpm": 2100,
                "speed": 52,
                "coolant_temp": 88.0,
            },
        )
        self.store.end_session(s1, status="completed", ended_at=1700000002.000)

        s2 = self.store.start_session(
            mode="ble",
            address="AA:BB:CC:DD:EE:FF",
            vehicle="alto800",
            vehicle_name="0.8L F8D",
            started_at=1700000010.000,
        )

        sessions = self.store.list_sessions()
        self.assertEqual([s["id"] for s in sessions], [s2, s1])

        first = sessions[1]
        self.assertEqual(first["status"], "completed")
        self.assertEqual(first["sample_count"], 2)
        self.assertEqual(first["duration_s"], 2.0)
        self.assertEqual(first["started_at_iso"], "2023-11-14T22:13:20.000Z")
        self.assertEqual(first["ended_at_iso"], "2023-11-14T22:13:22.000Z")

        second = sessions[0]
        self.assertEqual(second["status"], "recording")
        self.assertIsNone(second["ended_at"])
        self.assertIsNone(second["ended_at_iso"])
        self.assertIsNone(second["duration_s"])

    def test_crash_recovery_marks_recording_as_interrupted(self) -> None:
        with_samples = self.store.start_session(
            mode="sim",
            address="",
            vehicle="i20_turbo_dct",
            vehicle_name="1.0L Turbo GDi DCT",
            started_at=1700000000.000,
        )
        self.store.record_sample(
            with_samples,
            {"timestamp": 1700000005.250, "rpm": 900, "speed": 0},
        )
        without_samples = self.store.start_session(
            mode="serial",
            address="/dev/ttyUSB0",
            vehicle="alto800",
            vehicle_name="0.8L F8D",
            started_at=1700000100.000,
        )
        self.store.close()

        recovered = SessionStore(self.db_path)
        try:
            by_id = {s["id"]: s for s in recovered.list_sessions()}
            self.assertEqual(by_id[with_samples]["status"], "interrupted")
            self.assertEqual(by_id[with_samples]["ended_at"], 1700000005.250)
            self.assertEqual(by_id[with_samples]["duration_s"], 5.25)

            self.assertEqual(by_id[without_samples]["status"], "interrupted")
            self.assertEqual(by_id[without_samples]["ended_at"], 1700000100.000)
            self.assertEqual(by_id[without_samples]["duration_s"], 0.0)
        finally:
            recovered.close()
            self.store = SessionStore(self.db_path)

    def test_strict_exclusion_of_derived_keys(self) -> None:
        sid = self.store.start_session(
            mode="sim",
            address="",
            vehicle="i20_turbo_dct",
            vehicle_name="1.0L Turbo GDi DCT",
            started_at=1700000000.0,
        )
        self.store.record_sample(
            sid,
            {
                "timestamp": 1700000001.0,
                "hz": 10.0,
                "poll_ms": 35.0,
                "rpm": 2500,
                "boost_psi": 12.4,
                "fuel_lph": 4.8,
                "inst_kml": 15.2,
                "trip_km": 12.3,
                "trip_fuel_l": 0.8,
                "trip_avg_kml": 15.4,
                "trip_cost_inr": 80.5,
                "dfco": True,
                "driveScore": 92,
                "drive_score": 92,
                "perf_timer": {"0_100": 9.8},
                "alerts": ["high_temp"],
                "rpm_by_ecu": {"7E8": 2500},
            },
        )

        conn = sqlite3.connect(self.db_path)
        try:
            cols = [row[1] for row in conn.execute("PRAGMA table_info(samples)").fetchall()]
        finally:
            conn.close()

        for forbidden in (
            "boost_psi",
            "fuel_lph",
            "inst_kml",
            "trip_km",
            "trip_fuel_l",
            "trip_avg_kml",
            "trip_cost_inr",
            "dfco",
            "driveScore",
            "drive_score",
            "perf_timer",
            "alerts",
            "rpm_by_ecu",
        ):
            self.assertNotIn(forbidden, cols)

        exported = self.store.export_session_csv(sid)
        self.assertIsNotNone(exported)
        _, csv_text = exported
        header = csv_text.splitlines()[0].split(",")
        self.assertEqual(tuple(header), CSV_COLUMNS)

    def test_csv_export_columns_timestamps_empty_cells_and_quoting(self) -> None:
        self.assertEqual(len(RAW_TELEMETRY_COLUMNS), 31)
        self.assertEqual(
            CSV_COLUMNS,
            ("timestamp_iso", "elapsed_s", "hz", "poll_ms") + RAW_TELEMETRY_COLUMNS,
        )

        sid = self.store.start_session(
            mode="sim/test",
            address="",
            vehicle="i20 turbo!",
            vehicle_name="1.0L Turbo GDi DCT",
            started_at=1700000000.000,
        )
        self.store.record_sample(
            sid,
            {
                "timestamp": 1700000000.123,
                "hz": 14.2,
                "poll_ms": 31.4,
                "rpm": 1200,
                "speed": 30,
                "fuel_status": "Closed loop, using O2",
                "fuel_type": "Gasoline",
            },
        )
        # Fast-only tick missing slow PIDs
        self.store.record_sample(
            sid,
            {
                "timestamp": 1700000000.250,
                "hz": 15.0,
                "poll_ms": 22.0,
                "rpm": 1350,
                "speed": 34,
            },
        )
        self.store.end_session(sid)

        exported = self.store.export_session_csv(sid)
        self.assertIsNotNone(exported)
        filename, csv_text = exported

        self.assertEqual(filename, f"obd2_i20_turbo_sim_test_20231114_221320Z_s{sid}.csv")
        self.assertNotIn("\r\n", csv_text)

        rows = list(csv.reader(io.StringIO(csv_text)))
        self.assertEqual(len(rows), 3)
        self.assertEqual(tuple(rows[0]), CSV_COLUMNS)

        row1 = dict(zip(rows[0], rows[1]))
        self.assertEqual(row1["timestamp_iso"], "2023-11-14T22:13:20.123Z")
        self.assertEqual(row1["elapsed_s"], "0.123")
        self.assertEqual(row1["rpm"], "1200.0")
        self.assertEqual(row1["fuel_status"], "Closed loop, using O2")
        self.assertEqual(row1["fuel_type"], "Gasoline")
        self.assertEqual(row1["coolant_temp"], "")

        row2 = dict(zip(rows[0], rows[2]))
        self.assertEqual(row2["timestamp_iso"], "2023-11-14T22:13:20.250Z")
        self.assertEqual(row2["elapsed_s"], "0.25")
        self.assertEqual(row2["fuel_status"], "")
        self.assertEqual(row2["fuel_type"], "")

    def test_delete_protection_and_cascade(self) -> None:
        sid = self.store.start_session(
            mode="sim",
            address="",
            vehicle="alto800",
            vehicle_name="0.8L F8D",
            started_at=1700000000.0,
        )
        self.store.record_sample(sid, {"timestamp": 1700000001.0, "rpm": 850})

        self.assertEqual(self.store.delete_session(sid), "recording")
        self.assertEqual(self.store.delete_session(999999), "not_found")

        self.store.end_session(sid)
        self.assertEqual(self.store.delete_session(sid), "deleted")
        self.assertEqual(self.store.list_sessions(), [])

        conn = sqlite3.connect(self.db_path)
        try:
            count = conn.execute(
                "SELECT COUNT(*) FROM samples WHERE session_id = ?", (sid,)
            ).fetchone()[0]
        finally:
            conn.close()
        self.assertEqual(count, 0)

    def test_api_routes(self) -> None:
        sid_rec = self.store.start_session(
            mode="sim",
            address="",
            vehicle="alto800",
            vehicle_name="0.8L F8D",
            started_at=1700000000.0,
        )
        sid_done = self.store.start_session(
            mode="sim",
            address="",
            vehicle="i20_turbo_dct",
            vehicle_name="1.0L Turbo GDi DCT",
            started_at=1700000010.0,
        )
        self.store.record_sample(sid_done, {"timestamp": 1700000011.0, "rpm": 1500})
        self.store.end_session(sid_done, ended_at=1700000012.0)

        with patch.object(server, "store", self.store):
            listed = asyncio.run(server.get_sessions())
            ids = [s["id"] for s in listed["sessions"]]
            self.assertEqual(ids, [sid_done, sid_rec])

            exp_ok = asyncio.run(server.export_session(sid_done))
            self.assertEqual(exp_ok.status_code, 200)
            self.assertIn("text/csv", exp_ok.media_type)
            self.assertIn("attachment; filename=", exp_ok.headers["Content-Disposition"])
            self.assertIn("timestamp_iso,elapsed_s,hz,poll_ms,rpm,", exp_ok.body.decode("utf-8"))

            with self.assertRaises(HTTPException) as ctx_404_exp:
                asyncio.run(server.export_session(999999))
            self.assertEqual(ctx_404_exp.exception.status_code, 404)

            with self.assertRaises(HTTPException) as ctx_409:
                asyncio.run(server.delete_session(sid_rec))
            self.assertEqual(ctx_409.exception.status_code, 409)

            with self.assertRaises(HTTPException) as ctx_404_del:
                asyncio.run(server.delete_session(999999))
            self.assertEqual(ctx_404_del.exception.status_code, 404)

            del_200 = asyncio.run(server.delete_session(sid_done))
            self.assertEqual(del_200, {"deleted": True, "id": sid_done})

    def test_custom_profile_normalization_fuel_math_and_status(self) -> None:
        normalized = _normalize_custom_profile(
            "custom_swift",
            {
                "name": "  Swift ZXi  ",
                "displacement_l": 1.197,
                "has_turbo": False,
                "redline_rpm": 6200,
                "cylinders": 4,
                "fuel": "e20",
                "max_boost_psi": 20.0,
            },
        )
        self.assertEqual(normalized["id"], "custom_swift")
        self.assertEqual(normalized["name"], "Swift ZXi")
        self.assertEqual(normalized["displacement_l"], 1.197)
        self.assertFalse(normalized["has_turbo"])
        self.assertEqual(normalized["redline_rpm"], 6200)
        self.assertEqual(normalized["max_rpm"], 7000)
        self.assertEqual(normalized["max_speed"], 220)
        self.assertEqual(normalized["specs"]["cylinders"], 4)
        self.assertEqual(normalized["specs"]["fuel"], "e20")
        self.assertEqual(normalized["specs"]["max_boost_psi"], 0.0)
        self.assertEqual(normalized["specs"]["iat_warn_c"], 58)

        clamped = _normalize_custom_profile(
            "custom_clamp",
            {
                "name": "   ",
                "displacement_l": 99.0,
                "has_turbo": True,
                "redline_rpm": 15000,
                "specs": {"cylinders": 20, "fuel": "nitro", "max_boost_psi": 80.0},
            },
        )
        self.assertEqual(clamped["name"], "Custom Vehicle")
        self.assertEqual(clamped["displacement_l"], 8.0)
        self.assertEqual(clamped["redline_rpm"], 10000)
        self.assertEqual(clamped["max_rpm"], 10800)
        self.assertEqual(clamped["specs"]["cylinders"], 12)
        self.assertEqual(clamped["specs"]["fuel"], "petrol")
        self.assertEqual(clamped["specs"]["max_boost_psi"], 45.0)
        self.assertEqual(clamped["specs"]["iat_warn_c"], 72)

        class _FakeTransport:
            async def connect(self) -> None:
                return None

            async def close(self) -> None:
                return None

            async def send_command(self, cmd: str, timeout: float = 2.0) -> str:
                c = cmd.strip().upper()
                if c == "010C":
                    # 2000 rpm -> (2000*4)=8000=0x1F40
                    return "41 0C 1F 40"
                if c == "010D":
                    return "41 0D 3C"  # 60 km/h
                if c == "010B":
                    return "41 0B 6E"  # 110 kPa MAP
                if c == "010F":
                    return "41 0F 4B"  # 35 C IAT
                if c == "0111":
                    return "41 11 80"  # ~50% throttle
                if c == "ATRV":
                    return "14.1V"
                return "NO DATA"

        async def _run_poll(custom_prof: dict) -> tuple[dict, dict, dict]:
            sess = OBD2Session()
            sess.transport = _FakeTransport()
            sess.mode = "serial"
            sess.vehicle = "custom_test"
            sess._custom_profile = _normalize_custom_profile("custom_test", custom_prof)
            sess.supported_pids = {"010C", "010D", "010B", "010F", "0111"}
            st = sess.status()
            m = await sess.poll_live(fast_only=False)
            await sess.disconnect()
            return st, m, sess.status()

        st_na, m_na, st_after = asyncio.run(
            _run_poll({"name": "Custom 1.0 NA", "displacement_l": 1.0, "has_turbo": False})
        )
        self.assertEqual(st_na["vehicle_profile"]["name"], "Custom 1.0 NA")
        self.assertNotIn("boost_psi", m_na)
        self.assertEqual(st_after["vehicle_profile"]["id"], "generic")

        st_turbo, m_turbo, _ = asyncio.run(
            _run_poll({"name": "Custom 2.0 Turbo", "displacement_l": 2.0, "has_turbo": True})
        )
        self.assertEqual(st_turbo["vehicle_profile"]["name"], "Custom 2.0 Turbo")
        self.assertIn("boost_psi", m_turbo)
        self.assertAlmostEqual(m_turbo["fuel_lph"], m_na["fuel_lph"] * 2.0, delta=0.1)

    def test_session_trends_and_api_route(self) -> None:
        s1 = self.store.start_session(
            mode="sim",
            address="",
            vehicle="alto800",
            vehicle_name="Alto 800",
            started_at=1700000000.0,
        )
        self.store.record_sample(
            s1,
            {
                "timestamp": 1700000001.0,
                "battery_v": 14.0,
                "ctrl_mod_v": 13.8,
                "ltft": 2.0,
                "stft": -1.0,
                "coolant_temp": 90.0,
                "speed": 40.0,
                "rpm": 2200.0,
            },
        )
        self.store.record_sample(
            s1,
            {
                "timestamp": 1700000003.0,
                "battery_v": 13.6,
                "ctrl_mod_v": 13.4,
                "ltft": 4.0,
                "stft": 1.0,
                "coolant_temp": 95.0,
                "speed": 60.0,
                "rpm": 3100.0,
            },
        )
        self.store.end_session(s1, status="completed", ended_at=1700000010.0)

        # Completed session with no samples -> aggregates should be None
        s2 = self.store.start_session(
            mode="ble",
            address="AA:BB",
            vehicle="custom_car",
            vehicle_name="Custom 1.5L",
            started_at=1700000020.0,
        )
        self.store.end_session(s2, status="completed", ended_at=1700000025.0)

        # Active recording session with 0 samples -> excluded from trends
        self.store.start_session(
            mode="sim",
            address="",
            vehicle="generic",
            vehicle_name="Generic",
            started_at=1700000030.0,
        )

        trends = self.store.get_session_trends(limit=30)
        self.assertEqual([s["id"] for s in trends["sessions"]], [s2, s1])

        first = trends["sessions"][1]
        self.assertEqual(first["avg_battery_v"], 13.8)
        self.assertEqual(first["min_battery_v"], 13.6)
        self.assertEqual(first["avg_ctrl_mod_v"], 13.6)
        self.assertEqual(first["avg_ltft"], 3.0)
        self.assertEqual(first["avg_stft"], 0.0)
        self.assertEqual(first["max_coolant_temp"], 95.0)
        self.assertEqual(first["avg_speed"], 50.0)
        self.assertEqual(first["max_speed"], 60.0)
        self.assertEqual(first["max_rpm"], 3100.0)
        self.assertEqual(first["duration_s"], 10.0)

        empty_sess = trends["sessions"][0]
        self.assertIsNone(empty_sess["avg_battery_v"])
        self.assertIsNone(empty_sess["max_coolant_temp"])

        summary = trends["summary"]
        self.assertEqual(summary["total_sessions"], 2)
        self.assertEqual(summary["latest_battery_v"], 13.8)
        self.assertEqual(summary["avg_battery_v"], 13.8)
        self.assertEqual(summary["avg_ltft"], 3.0)
        self.assertEqual(summary["max_coolant_temp"], 95.0)

        with patch.object(server, "store", self.store):
            api_res = asyncio.run(server.get_session_trends(limit=1))
            self.assertEqual(len(api_res["sessions"]), 1)
            self.assertEqual(api_res["sessions"][0]["id"], s2)

        # Verify /api/sessions/trends is registered before /api/sessions/{session_id}/export
        route_paths = [getattr(r, "path", None) for r in server.app.routes]
        self.assertLess(
            route_paths.index("/api/sessions/trends"),
            route_paths.index("/api/sessions/{session_id}/export"),
        )

    def test_fuel_level_012f_decode_store_export_and_migration(self) -> None:
        async def _poll_sim_fuel_level() -> tuple[dict, bool]:
            sess = OBD2Session()
            await sess.connect(mode="sim", vehicle="i20_turbo_dct")
            try:
                metrics = await sess.poll_live(fast_only=False)
                return metrics, "012F" in sess.supported_pids
            finally:
                await sess.disconnect()

        metrics, pid_supported = asyncio.run(_poll_sim_fuel_level())
        self.assertTrue(pid_supported)
        self.assertAlmostEqual(metrics["fuel_level_pct"], 65.1, places=1)

        sid = self.store.start_session(
            mode="sim",
            address="",
            vehicle="i20_turbo_dct",
            vehicle_name="1.0L Turbo GDi DCT",
            supported_pids=["012F"],
            started_at=1700000000.0,
        )
        self.store.record_sample(
            sid,
            {
                "timestamp": 1700000001.0,
                "fuel_level_pct": metrics["fuel_level_pct"],
            },
        )
        self.store.end_session(sid, ended_at=1700000002.0)

        exported = self.store.export_session_csv(sid)
        self.assertIsNotNone(exported)
        _, csv_text = exported
        rows = list(csv.reader(io.StringIO(csv_text)))
        row1 = dict(zip(rows[0], rows[1]))
        self.assertIn("fuel_level_pct", rows[0])
        self.assertEqual(row1["fuel_level_pct"], "65.1")

        # Existing DB without fuel_level_pct migrates cleanly and idempotently
        legacy_db = Path(self._tmpdir.name) / "legacy.db"
        conn = sqlite3.connect(legacy_db)
        try:
            conn.executescript(
                """
                CREATE TABLE sessions (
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
                CREATE TABLE samples (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
                    ts REAL NOT NULL,
                    elapsed_s REAL NOT NULL,
                    rpm REAL
                );
                """
            )
            conn.commit()
        finally:
            conn.close()

        migrated = SessionStore(legacy_db)
        try:
            migrated_cols = {
                row[1]
                for row in migrated._conn.execute("PRAGMA table_info(samples)").fetchall()
            }
            self.assertIn("fuel_level_pct", migrated_cols)
            # Re-running _create_schema is idempotent
            migrated._create_schema()
        finally:
            migrated.close()


if __name__ == "__main__":
    unittest.main()
