import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from obd_elm327 import OBD2Session, _dec_fuel_type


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


if __name__ == "__main__":
    unittest.main()
