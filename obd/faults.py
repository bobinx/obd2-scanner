import asyncio
import json
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

from obd.profiles import VehicleProfile


class FaultEvaluator:
    """Evaluates live telemetry against vehicle specs with context gating and 3-sample debounce."""

    DEBOUNCE_SAMPLES = 3

    def __init__(self, history_path: Optional[Path] = None) -> None:
        self.history_path = history_path or (
            Path(__file__).resolve().parent.parent / "logs" / "fault_history.jsonl"
        )
        self._bad_counts: Dict[str, int] = {}
        self._ok_counts: Dict[str, int] = {}
        self._active: Dict[str, Dict[str, Any]] = {}
        self.timeline: List[Dict[str, Any]] = []
        self._write_lock = threading.Lock()

    def reset(self) -> None:
        self._bad_counts.clear()
        self._ok_counts.clear()
        self._active.clear()
        self.timeline.clear()

    def _append_history_line(self, line: str) -> None:
        with self._write_lock:
            try:
                self.history_path.parent.mkdir(parents=True, exist_ok=True)
                with self.history_path.open("a", encoding="utf-8") as f:
                    f.write(line)
            except Exception:
                pass

    def _record_event(self, event: Dict[str, Any]) -> None:
        self.timeline.append(event)
        if len(self.timeline) > 50:
            self.timeline = self.timeline[-50:]
        line = json.dumps(event) + "\n"
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            loop = None
        if loop is not None:
            loop.run_in_executor(None, self._append_history_line, line)
        else:
            self._append_history_line(line)

    def _check(
        self,
        rule_id: str,
        condition_bad: bool,
        severity: str,
        title: str,
        detail: str,
        pid: str,
        value: Any,
        now: float,
    ) -> None:
        if condition_bad:
            self._ok_counts[rule_id] = 0
            cnt = self._bad_counts.get(rule_id, 0) + 1
            self._bad_counts[rule_id] = cnt
            if cnt >= self.DEBOUNCE_SAMPLES:
                if rule_id not in self._active:
                    alert = {
                        "id": rule_id,
                        "severity": severity,
                        "title": title,
                        "detail": detail,
                        "pid": pid,
                        "value": value,
                        "started_at": now,
                        "count": cnt,
                    }
                    self._active[rule_id] = alert
                    self._record_event({**alert, "event": "activated", "timestamp": now})
                else:
                    self._active[rule_id]["count"] = cnt
                    self._active[rule_id]["value"] = value
                    self._active[rule_id]["detail"] = detail
        else:
            self._bad_counts[rule_id] = 0
            if rule_id in self._active:
                ok_cnt = self._ok_counts.get(rule_id, 0) + 1
                self._ok_counts[rule_id] = ok_cnt
                if ok_cnt >= self.DEBOUNCE_SAMPLES:
                    resolved = self._active.pop(rule_id)
                    self._ok_counts[rule_id] = 0
                    self._record_event(
                        {**resolved, "event": "resolved", "timestamp": now, "resolved_at": now}
                    )

    def evaluate(
        self, metrics: Dict[str, Any], profile: Union[VehicleProfile, Dict[str, Any]]
    ) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
        prof_dict = profile.to_dict() if isinstance(profile, VehicleProfile) else profile
        specs = prof_dict.get("specs", {})
        now = time.time()
        coolant = metrics.get("coolant_temp")
        throttle = metrics.get("throttle")
        rpm = metrics.get("rpm")

        # Fuel trims: gate on closed-loop operation (or warm, non-WOT if 0103 unavailable)
        fuel_status = metrics.get("fuel_status")
        cl_ok = (fuel_status in ("CL", "CL-Fault")) or (
            fuel_status is None
            and coolant is not None
            and float(coolant) >= 60.0
            and (throttle is None or float(throttle) < 75.0)
        )
        if cl_ok:
            trim_warn = float(specs.get("fuel_trim_warn_pct", 10.0))
            if "stft" in metrics:
                stft = float(metrics["stft"])
                self._check(
                    "stft_high",
                    abs(stft) > trim_warn,
                    "warn",
                    "Short Fuel Trim Out of Range",
                    f"STFT {stft:+.1f}% exceeds ±{trim_warn:.0f}%",
                    "stft",
                    stft,
                    now,
                )
            if "ltft" in metrics:
                ltft = float(metrics["ltft"])
                self._check(
                    "ltft_high",
                    abs(ltft) > trim_warn,
                    "warn",
                    "Long Fuel Trim Out of Range",
                    f"LTFT {ltft:+.1f}% exceeds ±{trim_warn:.0f}%",
                    "ltft",
                    ltft,
                    now,
                )
            if "stft" in metrics and "ltft" in metrics:
                comb = float(metrics["stft"]) + float(metrics["ltft"])
                self._check(
                    "fuel_trim_combined",
                    abs(comb) > trim_warn * 1.5,
                    "critical",
                    "Combined Fuel Trim Excessive",
                    f"STFT+LTFT {comb:+.1f}% exceeds ±{trim_warn * 1.5:.0f}%",
                    "stft",
                    round(comb, 1),
                    now,
                )

        # Battery / Control Module Voltage
        v = metrics.get("ctrl_mod_v", metrics.get("battery_v"))
        if v is not None and rpm is not None:
            v_pid = "ctrl_mod_v" if "ctrl_mod_v" in metrics else "battery_v"
            vf = float(v)
            rpmf = float(rpm)
            if rpmf > 0:
                self._check(
                    "voltage_range",
                    vf < 13.0 or vf > 14.9,
                    "warn",
                    "Charging Voltage Out of Range",
                    f"{vf:.2f} V at {rpmf:.0f} rpm (expected 13.0–14.9 V)",
                    v_pid,
                    vf,
                    now,
                )
            else:
                self._check(
                    "voltage_range",
                    vf < 11.8,
                    "warn",
                    "Low Battery Voltage",
                    f"{vf:.2f} V with engine off (< 11.8 V)",
                    v_pid,
                    vf,
                    now,
                )

        # Coolant overheat, thermostat stuck-open, startup thermal plausibility
        run_time = metrics.get("run_time_s")
        ambient = metrics.get("ambient_temp")
        if coolant is not None:
            cf = float(coolant)
            c_max = float(specs.get("coolant_max", 105.0))
            c_min = float(specs.get("coolant_normal_min", 82.0))
            self._check(
                "coolant_overheat",
                cf >= c_max,
                "critical",
                "Coolant Overheat",
                f"Coolant {cf:.0f}°C >= {c_max:.0f}°C",
                "coolant_temp",
                cf,
                now,
            )
            if run_time is not None:
                rt = float(run_time)
                self._check(
                    "thermostat_stuck_open",
                    rt > 420.0 and cf < (c_min - 10.0),
                    "warn",
                    "Thermostat Stuck Open",
                    f"Coolant {cf:.0f}°C < {c_min - 10.0:.0f}°C after {rt:.0f}s",
                    "coolant_temp",
                    cf,
                    now,
                )
                if ambient is not None and rt < 30.0:
                    af = float(ambient)
                    implausible = cf < (af - 25.0)
                    self._check(
                        "thermal_plausibility",
                        implausible,
                        "warn",
                        "Startup Thermal Plausibility",
                        f"Coolant {cf:.0f}°C vs Ambient {af:.0f}°C at startup",
                        "coolant_temp",
                        cf,
                        now,
                    )

        # Intake Air Temp
        if "intake_temp" in metrics:
            iat = float(metrics["intake_temp"])
            iat_warn = float(specs.get("iat_warn_c", 70.0))
            self._check(
                "iat_high",
                iat >= iat_warn,
                "warn",
                "High Intake Air Temp",
                f"IAT {iat:.0f}°C >= {iat_warn:.0f}°C",
                "intake_temp",
                iat,
                now,
            )

        # Turbo Overboost / Underboost
        if prof_dict.get("has_turbo") and float(specs.get("max_boost_psi", 0)) > 0 and "boost_psi" in metrics:
            boost = float(metrics["boost_psi"])
            max_boost = float(specs["max_boost_psi"])
            self._check(
                "turbo_overboost",
                boost > max_boost,
                "critical",
                "Turbo Overboost",
                f"Boost {boost:.1f} psi > {max_boost:.1f} psi",
                "boost_psi",
                boost,
                now,
            )
            if throttle is not None and rpm is not None:
                thr = float(throttle)
                rpmf = float(rpm)
                self._check(
                    "turbo_underboost",
                    thr > 70.0 and rpmf > 2500.0 and boost < 2.0,
                    "warn",
                    "Turbo Underboost",
                    f"Boost {boost:.1f} psi at {thr:.0f}% throttle / {rpmf:.0f} rpm",
                    "boost_psi",
                    boost,
                    now,
                )

        # Post-cat O2 sensor stuck high/low (ignore 0xFF unsupported >= 1.27 V, skip during DFCO)
        if "o2_b1s2" in metrics and not metrics.get("dfco"):
            o2_2 = float(metrics["o2_b1s2"])
            if o2_2 < 1.27 and rpm is not None and float(rpm) > 0:
                if coolant is None or float(coolant) >= 60.0:
                    self._check(
                        "o2_b1s2_stuck",
                        o2_2 < 0.15 or o2_2 > 0.85,
                        "warn",
                        "Post-Cat O2 Sensor Stuck",
                        f"O2 B1S2 at {o2_2:.3f} V",
                        "o2_b1s2",
                        o2_2,
                        now,
                    )

        return list(self._active.values()), list(self.timeline)
