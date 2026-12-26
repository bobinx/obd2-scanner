import asyncio
import csv
import io
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from obd.pids import PID_BY_CODE, PID_BY_KEY, _dec_abs_load, _dec_wb_lambda, _dec_wb_ma, _dec_wb_v
from obd_elm327 import OBD2Session, _dec_fuel_type
from session_store import SessionStore


class TestEcuCapabilities(unittest.TestCase):
    def test_fuel_type_0151_decoder(self):
        self.assertEqual(_dec_fuel_type([1]), "Petrol")
        self.assertEqual(_dec_fuel_type([4]), "Diesel")
        self.assertEqual(_dec_fuel_type([6]), "CNG")
        self.assertEqual(_dec_fuel_type([17]), "Hybrid Petrol")
        self.assertIsNone(_dec_fuel_type([0]))
        self.assertIsNone(_dec_fuel_type([]))

    def test_sim_session_detects_ecu_capabilities_without_vin_bloat(self):
        async def run():
            s = OBD2Session()
            st = await s.connect(mode="sim", vehicle="i20_turbo_dct")
            self.assertNotIn("vin", st)
            self.assertNotIn("vin_info", st)
            await s.read_dtcs()
            self.assertEqual(s.status()["capabilities"]["ignition"], "spark")
            await s.poll_live(fast_only=False)
            caps = s.status()["capabilities"]
            self.assertTrue(caps["direct_injection"])
            self.assertTrue(caps["has_o2_b1s2"])
            await s.disconnect()

        asyncio.run(run())

    def test_pid_cadence_and_dead_pid_blacklisting(self):
        class _RecordingTransport:
            def __init__(self):
                self.commands = []

            async def send_command(self, cmd: str, timeout: float = 0.8) -> str:
                self.commands.append(cmd)
                responses = {
                    "010C": "41 0C 1A F8",
                    "0151": "41 51 01",
                    "012F": "41 2F A6",
                    "0133": "41 33 65",
                    "0146": "NO DATA",
                    "0123": "7F 01 12",
                    "ATRV": "13.8V",
                }
                return responses.get(cmd, "NO DATA")

            async def close(self):
                pass

        async def run():
            s = OBD2Session()
            transport = _RecordingTransport()
            s.transport = transport
            s.mode = "serial"
            s.vehicle = "generic"
            s.supported_pids = {"010C", "0151", "012F", "0133", "0146", "0123"}

            m1 = await s.poll_live(fast_only=False, include_slow=True)
            self.assertEqual(m1["fuel_type"], "Petrol")
            self.assertIn("fuel_level_pct", m1)
            self.assertIn("baro_kpa", m1)
            self.assertEqual(s._rt.dead_pids, {"0146", "0123"})
            self.assertEqual(s._rt.polled_static_pids, {"0151"})

            transport.commands.clear()
            m2 = await s.poll_live(fast_only=False, include_slow=False)
            self.assertNotIn("0151", transport.commands)
            self.assertNotIn("012F", transport.commands)
            self.assertNotIn("0133", transport.commands)
            self.assertNotIn("0146", transport.commands)
            self.assertNotIn("0123", transport.commands)
            self.assertNotIn("fuel_level_pct", m2)
            self.assertNotIn("baro_kpa", m2)

            transport.commands.clear()
            m3 = await s.poll_live(fast_only=False, include_slow=True)
            self.assertNotIn("0151", transport.commands)
            self.assertIn("012F", transport.commands)
            self.assertIn("0133", transport.commands)
            self.assertNotIn("0146", transport.commands)
            self.assertNotIn("0123", transport.commands)
            self.assertIn("fuel_level_pct", m3)
            self.assertIn("baro_kpa", m3)

            await s.disconnect()
            self.assertEqual(s._rt.dead_pids, set())
            self.assertEqual(s._rt.polled_static_pids, set())

        asyncio.run(run())

    def test_only_keys_respects_slow_pids_and_dedups_wideband(self):
        sent = []

        class _CountingTransport:
            async def send_command(self, cmd: str, timeout: float = 0.8) -> str:
                sent.append(cmd)
                return {
                    "010C": "41 0C 0C 80",
                    "0133": "41 33 65",
                    "0124": "41 24 80 00 30 00",
                    "0134": "41 34 80 00 81 00",
                    "ATRV": "14.1V",
                }.get(cmd, "NO DATA")

            async def close(self):
                pass

        async def run():
            s = OBD2Session()
            s.transport = _CountingTransport()
            s.mode = "serial"
            s.vehicle = "generic"
            s.supported_pids = {"010C", "0133", "0124", "0134"}

            # First poll with only_keys and include_slow=False reads 0133 once,
            # and skips 0134 because 0124 is supported for o2_b1s1_wb_lambda.
            sent.clear()
            m1 = await s.poll_live(fast_only=False, include_slow=False, only_keys={"rpm", "baro_kpa", "o2_b1s1_wb_lambda"})
            self.assertIn("0133", sent)
            self.assertIn("0124", sent)
            self.assertNotIn("0134", sent)
            self.assertEqual(m1["baro_kpa"], 101)

            # Second poll with include_slow=False skips 0133 (already polled once).
            sent.clear()
            await s.poll_live(fast_only=False, include_slow=False, only_keys={"rpm", "baro_kpa", "o2_b1s1_wb_lambda"})
            self.assertNotIn("0133", sent)
            self.assertIn("0124", sent)
            self.assertNotIn("0134", sent)

            # Slow tick (include_slow=True) refreshes 0133.
            sent.clear()
            await s.poll_live(fast_only=False, include_slow=True, only_keys={"rpm", "baro_kpa"})
            self.assertIn("0133", sent)

            # Fallback: if 0124 is marked dead, 0134 is polled automatically.
            s._rt.dead_pids.add("0124")
            sent.clear()
            m4 = await s.poll_live(fast_only=False, include_slow=False, only_keys={"o2_b1s1_wb_lambda"})
            self.assertNotIn("0124", sent)
            self.assertIn("0134", sent)
            self.assertAlmostEqual(m4["o2_b1s1_wb_lambda"], 1.0, places=3)

        asyncio.run(run())

    def test_wideband_abs_load_and_rel_throttle_decode_store_export_and_migration(self):
        # Direct decoder checks
        self.assertAlmostEqual(_dec_wb_lambda([0x80, 0x00]), 1.0, places=3)
        self.assertAlmostEqual(_dec_wb_v([0x80, 0x00, 0x30, 0x00]), 1.5, places=3)
        self.assertAlmostEqual(_dec_wb_ma([0x80, 0x00, 0x80, 0x00]), 0.0, places=2)
        self.assertAlmostEqual(_dec_abs_load([0x00, 0xFF]), 100.0, places=1)
        self.assertIsNone(_dec_wb_lambda([0x80]))
        self.assertIsNone(_dec_wb_v([0x80, 0x00]))
        self.assertIsNone(_dec_wb_ma([0x80, 0x00]))
        self.assertIsNone(_dec_abs_load([0x00]))

        self.assertEqual(PID_BY_CODE["0124"].key, "o2_b1s1_wb_lambda")
        self.assertEqual(PID_BY_CODE["0134"].key, "o2_b1s1_wb_lambda")
        self.assertEqual(PID_BY_CODE["0143"].key, "abs_load_pct")
        self.assertEqual(PID_BY_CODE["0145"].key, "rel_throttle_pct")
        self.assertEqual(PID_BY_KEY["o2_b1s1_wb_lambda"].pid, "0124")

        # Session polling with 0124, 0134, 0143, 0145
        class _WidebandTransport:
            async def send_command(self, cmd: str, timeout: float = 0.8) -> str:
                return {
                    "0124": "41 24 80 00 30 00",
                    "0134": "41 34 80 00 81 00",
                    "0143": "41 43 01 46",
                    "0145": "41 45 40",
                    "ATRV": "14.2V",
                }.get(cmd, "NO DATA")

            async def close(self):
                pass

        async def run_poll():
            s = OBD2Session()
            s.transport = _WidebandTransport()
            s.mode = "serial"
            s.vehicle = "generic"
            s.supported_pids = {"0124", "0143", "0145"}
            m24 = await s.poll_live(fast_only=False)
            self.assertAlmostEqual(m24["o2_b1s1_wb_lambda"], 1.0, places=3)
            self.assertAlmostEqual(m24["o2_b1s1_wb_v"], 1.5, places=3)
            self.assertAlmostEqual(m24["abs_load_pct"], 127.8, places=1)
            self.assertAlmostEqual(m24["rel_throttle_pct"], 25.1, places=1)

            s.supported_pids = {"0134"}
            m34 = await s.poll_live(fast_only=False)
            self.assertAlmostEqual(m34["o2_b1s1_wb_lambda"], 1.0, places=3)
            self.assertAlmostEqual(m34["o2_b1s1_wb_ma"], 1.0, places=2)

            # Also verify SimulatedTransport for i20_turbo_dct advertises and decodes 0124, 0143, 0145
            sim = OBD2Session()
            await sim.connect(mode="sim", vehicle="i20_turbo_dct")
            self.assertTrue({"0124", "0143", "0145"}.issubset(sim.supported_pids))
            msim = await sim.poll_live(fast_only=False)
            self.assertIn("o2_b1s1_wb_lambda", msim)
            self.assertIn("o2_b1s1_wb_v", msim)
            self.assertIn("abs_load_pct", msim)
            self.assertIn("rel_throttle_pct", msim)
            await sim.disconnect()
            return m24, m34

        m24, m34 = asyncio.run(run_poll())

        # SessionStore recording, CSV export, and legacy DB migration
        with tempfile.TemporaryDirectory() as tmpdir:
            db_path = Path(tmpdir) / "sessions.db"
            store = SessionStore(db_path)
            try:
                sid = store.start_session(
                    mode="sim",
                    address="",
                    vehicle="i20_turbo_dct",
                    vehicle_name="1.0L Turbo GDi DCT",
                    supported_pids=["0124", "0134", "0143", "0145"],
                    started_at=1700000000.0,
                )
                store.record_sample(
                    sid,
                    {
                        "timestamp": 1700000001.0,
                        "o2_b1s1_wb_lambda": m24["o2_b1s1_wb_lambda"],
                        "o2_b1s1_wb_v": m24["o2_b1s1_wb_v"],
                        "o2_b1s1_wb_ma": m34["o2_b1s1_wb_ma"],
                        "abs_load_pct": m24["abs_load_pct"],
                        "rel_throttle_pct": m24["rel_throttle_pct"],
                    },
                )
                store.end_session(sid, ended_at=1700000002.0)

                exported = store.export_session_csv(sid)
                self.assertIsNotNone(exported)
                _, csv_text = exported
                rows = list(csv.reader(io.StringIO(csv_text)))
                row1 = dict(zip(rows[0], rows[1]))
                for col in (
                    "o2_b1s1_wb_lambda",
                    "o2_b1s1_wb_v",
                    "o2_b1s1_wb_ma",
                    "abs_load_pct",
                    "rel_throttle_pct",
                ):
                    self.assertIn(col, rows[0])
                self.assertEqual(row1["o2_b1s1_wb_lambda"], "1.0")
                self.assertEqual(row1["o2_b1s1_wb_v"], "1.5")
                self.assertEqual(row1["o2_b1s1_wb_ma"], "1.0")
                self.assertEqual(row1["abs_load_pct"], "127.8")
                self.assertEqual(row1["rel_throttle_pct"], "25.1")
            finally:
                store.close()

            legacy_db = Path(tmpdir) / "legacy.db"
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
                for col in (
                    "o2_b1s1_wb_lambda",
                    "o2_b1s1_wb_v",
                    "o2_b1s1_wb_ma",
                    "abs_load_pct",
                    "rel_throttle_pct",
                ):
                    self.assertIn(col, migrated_cols)
                migrated._create_schema()
            finally:
                migrated.close()


if __name__ == "__main__":
    unittest.main()
