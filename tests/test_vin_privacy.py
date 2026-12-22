import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from obd_elm327 import OBD2Session, _dec_fuel_type, lookup_vin_info, mask_vin


class TestVinPrivacyAndCapabilities(unittest.TestCase):
    def test_mask_vin_redacts_check_digit_and_serial(self):
        masked = mask_vin("MALBM51BLMM123456")
        self.assertEqual(masked, "MALBM51B*M*******")
        self.assertNotIn("123456", masked)
        self.assertEqual(mask_vin("MA3EUA61S00987654"), "MA3EUA61*0*******")
        self.assertEqual(mask_vin("SHORT"), "")

    def test_lookup_vin_info_wmi_only_no_guessed_profile(self):
        info = lookup_vin_info("MALBM51BLP1234567")
        self.assertEqual(info["wmi"], "MAL")
        self.assertEqual(info["make"], "Hyundai (India)")
        self.assertEqual(info["model_year_est"], 2023)
        self.assertEqual(info["masked_vin"], "MALBM51B*P*******")
        self.assertIsNone(info["matched_profile"])

        alto = lookup_vin_info("MA3EUA61S00123456")
        self.assertEqual(alto["make"], "Maruti Suzuki (India)")
        self.assertIsNone(alto["matched_profile"])

    def test_fuel_type_0151_decoder(self):
        self.assertEqual(_dec_fuel_type([1]), "Petrol")
        self.assertEqual(_dec_fuel_type([4]), "Diesel")
        self.assertEqual(_dec_fuel_type([6]), "CNG")
        self.assertEqual(_dec_fuel_type([17]), "Hybrid Petrol")
        self.assertIsNone(_dec_fuel_type([0]))
        self.assertIsNone(_dec_fuel_type([]))

    def test_sim_session_stores_only_masked_vin_and_capabilities(self):
        async def run():
            s = OBD2Session()
            st = await s.connect(mode="sim", vehicle="i20_turbo_dct")
            self.assertEqual(st["vin"], "MALBM51B*M*******")
            self.assertNotIn("123456", st["vin"])
            self.assertEqual(st["vin_info"]["make"], "Hyundai (India)")
            res = await s.read_vin()
            self.assertEqual(res["vin"], "MALBM51B*M*******")
            self.assertNotIn("raw", res)
            await s.read_dtcs()
            self.assertEqual(s.status()["capabilities"]["ignition"], "spark")
            await s.poll_live(fast_only=False)
            caps = s.status()["capabilities"]
            self.assertTrue(caps["direct_injection"])
            self.assertTrue(caps["has_vin"])
            await s.disconnect()

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
