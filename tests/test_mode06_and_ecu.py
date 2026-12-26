import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from obd_elm327 import (
    OBD2Session,
    parse_ecu_responses,
    parse_hex_bytes,
    parse_mode06_can_payload,
    parse_mode06_legacy_payload,
    select_primary_ecu,
)


class TestEcuFramingAndIsotp(unittest.TestCase):
    def test_ath1_ats1_and_ats0_multi_ecu_0131_deterministic(self):
        # 7E8=41565 (0xA25D), 7E9=43052 (0xA82C) — must always select 7E8 regardless of arrival order!
        raw_spaced_7e8_first = "7E8 04 41 31 A2 5D 00 00 00\r\n7E9 04 41 31 A8 2C 00 00 00"
        raw_spaced_7e9_first = "7E9 04 41 31 A8 2C 00 00 00\r\n7E8 04 41 31 A2 5D 00 00 00"
        raw_unspaced_7e9_first = "7E9044131A82C000000\r\n7E8044131A25D000000"

        for raw in (raw_spaced_7e8_first, raw_spaced_7e9_first, raw_unspaced_7e9_first):
            resps = parse_ecu_responses(raw, "4131", protocol="ISO 15765-4 (CAN 11/500)")
            by_ecu = {r["ecu_id"]: (r["payload"][0] << 8) | r["payload"][1] for r in resps}
            self.assertEqual(by_ecu, {"7E8": 41565, "7E9": 43052})
            ecu, val = select_primary_ecu(by_ecu)
            self.assertEqual((ecu, val), ("7E8", 41565))
            p = parse_hex_bytes(raw, "4131", protocol="ISO 15765-4 (CAN 11/500)")
            self.assertEqual((p[0] << 8) | p[1], 41565)

    def test_29bit_can_headers_isotp_single_and_multiframe(self):
        raw = (
            "18DAF110 10 14 49 02 01 4D 41 33\r\n"
            "18DAF110 21 45 55 41 36 31 53 30\r\n"
            "18DAF110 22 30 31 32 33 34 35 36"
        )
        resps = parse_ecu_responses(raw, "4902", protocol="ISO 15765-4 (CAN 29/500)")
        self.assertEqual(len(resps), 1)
        self.assertEqual(resps[0]["ecu_id"], "18DAF110")
        self.assertEqual(len(resps[0]["payload"]), 18)  # 0x14 - len(4902) = 18 bytes
        vin = "".join(chr(b) for b in resps[0]["payload"][1:])
        self.assertEqual(vin, "MA3EUA61S00123456")

    def test_ath0_continuation_frame_starting_with_prefix_not_split(self):
        # Frame 1 starts with bytes 46 01 — old parser falsely split the buffer here!
        raw = (
            "013\r\n"
            "0: 46 01 01 0A 01 00\r\n"
            "1: 46 01 01 02 0A 01 50\r\n"
            "2: 00 64 02 58 00 00"
        )
        resps = parse_ecu_responses(raw, "4601", protocol="ISO 15765-4 (CAN 11/500)")
        self.assertEqual(len(resps), 1)
        self.assertEqual(resps[0]["payload"][:4], [0x01, 0x0A, 0x01, 0x00])
        self.assertEqual(resps[0]["payload"][4:6], [0x46, 0x01])

    def test_legacy_iso9141_header_and_checksum_validation(self):
        # 48 6B 10 41 31 89 85 <CS>
        body_ok = [0x48, 0x6B, 0x10, 0x41, 0x31, 0x89, 0x85]
        cs_ok = sum(body_ok) & 0xFF
        line_ok = " ".join(f"{b:02X}" for b in body_ok + [cs_ok])
        resps = parse_ecu_responses(line_ok, "4131", protocol="ISO 9141-2")
        self.assertEqual(len(resps), 1)
        self.assertEqual(resps[0]["ecu_id"], "10")
        self.assertEqual((resps[0]["payload"][0] << 8) | resps[0]["payload"][1], 0x8985)

        # Corrupt checksum must be rejected
        line_bad = " ".join(f"{b:02X}" for b in body_ok + [(cs_ok ^ 0xFF)])
        self.assertEqual(parse_ecu_responses(line_bad, "4131", protocol="ISO 9141-2"), [])

    def test_legacy_kwp2000_header_and_length(self):
        # 84 F1 10 41 31 01 F4 <CS>
        body = [0x84, 0xF1, 0x10, 0x41, 0x31, 0x01, 0xF4]
        cs = sum(body) & 0xFF
        raw = " ".join(f"{b:02X}" for b in body + [cs])
        resps = parse_ecu_responses(raw, "4131", protocol="ISO 14230-4 (KWP FAST)")
        self.assertEqual(len(resps), 1)
        self.assertEqual(resps[0]["ecu_id"], "10")
        self.assertEqual((resps[0]["payload"][0] << 8) | resps[0]["payload"][1], 500)


class TestMode06Parsing(unittest.TestCase):
    def test_can_multirecord_9byte_stride_ath1_isotp(self):
        # 3 records (total length = 2 + 8 + 9 + 9 = 28 = 0x01C bytes)
        raw = (
            "7E8 10 1C 46 01 01 0A 01 00\r\n"
            "7E8 21 00 C8 01 F4 01 02 0A\r\n"
            "7E8 22 01 50 00 64 02 58 01\r\n"
            "7E8 23 03 0B 00 20 00 00 00\r\n"
            "7E8 24 64 00 00 00 00 00 00"
        )
        resps = parse_ecu_responses(raw, "4601", protocol="ISO 15765-4 (CAN 11/500)")
        self.assertEqual(len(resps), 1)
        self.assertEqual(resps[0]["ecu_id"], "7E8")
        # Length strictly truncated to 0x1C - 2 = 26 bytes (no trailing zero padding!)
        self.assertEqual(len(resps[0]["payload"]), 26)
        tests, errs = parse_mode06_can_payload(0x01, resps[0]["payload"], ecu_id="7E8")
        self.assertEqual(errs, [])
        self.assertEqual(len(tests), 3)
        self.assertEqual(tests[0]["tid"], "0x01")
        self.assertEqual(tests[0]["raw_value"], 256)
        self.assertEqual(tests[0]["unit"], "mV")
        self.assertTrue(tests[0]["passed"])
        self.assertEqual(tests[1]["tid"], "0x02")
        self.assertEqual(tests[1]["raw_value"], 336)
        self.assertTrue(tests[1]["passed"])
        self.assertEqual(tests[2]["tid"], "0x03")
        self.assertEqual(tests[2]["raw_value"], 32)
        self.assertEqual(tests[2]["unit"], "V")
        self.assertTrue(tests[2]["passed"])

    def test_mode06_status_edge_cases(self):
        # Build payload (after 46 01):
        # 1) Incomplete: TID=01, UASID=01, val=0, min=0, max=0
        rec_incomplete = [0x01, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]
        # 2) No limits: MID=01, TID=02, UASID=01, val=5, min=0, max=0
        rec_no_limits = [0x01, 0x02, 0x01, 0x00, 0x05, 0x00, 0x00, 0x00, 0x00]
        # 3) Invalid limits (min > max): MID=01, TID=03, UASID=01, val=5, min=10, max=2
        rec_invalid = [0x01, 0x03, 0x01, 0x00, 0x05, 0x00, 0x0A, 0x00, 0x02]
        # 4) Signed UASID 0x81 (-10 in [-20, 20] -> PASS)
        rec_signed_pass = [0x01, 0x04, 0x81, 0xFF, 0xF6, 0xFF, 0xEC, 0x00, 0x14]
        # 5) Reserved TID 0x00 (must be skipped)
        rec_skip_tid0 = [0x01, 0x00, 0x01, 0xFF, 0xFF, 0x00, 0x01, 0x00, 0x02]
        # 6) Reserved UASID 0xFF (unknown_uasid, passed=None)
        rec_res_uasid = [0x01, 0x05, 0xFF, 0x00, 0x10, 0x00, 0x00, 0x00, 0x20]
        # 7) Unknown UASID 0x7E (unknown_uasid, passed=None, unit=None)
        rec_unk_uasid = [0x01, 0x06, 0x7E, 0x00, 0x10, 0x00, 0x05, 0x00, 0x20]
        # 8) Real FAIL: MID=01, TID=07, UASID=01, val=50, min=10, max=20
        rec_fail = [0x01, 0x07, 0x01, 0x00, 0x32, 0x00, 0x0A, 0x00, 0x14]

        payload = (
            rec_incomplete
            + rec_no_limits
            + rec_invalid
            + rec_signed_pass
            + rec_skip_tid0
            + rec_res_uasid
            + rec_unk_uasid
            + rec_fail
        )
        tests, errs = parse_mode06_can_payload(0x01, payload, ecu_id="7E8")
        self.assertEqual(errs, [])
        by_tid = {t["tid"]: t for t in tests}
        self.assertNotIn("0x00", by_tid)
        self.assertEqual((by_tid["0x01"]["status"], by_tid["0x01"]["passed"]), ("incomplete", None))
        self.assertEqual((by_tid["0x02"]["status"], by_tid["0x02"]["passed"]), ("no_limits", None))
        self.assertEqual((by_tid["0x03"]["status"], by_tid["0x03"]["passed"]), ("invalid_limits", None))
        self.assertEqual((by_tid["0x04"]["status"], by_tid["0x04"]["passed"], by_tid["0x04"]["value"]), ("pass", True, -10.0))
        self.assertEqual((by_tid["0x05"]["status"], by_tid["0x05"]["passed"], by_tid["0x05"]["unit"]), ("unknown_uasid", None, None))
        self.assertEqual((by_tid["0x06"]["status"], by_tid["0x06"]["passed"], by_tid["0x06"]["unit"]), ("unknown_uasid", None, None))
        self.assertEqual((by_tid["0x07"]["status"], by_tid["0x07"]["passed"]), ("fail", False))

    def test_mode06_hyundai_i20_uasids(self):
        # Verified ISO 15031-5 / SAE J1979 UASIDs captured from 2023 i20 Turbo DCT
        # 0x0E (0.001 A): 569 in [200, 65535] -> 0.569 A PASS
        rec_0e = [0x42, 0x8C, 0x0E, 0x02, 0x39, 0x00, 0xC8, 0xFF, 0xFF]
        tests, errs = parse_mode06_can_payload(0x42, rec_0e[1:], ecu_id="7E8")
        self.assertEqual(errs, [])
        self.assertEqual((tests[0]["unit"], tests[0]["value"], tests[0]["status"]), ("A", 0.569, "pass"))

        # 0x16 (0.1 C, offset -40): 8705 in [7950, 65535] -> 830.5 C PASS
        rec_16 = [0x41, 0x81, 0x16, 0x22, 0x01, 0x1F, 0x0E, 0xFF, 0xFF]
        tests, errs = parse_mode06_can_payload(0x41, rec_16[1:], ecu_id="7E8")
        self.assertEqual(errs, [])
        self.assertEqual((tests[0]["unit"], tests[0]["value"], tests[0]["min"], tests[0]["status"]), ("°C", 830.5, 755.0, "pass"))

        # 0x10 (1 ms), 0x20 (ratio), 0x24 (count), 0x3A (g), 0x85 (signed count), 0x9C (signed deg), 0xFE (signed Pa)
        t_10, _ = parse_mode06_can_payload(0x02, [0x05, 0x10, 0x00, 0x32, 0x00, 0x00, 0x05, 0xDC], ecu_id="7E8")
        self.assertEqual((t_10[0]["unit"], t_10[0]["value"], t_10[0]["status"]), ("ms", 50.0, "pass"))
        t_20, _ = parse_mode06_can_payload(0x21, [0x8E, 0x20, 0x01, 0x7E, 0x01, 0x00, 0xFF, 0xFF], ecu_id="7E8")
        self.assertEqual((t_20[0]["unit"], t_20[0]["value"], t_20[0]["status"]), ("ratio", 1.492188, "pass"))
        t_24, _ = parse_mode06_can_payload(0xA2, [0x0B, 0x24, 0x00, 0x03, 0x00, 0x00, 0xFF, 0xFF], ecu_id="7E8")
        self.assertEqual((t_24[0]["unit"], t_24[0]["value"], t_24[0]["status"]), ("count", 3.0, "pass"))
        t_3a, _ = parse_mode06_can_payload(0x02, [0x85, 0x3A, 0x02, 0x95, 0x00, 0x00, 0x0D, 0xAC], ecu_id="7E8")
        self.assertEqual((t_3a[0]["unit"], t_3a[0]["value"], t_3a[0]["status"]), ("g", 0.661, "pass"))
        t_85, _ = parse_mode06_can_payload(0x01, [0x9D, 0x85, 0xFF, 0xED, 0xF6, 0x65, 0x09, 0x9B], ecu_id="7E8")
        self.assertEqual((t_85[0]["unit"], t_85[0]["value"], t_85[0]["status"]), ("count", -0.000579, "pass"))
        t_9c, _ = parse_mode06_can_payload(0x35, [0x91, 0x9C, 0x09, 0x8A, 0x05, 0x3E, 0x0D, 0x0E], ecu_id="7E8")
        self.assertEqual((t_9c[0]["unit"], t_9c[0]["value"], t_9c[0]["status"]), ("°", 24.42, "pass"))
        t_fe, _ = parse_mode06_can_payload(0x3D, [0x88, 0xFE, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00], ecu_id="7E8")
        self.assertEqual((t_fe[0]["unit"], t_fe[0]["value"], t_fe[0]["status"]), ("Pa", 0.0, "incomplete"))

    def test_mode06_mismatched_mid_reports_parse_error(self):
        # Record 1 (8 bytes after 46 01) + Record 2 with bogus OBDMID 0x99 instead of 0x01 (non-padding)
        payload = [0x01, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02] + [0x99, 0x02, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02]
        tests, errs = parse_mode06_can_payload(0x01, payload, ecu_id="7E8")
        self.assertEqual(len(tests), 1)
        self.assertEqual(len(errs), 1)
        self.assertIn("0x99", errs[0]["reason"])

    def test_mode06_legacy_non_can_alto800(self):
        # 5-byte record after 46 <TID>: CID=0x81 (max limit, cid=0x01), val=0x0100, lim=0x0200
        tests = parse_mode06_legacy_payload(0x01, [0x81, 0x01, 0x00, 0x02, 0x00], ecu_id="10")
        self.assertEqual(len(tests), 1)
        self.assertEqual(tests[0]["status"], "legacy_raw")
        self.assertIsNone(tests[0]["passed"])
        self.assertIsNone(tests[0]["unit"])
        self.assertTrue(tests[0]["is_max_limit"])
        self.assertEqual((tests[0]["raw_value"], tests[0]["raw_max"], tests[0]["raw_min"]), (256, 512, None))

    def test_mode06_ignores_0xaa_isotp_padding(self):
        # Hyundai/Kia CAN ECUs pad ISO-TP Mode 06 frames with trailing 0xAA bytes
        payload = [0x9C, 0x0A, 0x01, 0x90, 0x00, 0x0C, 0x1F, 0xF8] + [0xAA] * 5
        tests, errs = parse_mode06_can_payload(0x01, payload, ecu_id="7E8")
        self.assertEqual(len(tests), 1)
        self.assertEqual(errs, [])
        self.assertTrue(tests[0]["passed"])

    def test_sim_session_mode06_multirecord(self):
        async def run():
            s = OBD2Session()
            await s.connect(mode="sim", vehicle="i20_turbo_dct")
            m06 = await s.read_mode06()
            self.assertEqual(m06["protocol_mode"], "can")
            self.assertEqual(m06["parse_errors"], [])
            # MID 0x01 returns 3 records (2 pass, 1 incomplete) + MID 0x02 returns 1 pass
            self.assertEqual(len(m06["tests"]), 4)
            statuses = [t["status"] for t in m06["tests"]]
            self.assertEqual(statuses.count("pass"), 3)
            self.assertEqual(statuses.count("incomplete"), 1)
            await s.disconnect()

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
