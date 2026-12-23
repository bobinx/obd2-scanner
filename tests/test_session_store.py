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
        self.assertEqual(len(RAW_TELEMETRY_COLUMNS), 30)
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


if __name__ == "__main__":
    unittest.main()
