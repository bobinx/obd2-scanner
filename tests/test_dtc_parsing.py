import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from obd_elm327 import FaultEvaluator, VEHICLE_PROFILES, extract_dtcs_from_response


class TestDTCParsing(unittest.TestCase):
    def test_empty_single_frame_modes(self):
        self.assertEqual(extract_dtcs_from_response("43 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("47 00", "47"), [])
        self.assertEqual(extract_dtcs_from_response("4A 00", "4A"), [])

    def test_empty_multi_ecu_can_no_false_positives(self):
        # Regression: earlier iOS parser merged both lines into 43004300 -> C0300 / C0700 / C0A00
        self.assertEqual(extract_dtcs_from_response("43 00\r\n43 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("47 00\r\n47 00", "47"), [])
        self.assertEqual(extract_dtcs_from_response("4A 00\r\n4A 00", "4A"), [])

    def test_zero_count_odd_payload_ignored(self):
        # Explicit count == 0 guard prevents trailing bytes from decoding as C0300
        self.assertEqual(extract_dtcs_from_response("43 00 43 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("47 00 47 00", "47"), [])
        self.assertEqual(extract_dtcs_from_response("4A 00 4A 00", "4A"), [])

    def test_isotp_length_headers_and_noise(self):
        self.assertEqual(extract_dtcs_from_response("043", "43"), [])
        self.assertEqual(extract_dtcs_from_response("043\r\n0: 43 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("002\r\n0: 43 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("SEARCHING...\r\n43 00\r\nNO DATA", "43"), [])

    def test_can_single_and_multiframe_dtcs(self):
        self.assertEqual(extract_dtcs_from_response("43 01 01 33", "43"), ["P0133"])
        self.assertEqual(extract_dtcs_from_response("43 02 01 33 03 00", "43"), ["P0133", "P0300"])
        self.assertEqual(
            extract_dtcs_from_response("00C\r\n0: 43 04 01 33 03 00\r\n1: 04 20 01 71 00 00", "43"),
            ["P0133", "P0300", "P0420", "P0171"],
        )
        self.assertEqual(extract_dtcs_from_response("47 01 04 20", "47"), ["P0420"])
        self.assertEqual(extract_dtcs_from_response("4A 01 01 71", "4A"), ["P0171"])

    def test_can_trailing_zero_padding(self):
        self.assertEqual(extract_dtcs_from_response("43 00 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("43 00 00 00 00 00 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("43 02 01 33 03 00 00 00 00", "43"), ["P0133", "P0300"])

    def test_can_headers_multi_ecu(self):
        self.assertEqual(extract_dtcs_from_response("7E8 02 43 00\r\n7E9 02 43 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("7E8 02 43 00\r\n7E9 04 43 01 07 00", "43"), ["P0700"])
        self.assertEqual(extract_dtcs_from_response("7E8 04 43 01 04 20\r\n7E9 02 43 00", "43"), ["P0420"])
        self.assertEqual(extract_dtcs_from_response("18DAF110 02 43 00\r\n18DAF118 04 43 01 07 00", "43", is_can=True), ["P0700"])

    def test_legacy_kwp_iso9141_alto800_frames(self):
        # Older protocols return 6 data bytes (even length, no count byte), zero-padded
        self.assertEqual(extract_dtcs_from_response("43 00 00 00 00 00 00", "43", is_can=False), [])
        self.assertEqual(extract_dtcs_from_response("43 01 33 00 00 00 00", "43", is_can=False), ["P0133"])
        self.assertEqual(
            extract_dtcs_from_response("43 01 33 04 20 03 00", "43", is_can=False),
            ["P0133", "P0420", "P0300"],
        )
        # Also passes with auto-detection (is_can=None)
        self.assertEqual(extract_dtcs_from_response("43 00 00 00 00 00 00", "43"), [])
        self.assertEqual(extract_dtcs_from_response("43 01 33 00 00 00 00", "43"), ["P0133"])
        self.assertEqual(
            extract_dtcs_from_response("43 01 33 04 20 03 00", "43"),
            ["P0133", "P0420", "P0300"],
        )

    def test_thermostat_warmup_guard_i20(self):
        prof = VEHICLE_PROFILES["i20_turbo_dct"]
        fe = FaultEvaluator()
        for _ in range(4):
            alerts, _ = fe.evaluate({"coolant_temp": 71.0, "run_time_s": 180.0, "rpm": 850.0}, prof)
        self.assertFalse(any(a["id"] == "thermostat_stuck_open" for a in alerts))

        for _ in range(3):
            alerts, _ = fe.evaluate({"coolant_temp": 71.0, "run_time_s": 450.0, "rpm": 850.0}, prof)
        self.assertTrue(any(a["id"] == "thermostat_stuck_open" for a in alerts))

    def test_vehicle_names_omit_brands(self):
        for vid, prof in VEHICLE_PROFILES.items():
            name = prof["name"]
            self.assertNotIn("Hyundai", name, f"{vid} name includes brand")
            self.assertNotIn("Maruti", name, f"{vid} name includes brand")
            self.assertNotIn("Suzuki", name, f"{vid} name includes brand")


if __name__ == "__main__":
    unittest.main()
