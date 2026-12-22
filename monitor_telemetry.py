import asyncio
import csv
import datetime
import statistics
import time
from pathlib import Path
from typing import Any, Dict, List

from obd_elm327 import OBD2Session, OBD_PIDS, VEHICLE_PROFILES

BLE_ADDR = "CAEA8E71-30EC-77AD-FA8E-FEBD07AFF17D"
DURATION_SEC = 35.0
LOGS_DIR = Path(__file__).resolve().parent / "logs"
LOGS_DIR.mkdir(exist_ok=True)


async def main() -> None:
    session = OBD2Session()
    print(f"Connecting to MODAXE OBDII ({BLE_ADDR})...")
    st = await session.connect("ble", BLE_ADDR, vehicle="alto800")
    print("Connected:", st)

    # Check DTCs (stored & pending) and MIL
    dtc_info = await session.read_dtcs()
    print("Stored DTCs / MIL:", dtc_info)
    pending_raw = await session.send_raw("07")
    print("Pending DTCs raw (07):", pending_raw)

    # Check PID 0120 support too
    p0120 = await session.send_raw("0120")
    print("PID 0120 raw:", p0120)

    stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    csv_path = LOGS_DIR / f"monitor_{stamp}.csv"
    alto_keys = set(VEHICLE_PROFILES["alto800"]["preferred_keys"])
    active_pids = [p for p in OBD_PIDS if p.key in alto_keys]
    fieldnames = ["elapsed_s", "poll_ms"] + [p.key for p in active_pids] + ["battery_v"]

    samples: List[Dict[str, Any]] = []
    errors: List[str] = []
    t0 = time.monotonic()

    print(f"\nPolling live telemetry for {DURATION_SEC:.0f}s -> {csv_path.name}")
    with csv_path.open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()

        while (time.monotonic() - t0) < DURATION_SEC:
            cycle_start = time.monotonic()
            try:
                m = await session.poll_live(fast_only=False)
                poll_ms = round((time.monotonic() - cycle_start) * 1000.0, 1)
                row = {"elapsed_s": round(time.monotonic() - t0, 2), "poll_ms": poll_ms}
                for k in fieldnames[2:]:
                    row[k] = m.get(k)
                samples.append(row)
                writer.writerow(row)
                f.flush()
                print(
                    f"[{row['elapsed_s']:5.1f}s | {poll_ms:5.0f}ms] "
                    f"RPM={row.get('rpm')} SPD={row.get('speed')} "
                    f"ECT={row.get('coolant_temp')}°C IAT={row.get('intake_temp')}°C "
                    f"TPS={row.get('throttle')}% LOAD={row.get('engine_load')}% "
                    f"MAP={row.get('map_kpa')}kPa IGN={row.get('timing_adv')}° "
                    f"STFT={row.get('stft')}% LTFT={row.get('ltft')}% "
                    f"O2={row.get('o2_b1s1')}V BAT={row.get('battery_v')}V"
                )
            except Exception as exc:
                msg = f"t={time.monotonic()-t0:.1f}s poll error: {exc}"
                errors.append(msg)
                print("ERROR:", msg)
            await asyncio.sleep(0.1)

    await session.disconnect()
    print(f"\nDone. Collected {len(samples)} samples, {len(errors)} poll errors.")

    if not samples:
        print("No samples collected.")
        return

    print("\n=== SUMMARY STATS ===")
    for k in fieldnames[1:]:
        vals = [s[k] for s in samples if s.get(k) is not None]
        if not vals:
            print(f"  {k:14s}: NO DATA")
            continue
        mn, mx, avg = min(vals), max(vals), statistics.mean(vals)
        sd = statistics.stdev(vals) if len(vals) > 1 else 0.0
        print(f"  {k:14s}: min={mn:7.2f}  max={mx:7.2f}  mean={avg:7.2f}  std={sd:6.2f}  (n={len(vals)})")

    print("\n=== INCONSISTENCY & ANOMALY FLAGS ===")
    flags: List[str] = []

    if errors:
        flags.append(f"Poll errors occurred ({len(errors)}): {errors[:3]}")

    # Missing keys
    for k in fieldnames[2:]:
        present = sum(1 for s in samples if s.get(k) is not None)
        if 0 < present < len(samples):
            flags.append(f"Intermittent dropouts on '{k}': {present}/{len(samples)} samples")

    # Latency spikes
    latencies = [s["poll_ms"] for s in samples if s.get("poll_ms") is not None]
    slow = [x for x in latencies if x > 1500]
    if slow:
        flags.append(f"High poll latency spikes (>1500ms): {len(slow)} cycles, max={max(slow):.0f}ms")

    # Coolant temp
    ect = [s["coolant_temp"] for s in samples if s.get("coolant_temp") is not None]
    if ect:
        if max(ect) > 102:
            flags.append(f"High coolant temperature: max {max(ect)}°C (>102°C)")
        for i in range(1, len(ect)):
            if abs(ect[i] - ect[i - 1]) > 5:
                flags.append(f"Sudden coolant temp jump: {ect[i-1]}°C -> {ect[i]}°C")
                break

    # Intake air temp
    iat = [s["intake_temp"] for s in samples if s.get("intake_temp") is not None]
    if iat and max(iat) > 60:
        flags.append(f"Elevated Intake Air Temp (heat soak): {min(iat)}–{max(iat)}°C (>60°C)")

    # Battery voltage
    bat = [s["battery_v"] for s in samples if s.get("battery_v") is not None]
    if bat:
        if min(bat) < 12.2:
            flags.append(f"Low battery/charging voltage: min {min(bat)}V (<12.2V)")
        if max(bat) > 14.8:
            flags.append(f"High charging voltage: max {max(bat)}V (>14.8V)")

    # Idle RPM stability (when speed == 0)
    idle_rpms = [s["rpm"] for s in samples if s.get("rpm") is not None and s.get("speed") == 0]
    if len(idle_rpms) >= 5:
        rpm_span = max(idle_rpms) - min(idle_rpms)
        if rpm_span > 250:
            flags.append(f"Unstable idle RPM at 0 km/h: {min(idle_rpms)}–{max(idle_rpms)} rpm (span {rpm_span:.0f})")

    # Fuel trims
    stft = [s["stft"] for s in samples if s.get("stft") is not None]
    ltft = [s["ltft"] for s in samples if s.get("ltft") is not None]
    if stft and max(abs(x) for x in stft) > 10:
        flags.append(f"STFT out of ±10% range: min={min(stft)}%, max={max(stft)}%")
    if ltft and max(abs(x) for x in ltft) > 10:
        flags.append(f"LTFT out of ±10% range: min={min(ltft)}%, max={max(ltft)}%")

    # O2 sensor oscillation
    o2 = [s["o2_b1s1"] for s in samples if s.get("o2_b1s1") is not None]
    if len(o2) >= 5:
        if max(o2) - min(o2) < 0.15:
            flags.append(f"O2 B1S1 not oscillating (stuck/open-loop?): {min(o2)}V–{max(o2)}V")

    # Cross-sensor checks
    for s in samples:
        if (s.get("speed") or 0) > 5 and (s.get("rpm") or 0) == 0:
            flags.append(f"Inconsistent: speed={s['speed']} km/h while rpm=0 at t={s['elapsed_s']}s")
            break

    if not flags:
        print("  No inconsistencies detected.")
    else:
        for fl in flags:
            print("  [FLAG]", fl)


if __name__ == "__main__":
    asyncio.run(main())
