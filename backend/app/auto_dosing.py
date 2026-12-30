"""Validated Auto-Dosing & Semi-Auto Recommendation Engine (Bab 8 & Bab 14 Versi 3–4).

Evaluates real-time pH & TDS against the active plant profile using safe hysteresis,
alternates Nutrisi A and Nutrisi B across mixing intervals (never mixing concentrates),
never activates pH Down when pH is already low, and enforces every Bab 8 safety interlock.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from typing import Any, Dict, Optional

from .database import Database
from .mqtt_service import MqttService
from .safety import validate_dosing_request
from .state import LiveState

logger = logging.getLogger("auto_dosing")

PH_HYSTERESIS = 0.10
TDS_HYSTERESIS_PPM = 15.0


def evaluate_dosing_recommendation(
    db: Database,
    state: LiveState,
    profile: Optional[Dict[str, Any]],
    settings: Dict[str, Any],
) -> Dict[str, Any]:
    """Determine whether a corrective dose is recommended right now and if it is safe to run."""
    base: Dict[str, Any] = {
        "needed": False,
        "action": "none",
        "pump_id": None,
        "duration_ms": 0,
        "estimated_volume_ml": 0.0,
        "reason": "Parameter air dalam batas target.",
        "can_execute": False,
        "blocked_reason": None,
    }

    if not profile:
        base["reason"] = "Belum ada tanaman aktif."
        return base

    q = state.latest_quality
    if not q:
        base["reason"] = "Menunggu data sensor."
        return base

    ph = q.get("ph")
    ph_ok = bool(q.get("ph_sensor_ok", False))
    tds1 = q.get("tds_1_ppm")
    tds2 = q.get("tds_2_ppm")
    tds1_ok = bool(q.get("tds_1_sensor_ok", False))
    tds2_ok = bool(q.get("tds_2_sensor_ok", False))

    if not (ph_ok and tds1_ok and tds2_ok) or ph is None or tds1 is None or tds2 is None:
        base["reason"] = "Menunggu pembacaan sensor pH & TDS yang valid."
        return base

    ph_val = float(ph)
    tds1_val = float(tds1)
    tds2_val = float(tds2)
    ph_min = float(profile["ph_min"])
    ph_max = float(profile["ph_max"])
    tds_min = float(profile["tds_min"])
    is_sim = state.is_simulation_active()

    pump_id: Optional[str] = None
    duration_ms = 0
    reason = ""

    # 1. Critical pH-low guard (never run pH Down; pH Up is manual)
    if ph_val < ph_min:
        return {
            **base,
            "needed": True,
            "action": "manual_ph_up",
            "reason": f"pH rendah ({ph_val:.2f} < target {ph_min:.1f}). Tambahkan pH Up secara manual.",
            "can_execute": False,
            "blocked_reason": "Pompa pH Up tidak tersedia — lakukan koreksi manual.",
        }

    # 2. pH too high -> pH Down
    if ph_val > ph_max + PH_HYSTERESIS:
        pump_id = "ph_down"
        duration_ms = int(settings.get("auto_ph_dose_ms", 1000))
        reason = f"pH tinggi ({ph_val:.2f} > target {ph_max:.1f}) — dosis pH Down terukur."

    # 3. TDS too low -> alternate Nutrisi A and Nutrisi B (never simultaneously)
    else:
        diff = abs(tds1_val - tds2_val)
        tol = float(settings.get("tds_divergence_tolerance_ppm", 80.0))
        avg_tds = (tds1_val + tds2_val) / 2.0
        if avg_tds < tds_min - TDS_HYSTERESIS_PPM:
            if diff > tol:
                return {
                    **base,
                    "needed": True,
                    "action": "none",
                    "reason": f"TDS rendah ({avg_tds:.0f} ppm), tetapi selisih TDS 1 & TDS 2 ({diff:.0f} ppm) melebihi toleransi.",
                    "can_execute": False,
                    "blocked_reason": "Periksa kalibrasi probe TDS terlebih dahulu.",
                }
            last_nut = db.get_last_nutrient_pump(is_simulation=is_sim)
            pump_id = "nutrient_b" if last_nut == "nutrient_a" else "nutrient_a"
            duration_ms = int(settings.get("auto_nutrient_dose_ms", 1500))
            label = "Nutrisi A" if pump_id == "nutrient_a" else "Nutrisi B"
            reason = f"TDS rendah ({avg_tds:.0f} ppm < target {tds_min:.0f} ppm) — tambah {label}."

    if not pump_id:
        return base

    trigger_mode = "auto" if profile.get("dosing_mode") == "auto" else "manual"
    ok, block_msg, est_vol = validate_dosing_request(
        db=db,
        state=state,
        profile=profile,
        settings=settings,
        pump_id=pump_id,
        duration_ms=duration_ms,
        trigger_mode=trigger_mode,
    )

    return {
        "needed": True,
        "action": "dose",
        "pump_id": pump_id,
        "duration_ms": duration_ms,
        "estimated_volume_ml": est_vol,
        "reason": reason,
        "can_execute": ok,
        "blocked_reason": None if ok else block_msg,
    }


class AutoDosingController:
    """Background loop that executes validated automatic dosing when mode == 'auto'."""

    def __init__(
        self,
        db: Database,
        state: LiveState,
        mqtt_svc: MqttService,
        interval_s: float = 5.0,
    ) -> None:
        self.db = db
        self.state = state
        self.mqtt = mqtt_svc
        self.interval_s = interval_s
        self._task: Optional[asyncio.Task] = None

    def start(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.create_task(self._loop())
            logger.info("AutoDosingController started (interval=%.1fs)", self.interval_s)

    def stop(self) -> None:
        if self._task and not self._task.done():
            self._task.cancel()
        self._task = None

    def run_once(self) -> Optional[Dict[str, Any]]:
        """Evaluate and execute at most one safe automatic dose if all conditions pass."""
        is_sim = self.state.is_simulation_active()
        profile = self.db.get_active_profile("tank_A", is_simulation=is_sim)
        if not profile:
            return None
        if profile.get("dosing_mode") != "auto" or not profile.get("auto_dosing_permitted"):
            return None

        settings = self.db.get_settings()
        rec = evaluate_dosing_recommendation(self.db, self.state, profile, settings)
        if rec["action"] != "dose" or not rec["can_execute"] or not rec["pump_id"]:
            return None

        pump_id = str(rec["pump_id"])
        duration_ms = int(rec["duration_ms"])
        est_vol = float(rec["estimated_volume_ml"])
        request_id = f"auto-{uuid.uuid4().hex[:8]}"
        q = self.state.latest_quality or {}

        self.db.insert_dosing_log(
            {
                "request_id": request_id,
                "pump_id": pump_id,
                "action": "dose",
                "mode": "auto",
                "duration_ms": duration_ms,
                "estimated_volume_ml": est_vol,
                "state": "requested",
                "operator": "auto_dosing",
                "reason": rec["reason"],
                "ph_before": q.get("ph"),
                "tds_1_before": q.get("tds_1_ppm"),
                "tds_2_before": q.get("tds_2_ppm"),
                "is_simulation": is_sim,
            }
        )
        self.mqtt.publish_dosing_command(
            {
                "pump_id": pump_id,
                "action": "dose",
                "duration_ms": duration_ms,
                "request_id": request_id,
                "ignore_sensors": False,
                "ignore_flow": not bool(settings["require_flow_interlock"]),
                "ignore_hourly_limit": not bool(settings["require_hourly_limit"]),
            }
        )
        logger.info(
            "Auto-dosing dispatched: pump=%s dur=%dms vol=%.2fmL req=%s (%s)",
            pump_id,
            duration_ms,
            est_vol,
            request_id,
            rec["reason"],
        )
        return {
            "request_id": request_id,
            "pump_id": pump_id,
            "duration_ms": duration_ms,
            "estimated_volume_ml": est_vol,
            "reason": rec["reason"],
        }

    async def _loop(self) -> None:
        try:
            while True:
                try:
                    self.run_once()
                except Exception as exc:
                    logger.warning("Auto-dosing cycle error: %s", exc)
                await asyncio.sleep(self.interval_s)
        except asyncio.CancelledError:
            pass
