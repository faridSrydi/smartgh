"""Safety interlock engine & alarm evaluator (Bab 7.6 & Bab 8)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

from .config import (
    ALLOWED_PUMPS,
    MIN_RELAY_DURATION_MS,
    SENSOR_STALE_TIMEOUT_S,
)
from .database import Database
from .state import LiveState


def _seconds_since_iso(iso_ts: Optional[str]) -> Optional[float]:
    if not iso_ts:
        return None
    try:
        dt = datetime.strptime(iso_ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
        return (datetime.now(timezone.utc) - dt).total_seconds()
    except Exception:
        return None


def get_interlock_summary(
    db: Database,
    state: LiveState,
    profile: Optional[Dict[str, Any]],
    settings: Dict[str, Any],
) -> Dict[str, Any]:
    """Compute real-time safety interlock checks for dosing UI and validation."""
    is_sim = state.is_simulation_active()
    usage = db.get_dosing_usage_stats(is_simulation=is_sim)
    devices = {d["node_id"]: d for d in db.get_devices(is_simulation=is_sim)}
    esp1 = devices.get("esp32_1")
    esp1_online = bool(esp1 and esp1.get("online"))

    bypass = bool(settings.get("bypass_all_interlocks", False))

    q = state.latest_quality
    f = state.latest_flow
    q_age = state.quality_age_s()
    sensor_fresh = bypass or (q is not None and q_age is not None and q_age <= SENSOR_STALE_TIMEOUT_S)
    sensors_valid = bypass or bool(
        q
        and q.get("ph_sensor_ok", False)
        and q.get("tds_1_sensor_ok", False)
        and q.get("tds_2_sensor_ok", False)
    )

    flow_val = float(f["flow_l_min"]) if f and f.get("flow_l_min") is not None else 0.0
    flow_ok = bypass or (not settings["require_flow_interlock"]) or (
        f is not None
        and bool(f.get("flow_sensor_ok", False))
        and flow_val >= settings["min_flow_l_min"]
    )

    running_pump = state.any_pump_running()
    no_pump_running = running_pump is None

    elapsed_cooldown = _seconds_since_iso(usage["last_dose_timestamp"])
    profile_mix_s = int(profile["mixing_wait_s"]) if profile and profile.get("mixing_wait_s") else 0
    cooldown_s = max(int(settings["cooldown_s"]), profile_mix_s) if (profile and profile.get("dosing_mode") == "auto") else int(settings["cooldown_s"])
    require_cooldown = bool(settings.get("require_cooldown", True))
    cooldown_ok = bypass or (not require_cooldown) or elapsed_cooldown is None or elapsed_cooldown >= cooldown_s
    cooldown_remaining_s = (
        0 if cooldown_ok else max(0, int(cooldown_s - (elapsed_cooldown or 0)))
    )

    require_hourly = bool(settings.get("require_hourly_limit", True))
    hourly_ok = bypass or (not require_hourly) or (usage["activations_last_hour"] < int(settings["max_relay_per_hour"]))
    daily_vol_ok = bypass or (usage["daily_volume_ml"] < float(settings["max_daily_volume_ml"]))

    mode = profile["dosing_mode"] if profile else "monitoring_only"
    mode_allows_manual = mode in ("manual", "semi_auto", "auto")
    auto_permitted = bool(profile and profile.get("auto_dosing_permitted"))

    checks = [
        {"key": "esp32_1_online", "label": "ESP32 #1 Online", "ok": esp1_online},
        {"key": "sensor_fresh", "label": "Data Sensor Segar (<= 30 dtk)", "ok": sensor_fresh},
        {"key": "sensors_valid", "label": "Sensor pH & TDS Valid", "ok": sensors_valid},
        {"key": "flow_interlock", "label": "Aliran Sirkulasi Memadai", "ok": flow_ok},
        {"key": "no_pump_running", "label": "Tidak Ada Pompa Aktif", "ok": no_pump_running},
        {"key": "cooldown", "label": f"Jeda Pencampuran ({cooldown_s} dtk)", "ok": cooldown_ok},
        {
            "key": "hourly_relay",
            "label": f"Batas Relay/Jam ({usage['activations_last_hour']}/{settings['max_relay_per_hour']})",
            "ok": hourly_ok,
        },
        {
            "key": "daily_volume",
            "label": f"Batas Volume Harian ({usage['daily_volume_ml']:.1f}/{settings['max_daily_volume_ml']:.0f} mL)",
            "ok": daily_vol_ok,
        },
    ]

    all_hw_interlocks_ok = all(c["ok"] for c in checks)
    return {
        "mode": mode,
        "mode_allows_manual": mode_allows_manual,
        "auto_dosing_permitted": auto_permitted,
        "all_interlocks_ok": all_hw_interlocks_ok,
        "running_pump": running_pump,
        "cooldown_remaining_s": cooldown_remaining_s,
        "usage": usage,
        "checks": checks,
    }


def validate_dosing_request(
    db: Database,
    state: LiveState,
    profile: Optional[Dict[str, Any]],
    settings: Dict[str, Any],
    pump_id: str,
    duration_ms: int,
    trigger_mode: str = "manual",
) -> Tuple[bool, str, float]:
    """Validate dosing request against every Bab 8 safety rule."""
    if pump_id not in ALLOWED_PUMPS:
        return False, f"ID pompa tidak dikenal: {pump_id}", 0.0

    bypass = bool(settings.get("bypass_all_interlocks", False))

    if trigger_mode == "auto":
        if bypass:
            return False, "Dosing otomatis tidak diizinkan saat Mode Uji Motor aktif. Aktifkan keamanan terlebih dahulu.", 0.0
        if not profile or profile["dosing_mode"] != "auto" or not profile.get("auto_dosing_permitted"):
            return False, "Dosing otomatis belum diizinkan pada profil aktif.", 0.0

    if not profile and not bypass:
        return False, "Belum ada profil tanaman aktif — tambahkan dan pilih tanaman di menu Tanaman terlebih dahulu.", 0.0

    mode = profile["dosing_mode"] if profile else "manual"
    if not bypass and mode == "monitoring_only":
        return False, "Sistem dalam mode Monitoring Only. Ubah ke Manual terlebih dahulu untuk dosing.", 0.0

    if duration_ms < MIN_RELAY_DURATION_MS:
        return False, f"Durasi terlalu pendek (< {MIN_RELAY_DURATION_MS} ms tidak akurat untuk modul relay).", 0.0

    if duration_ms > int(settings["max_duration_ms"]):
        return False, f"Durasi melebihi batas maksimum per aktivasi ({settings['max_duration_ms']} ms).", 0.0

    summary = get_interlock_summary(db, state, profile, settings)
    check_map = {c["key"]: c["ok"] for c in summary["checks"]}

    if not bypass and not check_map["esp32_1_online"]:
        return False, "ESP32 #1 offline — perintah dosing ditolak.", 0.0
    if not bypass and (not check_map["sensor_fresh"] or not check_map["sensors_valid"]):
        return False, "Data sensor kualitas air kedaluwarsa atau sensor error — dosing diblokir.", 0.0
    if not bypass and not check_map["flow_interlock"]:
        return False, "Interlock aliran gagal: tidak ada sirkulasi air yang memadai.", 0.0
    if not check_map["no_pump_running"]:
        return False, f"Pompa {summary['running_pump']} sedang berjalan. Tunggu hingga selesai.", 0.0
    if not bypass and not check_map["cooldown"]:
        return (
            False,
            f"Masih dalam masa jeda pencampuran ({summary['cooldown_remaining_s']} detik tersisa).",
            0.0,
        )
    if not bypass and not check_map["hourly_relay"]:
        return False, "Batas maksimum aktivasi relay per jam sudah tercapai.", 0.0

    # Bab 8 critical safety guard: never run pH Down if pH is already below target min
    if not bypass and pump_id == "ph_down" and state.latest_quality and state.latest_quality.get("ph") is not None:
        current_ph = float(state.latest_quality["ph"])
        if current_ph <= float(profile["ph_min"]):
            return (
                False,
                f"DITOLAK: pH saat ini ({current_ph:.2f}) sudah di bawah/sama dengan batas bawah ({profile['ph_min']:.2f}). Jangan jalankan pH Down (pompa pH Up belum tersedia).",
                0.0,
            )

    cal = db.get_calibration(f"pump_{pump_id}")
    ml_per_s = float(cal["factor"]) if cal else 0.65
    est_volume_ml = round((duration_ms / 1000.0) * ml_per_s, 2)

    if not bypass and summary["usage"]["daily_volume_ml"] + est_volume_ml > float(settings["max_daily_volume_ml"]):
        return (
            False,
            f"Estimasi dosis ({est_volume_ml} mL) akan melampaui batas harian ({settings['max_daily_volume_ml']} mL).",
            est_volume_ml,
        )

    return True, "OK", est_volume_ml


def evaluate_telemetry_alarms(
    db: Database,
    state: LiveState,
    profile: Optional[Dict[str, Any]],
    settings: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Evaluate incoming sensor/flow/pzem readings and create deduplicated alarms."""
    created: List[Dict[str, Any]] = []
    is_sim = state.is_simulation_active()

    def _emit(code: str, severity: str, message: str, source: str) -> None:
        alarm = db.insert_alarm(
            code=code,
            severity=severity,
            message=message,
            source=source,
            is_simulation=is_sim,
            dedupe_window_s=60,
        )
        if alarm:
            created.append(alarm)

    q = state.latest_quality
    if q:
        if not q.get("ph_sensor_ok", True):
            _emit("PH_SENSOR_ERROR", "critical", "Sensor pH gagal dibaca atau tidak valid.", "esp32_1")
        if not q.get("tds_1_sensor_ok", True):
            _emit("TDS1_SENSOR_ERROR", "critical", "Sensor TDS 1 gagal dibaca.", "esp32_1")
        if not q.get("tds_2_sensor_ok", True):
            _emit("TDS2_SENSOR_ERROR", "critical", "Sensor TDS 2 gagal dibaca.", "esp32_1")
        if not q.get("am2301_sensor_ok", True):
            _emit("AM2301_SENSOR_ERROR", "warning", "Sensor suhu/kelembapan udara AM2301 gagal dibaca.", "esp32_1")

        if profile:
            ph = q.get("ph")
            if ph is not None and q.get("ph_sensor_ok", True):
                if float(ph) < float(profile["ph_min"]):
                    _emit(
                        "PH_LOW",
                        "warning",
                        f"pH rendah ({float(ph):.2f} < target {profile['ph_min']:.1f}). Pompa pH Up belum tersedia — lakukan koreksi manual.",
                        "esp32_1",
                    )
                elif float(ph) > float(profile["ph_max"]):
                    _emit(
                        "PH_HIGH",
                        "warning",
                        f"pH tinggi ({float(ph):.2f} > target {profile['ph_max']:.1f}). Pertimbangkan koreksi pH Down terukur.",
                        "esp32_1",
                    )

            tds1 = q.get("tds_1_ppm")
            tds2 = q.get("tds_2_ppm")
            if tds1 is not None and q.get("tds_1_sensor_ok", True):
                if float(tds1) < float(profile["tds_min"]):
                    _emit(
                        "TDS1_LOW",
                        "warning",
                        f"TDS 1 rendah ({float(tds1):.0f} ppm < target {profile['tds_min']:.0f} ppm).",
                        "esp32_1",
                    )
                elif float(tds1) > float(profile["tds_max"]):
                    _emit(
                        "TDS1_HIGH",
                        "warning",
                        f"TDS 1 tinggi ({float(tds1):.0f} ppm > target {profile['tds_max']:.0f} ppm).",
                        "esp32_1",
                    )

            if tds2 is not None and q.get("tds_2_sensor_ok", True):
                if float(tds2) < float(profile["tds_min"]):
                    _emit(
                        "TDS2_LOW",
                        "warning",
                        f"TDS 2 rendah ({float(tds2):.0f} ppm < target {profile['tds_min']:.0f} ppm).",
                        "esp32_1",
                    )
                elif float(tds2) > float(profile["tds_max"]):
                    _emit(
                        "TDS2_HIGH",
                        "warning",
                        f"TDS 2 tinggi ({float(tds2):.0f} ppm > target {profile['tds_max']:.0f} ppm).",
                        "esp32_1",
                    )

            if (
                tds1 is not None
                and tds2 is not None
                and q.get("tds_1_sensor_ok", True)
                and q.get("tds_2_sensor_ok", True)
            ):
                diff = abs(float(tds1) - float(tds2))
                tol = float(settings["tds_divergence_tolerance_ppm"])
                if diff > tol:
                    _emit(
                        "TDS_DIVERGENCE",
                        "warning",
                        f"Selisih TDS 1 ({float(tds1):.0f} ppm) & TDS 2 ({float(tds2):.0f} ppm) sebesar {diff:.0f} ppm melewati toleransi ({tol:.0f} ppm). Cek kalibrasi probe.",
                        "esp32_1",
                    )

    f = state.latest_flow
    if f:
        if not f.get("flow_sensor_ok", True):
            _emit("FLOW_SENSOR_ERROR", "critical", "Flow sensor YF-S201 error.", "esp32_1")
        elif float(f.get("flow_l_min") or 0.0) < float(settings["min_flow_l_min"]):
            _emit(
                "NO_FLOW",
                "critical",
                "Tidak ada aliran sirkulasi air terdeteksi (YF-S201). Dosing otomatis dinonaktifkan; periksa pompa sirkulasi & pipa.",
                "esp32_1",
            )

    p = state.latest_pzem
    if p and not p.get("pzem_ok", True):
        _emit("PZEM_DISCONNECTED", "warning", "Komunikasi PZEM-004T pada ESP32 #2 terputus.", "esp32_2")
    elif p and p.get("pzem_ok", True) and float(p.get("power_w") or 0.0) >= 250.0:
        _emit(
            "HIGH_POWER_LOAD",
            "warning",
            f"Beban listrik tinggi ({float(p['power_w']):.0f} W) — berisiko menaikkan emisi GWP & biaya energi LCA.",
            "esp32_2",
        )

    return created
