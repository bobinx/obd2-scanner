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


if __name__ == "__main__":
    unittest.main()
