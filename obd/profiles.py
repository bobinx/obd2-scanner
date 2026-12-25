import json
import math
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Set

_PROFILES_JSON = Path(__file__).resolve().parent.parent / "shared" / "vehicle_profiles.json"


@dataclass
class VehicleSpecs:
    cylinders: int = 4
    aspiration: str = "NA"
    injection: Optional[str] = None
    fuel: str = "petrol"
    idle_rpm_min: int = 700
    idle_rpm_max: int = 950
    idle_map_max_kpa: Optional[float] = None
    max_boost_psi: float = 0.0
    rail_idle_min_kpa: Optional[float] = None
    rail_max_kpa: Optional[float] = None
    coolant_normal_min: float = 82.0
    coolant_max: float = 105.0
    iat_warn_c: float = 70.0
    fuel_trim_warn_pct: float = 10.0
    ve: Optional[float] = None
    idle_rpm: Optional[str] = None
    coolant_normal: Optional[str] = None
    stft_warn_pct: Optional[float] = None
    ltft_warn_pct: Optional[float] = None

    def to_dict(self) -> Dict[str, Any]:
        return {k: v for k, v in asdict(self).items() if v is not None}


@dataclass
class VehicleProfile:
    id: str
    name: str
    displacement_l: float
    max_rpm: int
    redline_rpm: int
    max_speed: int
    has_turbo: bool
    specs: VehicleSpecs
    fast_keys: Set[str] = field(default_factory=set)
    preferred_keys: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "displacement_l": self.displacement_l,
            "max_rpm": self.max_rpm,
            "redline_rpm": self.redline_rpm,
            "max_speed": self.max_speed,
            "has_turbo": self.has_turbo,
            "specs": self.specs.to_dict(),
            "fast_keys": set(self.fast_keys),
            "preferred_keys": list(self.preferred_keys),
        }


def _load_vehicle_profiles() -> Dict[str, VehicleProfile]:
    raw_all = json.loads(_PROFILES_JSON.read_text(encoding="utf-8"))
    profiles: Dict[str, VehicleProfile] = {}
    for vid, entry in raw_all.items():
        raw_specs = entry.get("specs") or {}
        specs = VehicleSpecs(**{k: v for k, v in raw_specs.items() if hasattr(VehicleSpecs, k)})
        profiles[vid] = VehicleProfile(
            id=entry["id"],
            name=entry["name"],
            displacement_l=float(entry["displacement_l"]),
            max_rpm=int(entry["max_rpm"]),
            redline_rpm=int(entry["redline_rpm"]),
            max_speed=int(entry["max_speed"]),
            has_turbo=bool(entry["has_turbo"]),
            specs=specs,
            fast_keys=set(entry.get("fast_keys", [])),
            preferred_keys=list(entry.get("preferred_keys", [])),
        )
    return profiles


VEHICLE_PROFILE_OBJECTS: Dict[str, VehicleProfile] = _load_vehicle_profiles()
VEHICLE_PROFILES: Dict[str, Dict[str, Any]] = {
    vid: prof.to_dict() for vid, prof in VEHICLE_PROFILE_OBJECTS.items()
}


def _clamp_float(val: Any, lo: float, hi: float, default: float) -> float:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return max(lo, min(hi, num))


def _clamp_int(val: Any, lo: int, hi: int, default: int) -> int:
    try:
        num = float(val)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(num):
        return default
    return max(lo, min(hi, int(round(num))))


def normalize_custom_profile(vehicle_id: str, raw: Dict[str, Any]) -> Dict[str, Any]:
    """Build a validated vehicle profile dict from user-supplied custom profile data."""
    base = VEHICLE_PROFILE_OBJECTS["generic"]
    raw_dict = raw if isinstance(raw, dict) else {}
    raw_specs = raw_dict.get("specs") if isinstance(raw_dict.get("specs"), dict) else {}

    def _pick(key: str, default: Any = None) -> Any:
        if key in raw_specs and raw_specs[key] is not None:
            return raw_specs[key]
        if key in raw_dict and raw_dict[key] is not None:
            return raw_dict[key]
        return default

    vid = str(vehicle_id or "").strip() or "custom"
    name = str(raw_dict.get("name") or "").strip() or "Custom Vehicle"
    displacement_l = round(_clamp_float(raw_dict.get("displacement_l"), 0.2, 8.0, 1.2), 3)

    raw_turbo = raw_dict.get("has_turbo", False)
    if isinstance(raw_turbo, str):
        has_turbo = raw_turbo.strip().lower() in ("1", "true", "yes", "on")
    else:
        has_turbo = bool(raw_turbo)

    redline_rpm = _clamp_int(raw_dict.get("redline_rpm"), 3000, 10000, 6200)
    max_rpm = redline_rpm + 800
    cylinders = _clamp_int(_pick("cylinders"), 1, 12, 4)

    fuel_raw = str(_pick("fuel", "petrol")).strip().lower()
    fuel = fuel_raw if fuel_raw in ("petrol", "e20", "diesel") else "petrol"

    max_boost_psi = (
        round(_clamp_float(_pick("max_boost_psi"), 0.0, 45.0, 18.0), 1)
        if has_turbo
        else 0.0
    )

    specs = VehicleSpecs(
        cylinders=cylinders,
        aspiration="Turbo" if has_turbo else "NA",
        fuel=fuel,
        max_boost_psi=max_boost_psi,
        ve=0.85,
        idle_rpm="700–950 rpm",
        idle_rpm_min=700,
        idle_rpm_max=950,
        coolant_normal="85–105 °C",
        coolant_normal_min=85,
        coolant_max=105,
        iat_warn_c=72 if has_turbo else 58,
        stft_warn_pct=10,
        ltft_warn_pct=10,
        fuel_trim_warn_pct=10,
    )

    return VehicleProfile(
        id=vid,
        name=name,
        displacement_l=displacement_l,
        max_rpm=max_rpm,
        redline_rpm=redline_rpm,
        max_speed=220,
        has_turbo=has_turbo,
        specs=specs,
        fast_keys=set(base.fast_keys),
        preferred_keys=list(base.preferred_keys),
    ).to_dict()


_normalize_custom_profile = normalize_custom_profile
