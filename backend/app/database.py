"""SQLite (WAL mode) persistence layer for sensor data, dosing logs, alarms, profiles, and calibrations."""

from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from .config import DB_PATH

STAGE_ORDER = ("semai", "adaptasi", "vegetatif", "pembesaran")

DEFAULT_PAKCOY_SCHEDULE: List[Dict[str, Any]] = [
    {"stage": "semai", "days": 7, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 300.0, "tds_max": 450.0},
    {"stage": "adaptasi", "days": 7, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 500.0, "tds_max": 650.0},
    {"stage": "vegetatif", "days": 10, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 700.0, "tds_max": 900.0},
    {"stage": "pembesaran", "days": 6, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 900.0, "tds_max": 1100.0},
]


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def local_today_date() -> date:
    return datetime.now().date()


def normalize_stage_schedule(raw: Any) -> List[Dict[str, Any]]:
    """Normalize & order stage schedule entries into clean dicts."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except Exception:
            raw = []
    if not isinstance(raw, list):
        return []
    by_stage: Dict[str, Dict[str, Any]] = {}
    for item in raw:
        if not isinstance(item, dict):
            continue
        st = str(item.get("stage") or "").strip().lower()
        if st not in STAGE_ORDER:
            continue
        try:
            days = max(0, min(180, int(item.get("days", 0))))
            ph_min = float(item.get("ph_min", 5.5))
            ph_max = float(item.get("ph_max", 6.5))
            tds_min = float(item.get("tds_min", 500.0))
            tds_max = float(item.get("tds_max", 800.0))
        except (TypeError, ValueError):
            continue
        if ph_min >= ph_max or tds_min >= tds_max:
            continue
        by_stage[st] = {
            "stage": st,
            "days": days,
            "ph_min": round(ph_min, 2),
            "ph_max": round(ph_max, 2),
            "tds_min": round(tds_min, 1),
            "tds_max": round(tds_max, 1),
        }
    return [by_stage[s] for s in STAGE_ORDER if s in by_stage]


def compute_growth_cycle(
    auto_cycle_enabled: bool,
    planted_at: Optional[str],
    stage_schedule: List[Dict[str, Any]],
    today: Optional[date] = None,
) -> Optional[Dict[str, Any]]:
    """Compute HST (Hari Setelah Tanam), progress %, harvest date, and expected stage."""
    active_items = [s for s in stage_schedule if int(s.get("days", 0)) > 0]
    if not active_items:
        return None

    ref_today = today or local_today_date()
    try:
        planted_date = date.fromisoformat(planted_at) if planted_at else ref_today
    except ValueError:
        planted_date = ref_today

    timeline: List[Dict[str, Any]] = []
    cursor = 1
    for item in active_items:
        d = int(item["days"])
        start_day = cursor
        end_day = cursor + d - 1
        timeline.append(
            {
                **item,
                "start_day": start_day,
                "end_day": end_day,
            }
        )
        cursor = end_day + 1

    total_days = cursor - 1
    days_elapsed = max(0, (ref_today - planted_date).days)
    current_day = days_elapsed + 1  # HST 1 on planting day
    progress_pct = min(100.0, round((current_day / max(total_days, 1)) * 100.0, 1))
    days_remaining = max(0, total_days - current_day)
    harvest_date = (planted_date + timedelta(days=max(total_days - 1, 0))).isoformat()
    ready_to_harvest = current_day >= total_days

    expected = timeline[-1]
    for st in timeline:
        if st["start_day"] <= current_day <= st["end_day"]:
            expected = st
            break

    return {
        "enabled": bool(auto_cycle_enabled),
        "planted_at": planted_date.isoformat(),
        "current_day": current_day,
        "total_days": total_days,
        "days_remaining": days_remaining,
        "progress_pct": progress_pct,
        "harvest_date": harvest_date,
        "ready_to_harvest": ready_to_harvest,
        "expected_stage": expected["stage"],
        "expected_targets": {
            "ph_min": expected["ph_min"],
            "ph_max": expected["ph_max"],
            "tds_min": expected["tds_min"],
            "tds_max": expected["tds_max"],
        },
        "stages": timeline,
    }


class Database:
    """Thread-safe SQLite database wrapper with WAL mode and schema initialization."""

    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()
        self._seed_defaults()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with self._lock:
            conn = sqlite3.connect(str(self.db_path), timeout=15.0)
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA synchronous=NORMAL;")
            conn.execute("PRAGMA foreign_keys=ON;")
            try:
                yield conn
                conn.commit()
            except Exception:
                conn.rollback()
                raise
            finally:
                conn.close()

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sensor_readings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    zone_id TEXT NOT NULL DEFAULT 'tank_A',
                    ph REAL,
                    tds_1_ppm REAL,
                    tds_2_ppm REAL,
                    air_temp_c REAL,
                    air_humidity_rh REAL,
                    flow_l_min REAL,
                    volume_l REAL,
                    ph_sensor_ok INTEGER DEFAULT 1,
                    tds_1_sensor_ok INTEGER DEFAULT 1,
                    tds_2_sensor_ok INTEGER DEFAULT 1,
                    am2301_sensor_ok INTEGER DEFAULT 1,
                    flow_sensor_ok INTEGER DEFAULT 1,
                    is_simulation INTEGER DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_sensor_ts ON sensor_readings(timestamp);

                CREATE TABLE IF NOT EXISTS pzem_readings (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    voltage_v REAL,
                    current_a REAL,
                    power_w REAL,
                    energy_kwh REAL,
                    frequency_hz REAL,
                    power_factor REAL,
                    pzem_ok INTEGER DEFAULT 1,
                    is_simulation INTEGER DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_pzem_ts ON pzem_readings(timestamp);

                CREATE TABLE IF NOT EXISTS dosing_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    request_id TEXT NOT NULL,
                    zone_id TEXT NOT NULL DEFAULT 'tank_A',
                    pump_id TEXT NOT NULL,
                    action TEXT NOT NULL,
                    mode TEXT NOT NULL,
                    duration_ms INTEGER NOT NULL,
                    estimated_volume_ml REAL DEFAULT 0.0,
                    state TEXT NOT NULL,
                    operator TEXT DEFAULT 'operator',
                    reason TEXT DEFAULT '',
                    ph_before REAL,
                    tds_1_before REAL,
                    tds_2_before REAL,
                    ph_after REAL,
                    tds_1_after REAL,
                    tds_2_after REAL,
                    is_simulation INTEGER DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_dosing_ts ON dosing_logs(timestamp);
                CREATE INDEX IF NOT EXISTS idx_dosing_req ON dosing_logs(request_id);

                CREATE TABLE IF NOT EXISTS alarms (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    code TEXT NOT NULL,
                    severity TEXT NOT NULL,
                    message TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT 'system',
                    acknowledged INTEGER DEFAULT 0,
                    acknowledged_at TEXT,
                    is_simulation INTEGER DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_alarms_ts ON alarms(timestamp);

                CREATE TABLE IF NOT EXISTS device_status (
                    node_id TEXT PRIMARY KEY,
                    online INTEGER NOT NULL DEFAULT 0,
                    transport TEXT NOT NULL DEFAULT 'unknown',
                    uptime_s INTEGER DEFAULT 0,
                    rssi_dbm INTEGER,
                    firmware TEXT DEFAULT '',
                    last_seen TEXT NOT NULL,
                    is_simulation INTEGER DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS plant_profiles (
                    profile_id TEXT PRIMARY KEY,
                    zone_id TEXT NOT NULL DEFAULT 'tank_A',
                    plant_name TEXT NOT NULL,
                    variety TEXT DEFAULT '',
                    method TEXT NOT NULL DEFAULT 'DFT',
                    stage TEXT NOT NULL DEFAULT 'vegetatif',
                    ph_min REAL NOT NULL,
                    ph_max REAL NOT NULL,
                    tds_min REAL NOT NULL,
                    tds_max REAL NOT NULL,
                    tds_scale INTEGER NOT NULL DEFAULT 500,
                    tds_1_location TEXT DEFAULT 'Sisi masuk tandon',
                    tds_2_location TEXT DEFAULT 'Sisi kembali tandon',
                    mixing_wait_s INTEGER NOT NULL DEFAULT 120,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    dosing_mode TEXT NOT NULL DEFAULT 'monitoring_only',
                    auto_dosing_permitted INTEGER NOT NULL DEFAULT 0,
                    auto_cycle_enabled INTEGER NOT NULL DEFAULT 0,
                    planted_at TEXT,
                    stage_schedule_json TEXT NOT NULL DEFAULT '[]',
                    notes TEXT DEFAULT '',
                    updated_at TEXT NOT NULL,
                    is_simulation INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS profile_history (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    profile_id TEXT NOT NULL,
                    actor TEXT NOT NULL DEFAULT 'operator',
                    action TEXT NOT NULL,
                    before_json TEXT,
                    after_json TEXT,
                    is_simulation INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS calibrations (
                    sensor_key TEXT PRIMARY KEY,
                    label TEXT NOT NULL,
                    factor REAL NOT NULL DEFAULT 1.0,
                    offset REAL NOT NULL DEFAULT 0.0,
                    scale INTEGER,
                    unit TEXT NOT NULL,
                    is_calibrated INTEGER NOT NULL DEFAULT 0,
                    calibrated_at TEXT,
                    notes TEXT DEFAULT ''
                );

                CREATE TABLE IF NOT EXISTS system_settings (
                    key TEXT PRIMARY KEY,
                    value TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS operator_notes (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    timestamp TEXT NOT NULL,
                    zone_id TEXT NOT NULL DEFAULT 'tank_A',
                    profile_id TEXT NOT NULL DEFAULT 'pakcoy_default',
                    plant_stage TEXT NOT NULL DEFAULT 'vegetatif',
                    leaf_count INTEGER,
                    plant_height_cm REAL,
                    note TEXT NOT NULL,
                    is_simulation INTEGER NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS lca_factors (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    electricity_tariff_idr_kwh REAL NOT NULL DEFAULT 1444.7,
                    electricity_ef_kg_co2e_kwh REAL NOT NULL DEFAULT 0.85,
                    nutrient_a_price_idr_ml REAL NOT NULL DEFAULT 35.0,
                    nutrient_b_price_idr_ml REAL NOT NULL DEFAULT 35.0,
                    ph_down_price_idr_ml REAL NOT NULL DEFAULT 50.0,
                    nutrient_ef_kg_co2e_l REAL NOT NULL DEFAULT 1.85,
                    ph_down_ef_kg_co2e_l REAL NOT NULL DEFAULT 1.20,
                    water_price_idr_l REAL NOT NULL DEFAULT 10.0,
                    water_ef_kg_co2e_m3 REAL NOT NULL DEFAULT 0.34,
                    gwp_target_kg_co2e_per_kg REAL NOT NULL DEFAULT 6.0,
                    energy_target_kwh_per_kg REAL NOT NULL DEFAULT 6.5,
                    water_target_m3_per_kg REAL NOT NULL DEFAULT 0.025,
                    reference_note TEXT DEFAULT 'Faktor emisi default (dapat disesuaikan dengan referensi LCI KESDM/IPCC/Ecoinvent penelitian).',
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS cultivation_cycles (
                    cycle_id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    unit_name TEXT NOT NULL DEFAULT 'Greenhouse Unit 1',
                    phase_type TEXT NOT NULL DEFAULT 'after',
                    profile_id TEXT NOT NULL DEFAULT '',
                    started_at TEXT NOT NULL,
                    ended_at TEXT,
                    is_active INTEGER NOT NULL DEFAULT 0,
                    greenhouse_area_m2 REAL NOT NULL DEFAULT 12.0,
                    cycle_duration_days INTEGER NOT NULL DEFAULT 30,
                    elapsed_days REAL NOT NULL DEFAULT 0.0,
                    harvest_yield_kg REAL NOT NULL DEFAULT 0.0,
                    harvest_price_per_kg REAL NOT NULL DEFAULT 25000.0,
                    manual_energy_kwh REAL NOT NULL DEFAULT 0.0,
                    manual_water_l REAL NOT NULL DEFAULT 0.0,
                    manual_nutrient_a_ml REAL NOT NULL DEFAULT 0.0,
                    manual_nutrient_b_ml REAL NOT NULL DEFAULT 0.0,
                    manual_ph_down_ml REAL NOT NULL DEFAULT 0.0,
                    fixed_cost_idr REAL NOT NULL DEFAULT 15000.0,
                    fixed_emission_kg_co2e REAL NOT NULL DEFAULT 0.45,
                    manual_gwp_check REAL,
                    notes TEXT DEFAULT '',
                    updated_at TEXT NOT NULL,
                    is_simulation INTEGER NOT NULL DEFAULT 0
                );
                """
            )
            # Idempotent migration for existing databases created before Production/Simulasi separation
            for tbl in ("plant_profiles", "profile_history", "operator_notes", "cultivation_cycles"):
                cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({tbl})").fetchall()}
                if "is_simulation" not in cols:
                    conn.execute(f"ALTER TABLE {tbl} ADD COLUMN is_simulation INTEGER NOT NULL DEFAULT 0")

            # Idempotent migration for Automatic Growth Cycle (HST) fields on plant_profiles
            profile_cols = {r["name"] for r in conn.execute("PRAGMA table_info(plant_profiles)").fetchall()}
            if "auto_cycle_enabled" not in profile_cols:
                conn.execute("ALTER TABLE plant_profiles ADD COLUMN auto_cycle_enabled INTEGER NOT NULL DEFAULT 0")
            if "planted_at" not in profile_cols:
                conn.execute("ALTER TABLE plant_profiles ADD COLUMN planted_at TEXT")
            if "stage_schedule_json" not in profile_cols:
                conn.execute("ALTER TABLE plant_profiles ADD COLUMN stage_schedule_json TEXT NOT NULL DEFAULT '[]'")

            # Idempotent migration for proposal LCA target thresholds & FU2/predictive/validation fields
            lca_cols = {r["name"] for r in conn.execute("PRAGMA table_info(lca_factors)").fetchall()}
            if "gwp_target_kg_co2e_per_kg" not in lca_cols:
                conn.execute("ALTER TABLE lca_factors ADD COLUMN gwp_target_kg_co2e_per_kg REAL NOT NULL DEFAULT 6.0")
            if "energy_target_kwh_per_kg" not in lca_cols:
                conn.execute("ALTER TABLE lca_factors ADD COLUMN energy_target_kwh_per_kg REAL NOT NULL DEFAULT 6.5")
            if "water_target_m3_per_kg" not in lca_cols:
                conn.execute("ALTER TABLE lca_factors ADD COLUMN water_target_m3_per_kg REAL NOT NULL DEFAULT 0.025")

            cycle_cols = {r["name"] for r in conn.execute("PRAGMA table_info(cultivation_cycles)").fetchall()}
            if "unit_name" not in cycle_cols:
                conn.execute("ALTER TABLE cultivation_cycles ADD COLUMN unit_name TEXT NOT NULL DEFAULT 'Greenhouse Unit 1'")
            if "greenhouse_area_m2" not in cycle_cols:
                conn.execute("ALTER TABLE cultivation_cycles ADD COLUMN greenhouse_area_m2 REAL NOT NULL DEFAULT 12.0")
            if "cycle_duration_days" not in cycle_cols:
                conn.execute("ALTER TABLE cultivation_cycles ADD COLUMN cycle_duration_days INTEGER NOT NULL DEFAULT 30")
            if "elapsed_days" not in cycle_cols:
                conn.execute("ALTER TABLE cultivation_cycles ADD COLUMN elapsed_days REAL NOT NULL DEFAULT 0.0")
            if "manual_gwp_check" not in cycle_cols:
                conn.execute("ALTER TABLE cultivation_cycles ADD COLUMN manual_gwp_check REAL")

    def _seed_defaults(self) -> None:
        now = utc_now_iso()
        with self.connect() as conn:
            # Migrate legacy hardcoded seeded rows into Simulasi namespace so Production stays 100% clean
            legacy_pakcoy = conn.execute(
                "SELECT profile_id FROM plant_profiles WHERE profile_id = 'pakcoy_default' AND is_simulation = 0"
            ).fetchone()
            if legacy_pakcoy:
                conn.execute("UPDATE plant_profiles SET is_simulation = 1 WHERE profile_id = 'pakcoy_default'")
                conn.execute("UPDATE profile_history SET is_simulation = 1 WHERE profile_id = 'pakcoy_default'")

            conn.execute(
                """
                UPDATE cultivation_cycles
                SET is_simulation = 1
                WHERE cycle_id IN ('cycle_before_01', 'cycle_after_01')
                  AND is_simulation = 0
                """
            )

            # Production (is_simulation = 0) intentionally starts with ZERO hardcoded plants & ZERO dummy cycles.
            # Simulasi (is_simulation = 1) gets 2 ready-to-demo plant profiles (Pakcoy & Selada).
            sim_profiles_cnt = conn.execute(
                "SELECT COUNT(*) AS cnt FROM plant_profiles WHERE is_simulation = 1"
            ).fetchone()["cnt"]
            if sim_profiles_cnt == 0:
                sim_planted = (local_today_date() - timedelta(days=16)).isoformat()
                conn.execute(
                    """
                    INSERT OR IGNORE INTO plant_profiles (
                        profile_id, zone_id, plant_name, variety, method, stage,
                        ph_min, ph_max, tds_min, tds_max, tds_scale,
                        tds_1_location, tds_2_location, mixing_wait_s,
                        is_active, dosing_mode, auto_dosing_permitted,
                        auto_cycle_enabled, planted_at, stage_schedule_json,
                        notes, updated_at, is_simulation
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 1)
                    """,
                    (
                        "sim_pakcoy",
                        "tank_A",
                        "Pakcoy",
                        "Pakcoy Hijau",
                        "DFT",
                        "vegetatif",
                        5.5,
                        6.5,
                        700.0,
                        900.0,
                        500,
                        "Sisi masuk tandon A",
                        "Sisi kembali tandon A",
                        120,
                        1,
                        "monitoring_only",
                        0,
                        sim_planted,
                        json.dumps(DEFAULT_PAKCOY_SCHEDULE),
                        "Contoh tanaman simulasi 1: Pakcoy hidroponik DFT (Siklus Otomatis 30 hari).",
                        now,
                    ),
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO profile_history (timestamp, profile_id, actor, action, before_json, after_json, is_simulation)
                    VALUES (?, 'sim_pakcoy', 'system', 'seed_sim', NULL, ?, 1)
                    """,
                    (
                        now,
                        json.dumps({"ph": [5.5, 6.5], "tds": [600, 850], "stage": "vegetatif", "mode": "monitoring_only"}),
                    ),
                )

            # Ensure second demo plant (Selada) always exists in Simulasi mode
            sim_selada = conn.execute(
                "SELECT profile_id FROM plant_profiles WHERE profile_id = 'sim_selada'"
            ).fetchone()
            if not sim_selada:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO plant_profiles (
                        profile_id, zone_id, plant_name, variety, method, stage,
                        ph_min, ph_max, tds_min, tds_max, tds_scale,
                        tds_1_location, tds_2_location, mixing_wait_s,
                        is_active, dosing_mode, auto_dosing_permitted, notes, updated_at, is_simulation
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                    """,
                    (
                        "sim_selada",
                        "tank_A",
                        "Selada",
                        "Selada Butterhead",
                        "NFT",
                        "vegetatif",
                        5.8,
                        6.6,
                        560.0,
                        840.0,
                        500,
                        "Sisi masuk tandon A",
                        "Sisi kembali tandon A",
                        120,
                        0,
                        "monitoring_only",
                        0,
                        "Contoh tanaman simulasi 2: Selada hidroponik NFT.",
                        now,
                    ),
                )

            # Default Calibrations (Bab 5.2, 5.3, 15.4)
            default_cals = [
                ("ph", "Elektroda pH E201-C", -5.70, 21.34, None, "pH", 0, None, "Kalibrasi buffer pH 4.00 & 7.00 sebelum penggunaan"),
                ("tds_1", "TDS 1 (TDS Meter V1.0)", 1.0, 0.0, 500, "ppm", 0, None, "Kalibrasi independen dengan larutan standar; pastikan skala 500/700"),
                ("tds_2", "TDS 2 (TDS Meter V1.0)", 1.0, 0.0, 500, "ppm", 0, None, "Kalibrasi independen; bandingkan selisih dengan TDS 1"),
                ("flow_yfs201", "Flow Sensor YF-S201", 450.0, 0.0, None, "pulses/L", 0, None, "Faktor pulsa per liter; wajib ukur volume aktual"),
                ("pump_nutrient_a", "Pompa Nutrisi A (GPIO25)", 0.65, 0.0, None, "mL/s", 0, None, "Ukur volume keluar melalui MOSFET D4184 #1 (3x pengulangan)"),
                ("pump_nutrient_b", "Pompa Nutrisi B (GPIO26)", 0.65, 0.0, None, "mL/s", 0, None, "Ukur volume keluar melalui MOSFET D4184 #2 (3x pengulangan)"),
                ("pump_ph_down", "Pompa pH Down (GPIO33)", 0.65, 0.0, None, "mL/s", 0, None, "Ukur volume keluar melalui MOSFET D4184 #3 (3x pengulangan)"),
            ]
            for row in default_cals:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO calibrations (
                        sensor_key, label, factor, offset, scale, unit, is_calibrated, calibrated_at, notes
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    row,
                )

            # Default System Safety Settings
            default_settings = {
                "max_duration_ms": "10000",
                "max_relay_per_hour": "12",
                "max_daily_volume_ml": "150.0",
                "cooldown_s": "60",
                "require_flow_interlock": "true",
                "require_cooldown": "true",
                "require_hourly_limit": "true",
                "bypass_all_interlocks": "false",
                "min_flow_l_min": "0.2",
                "tds_divergence_tolerance_ppm": "80.0",
                "simulation_enabled": "false",
            }
            for k, v in default_settings.items():
                conn.execute(
                    "INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)",
                    (k, v),
                )

            # Seed default LCA/LCI factors (editable by researcher)
            conn.execute(
                """
                INSERT OR IGNORE INTO lca_factors (
                    id, electricity_tariff_idr_kwh, electricity_ef_kg_co2e_kwh,
                    nutrient_a_price_idr_ml, nutrient_b_price_idr_ml, ph_down_price_idr_ml,
                    nutrient_ef_kg_co2e_l, ph_down_ef_kg_co2e_l,
                    water_price_idr_l, water_ef_kg_co2e_m3,
                    gwp_target_kg_co2e_per_kg, energy_target_kwh_per_kg, water_target_m3_per_kg,
                    reference_note, updated_at
                ) VALUES (1, 1444.7, 0.85, 35.0, 35.0, 50.0, 1.85, 1.20, 10.0, 0.34, 6.0, 6.5, 0.025, ?, ?)
                """,
                (
                    "Faktor emisi & tarif default (dapat diubah sesuai data LCI/PLN/IPCC penelitian BIMA 2026).",
                    now,
                ),
            )

            # Seed Before (Baseline) & After (Smart Greenhouse + DSS) ONLY for Simulasi (is_simulation = 1).
            # Production starts completely empty without hardcoded dummy cycles!
            sim_cycle_cnt = conn.execute(
                "SELECT COUNT(*) AS cnt FROM cultivation_cycles WHERE is_simulation = 1"
            ).fetchone()["cnt"]
            if sim_cycle_cnt == 0:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO cultivation_cycles (
                        cycle_id, name, unit_name, phase_type, profile_id, started_at, ended_at, is_active,
                        greenhouse_area_m2, cycle_duration_days, elapsed_days,
                        harvest_yield_kg, harvest_price_per_kg,
                        manual_energy_kwh, manual_water_l,
                        manual_nutrient_a_ml, manual_nutrient_b_ml, manual_ph_down_ml,
                        fixed_cost_idr, fixed_emission_kg_co2e, manual_gwp_check, notes, updated_at, is_simulation
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                    """,
                    (
                        "sim_cycle_before_01",
                        "Siklus Before — Konvensional (Simulasi)",
                        "Greenhouse Unit 1",
                        "before",
                        "sim_pakcoy",
                        now,
                        now,
                        0,
                        12.0,
                        30,
                        30.0,
                        1.80,
                        25000.0,
                        18.5,
                        45.0,
                        250.0,
                        250.0,
                        40.0,
                        18000.0,
                        0.60,
                        9.62,
                        "Data contoh simulasi baseline sebelum penerapan DSS berbasis LCA.",
                        now,
                    ),
                )
                conn.execute(
                    """
                    INSERT OR IGNORE INTO cultivation_cycles (
                        cycle_id, name, unit_name, phase_type, profile_id, started_at, ended_at, is_active,
                        greenhouse_area_m2, cycle_duration_days, elapsed_days,
                        harvest_yield_kg, harvest_price_per_kg,
                        manual_energy_kwh, manual_water_l,
                        manual_nutrient_a_ml, manual_nutrient_b_ml, manual_ph_down_ml,
                        fixed_cost_idr, fixed_emission_kg_co2e, manual_gwp_check, notes, updated_at, is_simulation
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                    """,
                    (
                        "sim_cycle_after_01",
                        "Siklus After — Smart Greenhouse + DSS (Simulasi)",
                        "Greenhouse Unit 1",
                        "after",
                        "sim_pakcoy",
                        now,
                        None,
                        1,
                        12.0,
                        30,
                        22.0,
                        2.35,
                        25000.0,
                        12.0,
                        30.0,
                        180.0,
                        180.0,
                        25.0,
                        15000.0,
                        0.45,
                        4.85,
                        "Data contoh simulasi setelah penerapan DSS berbasis LCA.",
                        now,
                    ),
                )

    # ---------- Settings ----------
    def get_settings(self) -> Dict[str, Any]:
        with self.connect() as conn:
            rows = conn.execute("SELECT key, value FROM system_settings").fetchall()
        raw = {r["key"]: r["value"] for r in rows}
        return {
            "max_duration_ms": int(raw.get("max_duration_ms", 10000)),
            "max_relay_per_hour": int(raw.get("max_relay_per_hour", 12)),
            "max_daily_volume_ml": float(raw.get("max_daily_volume_ml", 150.0)),
            "cooldown_s": int(raw.get("cooldown_s", 60)),
            "require_flow_interlock": raw.get("require_flow_interlock", "true").lower() == "true",
            "require_cooldown": raw.get("require_cooldown", "true").lower() == "true",
            "require_hourly_limit": raw.get("require_hourly_limit", "true").lower() == "true",
            "bypass_all_interlocks": raw.get("bypass_all_interlocks", "false").lower() == "true",
            "auto_nutrient_dose_ms": int(raw.get("auto_nutrient_dose_ms", 1500)),
            "auto_ph_dose_ms": int(raw.get("auto_ph_dose_ms", 1000)),
            "min_flow_l_min": float(raw.get("min_flow_l_min", 0.2)),
            "tds_divergence_tolerance_ppm": float(raw.get("tds_divergence_tolerance_ppm", 80.0)),
            "simulation_enabled": raw.get("simulation_enabled", "false").lower() == "true",
        }

    def update_settings(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        with self.connect() as conn:
            for k, v in updates.items():
                val = "true" if v is True else "false" if v is False else str(v)
                conn.execute(
                    "INSERT INTO system_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
                    (k, val),
                )
        return self.get_settings()

    # ---------- Telemetry ----------
    def insert_sensor_reading(self, data: Dict[str, Any]) -> int:
        ts = data.get("timestamp") or utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO sensor_readings (
                    timestamp, zone_id, ph, tds_1_ppm, tds_2_ppm,
                    air_temp_c, air_humidity_rh, flow_l_min, volume_l,
                    ph_sensor_ok, tds_1_sensor_ok, tds_2_sensor_ok,
                    am2301_sensor_ok, flow_sensor_ok, is_simulation
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    data.get("zone_id", "tank_A"),
                    data.get("ph"),
                    data.get("tds_1_ppm"),
                    data.get("tds_2_ppm"),
                    data.get("air_temp_c"),
                    data.get("air_humidity_rh"),
                    data.get("flow_l_min"),
                    data.get("volume_l"),
                    int(bool(data.get("ph_sensor_ok", True))),
                    int(bool(data.get("tds_1_sensor_ok", True))),
                    int(bool(data.get("tds_2_sensor_ok", True))),
                    int(bool(data.get("am2301_sensor_ok", True))),
                    int(bool(data.get("flow_sensor_ok", True))),
                    int(bool(data.get("is_simulation", False))),
                ),
            )
            return int(cur.lastrowid)

    def get_sensor_history(self, limit: int = 120, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM sensor_readings WHERE is_simulation = ? ORDER BY id DESC LIMIT ?",
                (int(is_simulation), limit),
            ).fetchall()
        return [dict(r) for r in reversed(rows)]

    def insert_pzem_reading(self, data: Dict[str, Any]) -> int:
        ts = data.get("timestamp") or utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO pzem_readings (
                    timestamp, voltage_v, current_a, power_w,
                    energy_kwh, frequency_hz, power_factor, pzem_ok, is_simulation
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    data.get("voltage_v"),
                    data.get("current_a"),
                    data.get("power_w"),
                    data.get("energy_kwh"),
                    data.get("frequency_hz"),
                    data.get("power_factor"),
                    int(bool(data.get("pzem_ok", True))),
                    int(bool(data.get("is_simulation", False))),
                ),
            )
            return int(cur.lastrowid)

    def get_pzem_history(self, limit: int = 120, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM pzem_readings WHERE is_simulation = ? ORDER BY id DESC LIMIT ?",
                (int(is_simulation), limit),
            ).fetchall()
        return [dict(r) for r in reversed(rows)]

    # ---------- Device Status ----------
    def upsert_device_status(self, data: Dict[str, Any]) -> None:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO device_status (
                    node_id, online, transport, uptime_s, rssi_dbm, firmware, last_seen, is_simulation
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(node_id) DO UPDATE SET
                    online=excluded.online,
                    transport=excluded.transport,
                    uptime_s=excluded.uptime_s,
                    rssi_dbm=excluded.rssi_dbm,
                    firmware=excluded.firmware,
                    last_seen=excluded.last_seen,
                    is_simulation=excluded.is_simulation
                """,
                (
                    data["node_id"],
                    int(bool(data.get("online", True))),
                    str(data.get("transport", "unknown")),
                    int(data.get("uptime_s") or 0),
                    data.get("rssi_dbm"),
                    str(data.get("firmware") or ""),
                    now,
                    int(bool(data.get("is_simulation", False))),
                ),
            )

    def touch_device_online(self, node_id: str, is_simulation: bool = False) -> None:
        """Refresh last_seen & mark node online on incoming telemetry without overwriting transport/firmware."""
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO device_status (
                    node_id, online, transport, uptime_s, rssi_dbm, firmware, last_seen, is_simulation
                ) VALUES (?, 1, 'usb', 0, NULL, '', ?, ?)
                ON CONFLICT(node_id) DO UPDATE SET
                    online = 1,
                    last_seen = excluded.last_seen,
                    is_simulation = excluded.is_simulation
                """,
                (node_id, now, int(bool(is_simulation))),
            )

    def mark_all_devices_offline(self, is_simulation: bool = False) -> None:
        with self.connect() as conn:
            conn.execute(
                "UPDATE device_status SET online = 0 WHERE is_simulation = ?",
                (int(bool(is_simulation)),),
            )

    def get_devices(self, is_simulation: Optional[bool] = None) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            if is_simulation is None:
                rows = conn.execute("SELECT * FROM device_status ORDER BY node_id").fetchall()
            else:
                rows = conn.execute(
                    "SELECT * FROM device_status WHERE is_simulation = ? ORDER BY node_id",
                    (int(is_simulation),),
                ).fetchall()
        now_dt = datetime.now(timezone.utc)
        out: List[Dict[str, Any]] = []
        for r in rows:
            is_online = bool(r["online"])
            if is_online and r["last_seen"]:
                try:
                    seen_dt = datetime.strptime(r["last_seen"], "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
                    if (now_dt - seen_dt).total_seconds() > 45.0:
                        is_online = False
                except Exception:
                    pass
            out.append(
                {
                    **dict(r),
                    "online": is_online,
                    "is_simulation": bool(r["is_simulation"]),
                }
            )
        return out

    def clear_simulated_devices(self) -> None:
        with self.connect() as conn:
            conn.execute("DELETE FROM device_status WHERE is_simulation = 1")

    # ---------- Dosing Logs ----------
    def insert_dosing_log(self, entry: Dict[str, Any]) -> int:
        ts = entry.get("timestamp") or utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO dosing_logs (
                    timestamp, request_id, zone_id, pump_id, action, mode,
                    duration_ms, estimated_volume_ml, state, operator, reason,
                    ph_before, tds_1_before, tds_2_before, is_simulation
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    ts,
                    entry["request_id"],
                    entry.get("zone_id", "tank_A"),
                    entry["pump_id"],
                    entry.get("action", "dose"),
                    entry.get("mode", "manual"),
                    int(entry.get("duration_ms", 0)),
                    float(entry.get("estimated_volume_ml", 0.0)),
                    entry.get("state", "requested"),
                    entry.get("operator", "operator"),
                    entry.get("reason", ""),
                    entry.get("ph_before"),
                    entry.get("tds_1_before"),
                    entry.get("tds_2_before"),
                    int(bool(entry.get("is_simulation", False))),
                ),
            )
            return int(cur.lastrowid)

    def update_dosing_status_by_request(
        self,
        request_id: str,
        state: str,
        ph_after: Optional[float] = None,
        tds_1_after: Optional[float] = None,
        tds_2_after: Optional[float] = None,
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE dosing_logs
                SET state = ?,
                    ph_after = COALESCE(?, ph_after),
                    tds_1_after = COALESCE(?, tds_1_after),
                    tds_2_after = COALESCE(?, tds_2_after)
                WHERE request_id = ?
                """,
                (state, ph_after, tds_1_after, tds_2_after, request_id),
            )

    def get_dosing_logs(self, limit: int = 50, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM dosing_logs WHERE is_simulation = ? ORDER BY id DESC LIMIT ?",
                (int(is_simulation), limit),
            ).fetchall()
        return [dict(r) for r in rows]

    def get_dosing_usage_stats(self, is_simulation: bool = False) -> Dict[str, Any]:
        sim_flag = int(is_simulation)
        with self.connect() as conn:
            hour_count = conn.execute(
                """
                SELECT COUNT(*) AS cnt FROM dosing_logs
                WHERE is_simulation = ?
                  AND action = 'dose'
                  AND state NOT IN ('rejected', 'error')
                  AND timestamp >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-1 hour')
                """,
                (sim_flag,),
            ).fetchone()["cnt"]
            daily_vol = conn.execute(
                """
                SELECT COALESCE(SUM(estimated_volume_ml), 0.0) AS vol FROM dosing_logs
                WHERE is_simulation = ?
                  AND action = 'dose'
                  AND state NOT IN ('rejected', 'error')
                  AND timestamp >= strftime('%Y-%m-%dT00:00:00Z', 'now')
                """,
                (sim_flag,),
            ).fetchone()["vol"]
            last_dose = conn.execute(
                """
                SELECT timestamp FROM dosing_logs
                WHERE is_simulation = ?
                  AND action = 'dose' AND state NOT IN ('rejected', 'error')
                ORDER BY id DESC LIMIT 1
                """,
                (sim_flag,),
            ).fetchone()
        return {
            "activations_last_hour": int(hour_count),
            "daily_volume_ml": round(float(daily_vol), 2),
            "last_dose_timestamp": last_dose["timestamp"] if last_dose else None,
        }

    def get_last_nutrient_pump(self, is_simulation: bool = False) -> Optional[str]:
        with self.connect() as conn:
            row = conn.execute(
                """
                SELECT pump_id FROM dosing_logs
                WHERE is_simulation = ?
                  AND action = 'dose'
                  AND pump_id IN ('nutrient_a', 'nutrient_b')
                  AND state NOT IN ('rejected', 'error')
                ORDER BY id DESC LIMIT 1
                """,
                (int(is_simulation),),
            ).fetchone()
        return str(row["pump_id"]) if row else None

    # ---------- Alarms ----------
    def insert_alarm(
        self,
        code: str,
        severity: str,
        message: str,
        source: str = "system",
        is_simulation: bool = False,
        dedupe_window_s: int = 60,
    ) -> Optional[Dict[str, Any]]:
        now = utc_now_iso()
        sim_flag = int(bool(is_simulation))
        with self.connect() as conn:
            recent = conn.execute(
                """
                SELECT id FROM alarms
                WHERE code = ? AND is_simulation = ? AND acknowledged = 0
                  AND timestamp >= strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)
                ORDER BY id DESC LIMIT 1
                """,
                (code, sim_flag, f"-{dedupe_window_s} seconds"),
            ).fetchone()
            if recent:
                return None

            cur = conn.execute(
                """
                INSERT INTO alarms (timestamp, code, severity, message, source, acknowledged, is_simulation)
                VALUES (?, ?, ?, ?, ?, 0, ?)
                """,
                (now, code, severity, message, source, sim_flag),
            )
            row = conn.execute("SELECT * FROM alarms WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row) if row else None

    def get_alarms(
        self,
        limit: int = 100,
        unacknowledged_only: bool = False,
        is_simulation: bool = False,
    ) -> List[Dict[str, Any]]:
        query = "SELECT * FROM alarms WHERE is_simulation = ?"
        params: list[Any] = [int(is_simulation)]
        if unacknowledged_only:
            query += " AND acknowledged = 0"
        query += " ORDER BY id DESC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(query, tuple(params)).fetchall()
        return [
            {**dict(r), "acknowledged": bool(r["acknowledged"]), "is_simulation": bool(r["is_simulation"])}
            for r in rows
        ]

    def acknowledge_alarm(self, alarm_id: int) -> bool:
        now = utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                "UPDATE alarms SET acknowledged = 1, acknowledged_at = ? WHERE id = ?",
                (now, alarm_id),
            )
            return cur.rowcount > 0

    def acknowledge_all_alarms(self, is_simulation: bool = False) -> int:
        now = utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                "UPDATE alarms SET acknowledged = 1, acknowledged_at = ? WHERE acknowledged = 0 AND is_simulation = ?",
                (now, int(is_simulation)),
            )
            return cur.rowcount

    # ---------- Plant Profiles (Bab 7.7 + Automatic Growth Cycle HST) ----------
    def _maybe_sync_auto_cycle(self, profile: Dict[str, Any]) -> Dict[str, Any]:
        """Auto-advance stage & pH/TDS targets when auto_cycle_enabled crosses into a new HST stage."""
        if not profile.get("auto_cycle_enabled"):
            return profile
        gc = profile.get("growth_cycle")
        if not gc:
            return profile
        exp_stage = gc["expected_stage"]
        exp_t = gc["expected_targets"]
        needs_sync = (
            profile["stage"] != exp_stage
            or abs(float(profile["ph_min"]) - float(exp_t["ph_min"])) > 1e-4
            or abs(float(profile["ph_max"]) - float(exp_t["ph_max"])) > 1e-4
            or abs(float(profile["tds_min"]) - float(exp_t["tds_min"])) > 1e-3
            or abs(float(profile["tds_max"]) - float(exp_t["tds_max"])) > 1e-3
        )
        if not needs_sync:
            return profile

        now = utc_now_iso()
        sim_flag = int(bool(profile.get("is_simulation", False)))
        before_snap = {
            "stage": profile["stage"],
            "ph_min": profile["ph_min"],
            "ph_max": profile["ph_max"],
            "tds_min": profile["tds_min"],
            "tds_max": profile["tds_max"],
        }
        after_snap = {
            "stage": exp_stage,
            "ph_min": float(exp_t["ph_min"]),
            "ph_max": float(exp_t["ph_max"]),
            "tds_min": float(exp_t["tds_min"]),
            "tds_max": float(exp_t["tds_max"]),
            "hst_day": gc["current_day"],
        }
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE plant_profiles
                SET stage = ?, ph_min = ?, ph_max = ?, tds_min = ?, tds_max = ?, updated_at = ?
                WHERE profile_id = ?
                """,
                (
                    exp_stage,
                    float(exp_t["ph_min"]),
                    float(exp_t["ph_max"]),
                    float(exp_t["tds_min"]),
                    float(exp_t["tds_max"]),
                    now,
                    profile["profile_id"],
                ),
            )
            conn.execute(
                """
                INSERT INTO profile_history (timestamp, profile_id, actor, action, before_json, after_json, is_simulation)
                VALUES (?, ?, 'auto_cycle', 'auto_advance_stage', ?, ?, ?)
                """,
                (now, profile["profile_id"], json.dumps(before_snap), json.dumps(after_snap), sim_flag),
            )
            row = conn.execute(
                "SELECT * FROM plant_profiles WHERE profile_id = ?", (profile["profile_id"],)
            ).fetchone()
        return self._format_profile(row) if row else profile

    def list_profiles(self, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM plant_profiles WHERE is_simulation = ? ORDER BY is_active DESC, plant_name ASC",
                (int(is_simulation),),
            ).fetchall()
        formatted = [self._format_profile(r) for r in rows]
        return [self._maybe_sync_auto_cycle(p) if p.get("auto_cycle_enabled") else p for p in formatted]

    def get_active_profile(self, zone_id: str = "tank_A", is_simulation: bool = False) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM plant_profiles WHERE zone_id = ? AND is_active = 1 AND is_simulation = ? LIMIT 1",
                (zone_id, int(is_simulation)),
            ).fetchone()
        if not row:
            return None
        return self._maybe_sync_auto_cycle(self._format_profile(row))

    def get_profile(self, profile_id: str) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM plant_profiles WHERE profile_id = ?",
                (profile_id,),
            ).fetchone()
        return self._format_profile(row) if row else None

    def create_profile(self, data: Dict[str, Any], actor: str = "operator", is_simulation: bool = False) -> Dict[str, Any]:
        now = utc_now_iso()
        sim_flag = int(is_simulation)
        zone_id = data.get("zone_id", "tank_A")
        auto_cycle = bool(data.get("auto_cycle_enabled", False))
        schedule = normalize_stage_schedule(data.get("stage_schedule", []))
        planted_at = data.get("planted_at") or (local_today_date().isoformat() if auto_cycle else None)

        stage = data.get("stage", "semai")
        ph_min = float(data["ph_min"])
        ph_max = float(data["ph_max"])
        tds_min = float(data["tds_min"])
        tds_max = float(data["tds_max"])

        if auto_cycle and schedule:
            gc = compute_growth_cycle(True, planted_at, schedule)
            if gc:
                stage = gc["expected_stage"]
                ph_min = float(gc["expected_targets"]["ph_min"])
                ph_max = float(gc["expected_targets"]["ph_max"])
                tds_min = float(gc["expected_targets"]["tds_min"])
                tds_max = float(gc["expected_targets"]["tds_max"])

        with self.connect() as conn:
            # Auto-activate first profile created when zone has no active plant yet
            has_active = conn.execute(
                "SELECT COUNT(*) AS cnt FROM plant_profiles WHERE zone_id = ? AND is_active = 1 AND is_simulation = ?",
                (zone_id, sim_flag),
            ).fetchone()["cnt"]
            initial_active = 1 if has_active == 0 else 0
            conn.execute(
                """
                INSERT INTO plant_profiles (
                    profile_id, zone_id, plant_name, variety, method, stage,
                    ph_min, ph_max, tds_min, tds_max, tds_scale,
                    tds_1_location, tds_2_location, mixing_wait_s,
                    is_active, dosing_mode, auto_dosing_permitted,
                    auto_cycle_enabled, planted_at, stage_schedule_json,
                    notes, updated_at, is_simulation
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'monitoring_only', 0, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["profile_id"],
                    zone_id,
                    data["plant_name"],
                    data.get("variety", ""),
                    data.get("method", "DFT"),
                    stage,
                    ph_min,
                    ph_max,
                    tds_min,
                    tds_max,
                    int(data.get("tds_scale", 500)),
                    data.get("tds_1_location", "Sisi masuk tandon"),
                    data.get("tds_2_location", "Sisi kembali tandon"),
                    int(data.get("mixing_wait_s", 120)),
                    initial_active,
                    int(auto_cycle),
                    planted_at,
                    json.dumps(schedule),
                    data.get("notes", ""),
                    now,
                    sim_flag,
                ),
            )
            conn.execute(
                """
                INSERT INTO profile_history (timestamp, profile_id, actor, action, before_json, after_json, is_simulation)
                VALUES (?, ?, ?, 'create_profile', NULL, ?, ?)
                """,
                (now, data["profile_id"], actor, json.dumps(data), sim_flag),
            )
        return self.get_profile(data["profile_id"])  # type: ignore

    def update_profile(
        self, profile_id: str, updates: Dict[str, Any], actor: str = "operator", action: str = "update_profile"
    ) -> Optional[Dict[str, Any]]:
        before = self.get_profile(profile_id)
        if not before:
            return None

        now = utc_now_iso()
        merged = {**before, **updates}
        sim_flag = int(bool(before.get("is_simulation", False)))

        schedule = (
            normalize_stage_schedule(updates["stage_schedule"])
            if "stage_schedule" in updates
            else before.get("stage_schedule", [])
        )
        auto_cycle = bool(merged.get("auto_cycle_enabled", False))
        planted_at = merged.get("planted_at")
        if auto_cycle and not planted_at:
            planted_at = local_today_date().isoformat()
        merged["stage_schedule"] = schedule
        merged["auto_cycle_enabled"] = auto_cycle
        merged["planted_at"] = planted_at

        # Manual stage change: auto-apply stage's pH/TDS recipe if schedule has it, and align planted_at if auto_cycle is ON
        stage_changed_manually = "stage" in updates and updates["stage"] != before["stage"]
        if stage_changed_manually:
            # Bab 7.7.C & 15.5 Scenario 5: Changing stage manually reverts dosing to monitoring_only for safety
            merged["dosing_mode"] = "monitoring_only"
            merged["auto_dosing_permitted"] = False
            gc_ref = compute_growth_cycle(auto_cycle, planted_at, schedule)
            matched_stage = next((s for s in schedule if s["stage"] == updates["stage"]), None)
            if matched_stage:
                if "ph_min" not in updates:
                    merged["ph_min"] = matched_stage["ph_min"]
                if "ph_max" not in updates:
                    merged["ph_max"] = matched_stage["ph_max"]
                if "tds_min" not in updates:
                    merged["tds_min"] = matched_stage["tds_min"]
                if "tds_max" not in updates:
                    merged["tds_max"] = matched_stage["tds_max"]
            if auto_cycle and gc_ref and "planted_at" not in updates:
                tl_item = next((s for s in gc_ref["stages"] if s["stage"] == updates["stage"]), None)
                if tl_item:
                    merged["planted_at"] = (
                        local_today_date() - timedelta(days=int(tl_item["start_day"]) - 1)
                    ).isoformat()
        elif auto_cycle and schedule and (
            "auto_cycle_enabled" in updates or "planted_at" in updates or "stage_schedule" in updates
        ):
            gc_now = compute_growth_cycle(True, merged["planted_at"], schedule)
            if gc_now:
                merged["stage"] = gc_now["expected_stage"]
                merged["ph_min"] = float(gc_now["expected_targets"]["ph_min"])
                merged["ph_max"] = float(gc_now["expected_targets"]["ph_max"])
                merged["tds_min"] = float(gc_now["expected_targets"]["tds_min"])
                merged["tds_max"] = float(gc_now["expected_targets"]["tds_max"])

        with self.connect() as conn:
            conn.execute(
                """
                UPDATE plant_profiles
                SET plant_name = ?, variety = ?, method = ?, stage = ?,
                    ph_min = ?, ph_max = ?, tds_min = ?, tds_max = ?, tds_scale = ?,
                    tds_1_location = ?, tds_2_location = ?, mixing_wait_s = ?,
                    dosing_mode = ?, auto_dosing_permitted = ?,
                    auto_cycle_enabled = ?, planted_at = ?, stage_schedule_json = ?,
                    notes = ?, updated_at = ?
                WHERE profile_id = ?
                """,
                (
                    merged["plant_name"],
                    merged["variety"],
                    merged["method"],
                    merged["stage"],
                    float(merged["ph_min"]),
                    float(merged["ph_max"]),
                    float(merged["tds_min"]),
                    float(merged["tds_max"]),
                    int(merged["tds_scale"]),
                    merged["tds_1_location"],
                    merged["tds_2_location"],
                    int(merged["mixing_wait_s"]),
                    merged["dosing_mode"],
                    int(bool(merged["auto_dosing_permitted"])),
                    int(bool(merged["auto_cycle_enabled"])),
                    merged["planted_at"],
                    json.dumps(schedule),
                    merged["notes"],
                    now,
                    profile_id,
                ),
            )
            conn.execute(
                """
                INSERT INTO profile_history (timestamp, profile_id, actor, action, before_json, after_json, is_simulation)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (now, profile_id, actor, action, json.dumps(before), json.dumps(merged), sim_flag),
            )
        return self.get_profile(profile_id)

    def activate_profile(self, profile_id: str, actor: str = "operator") -> Optional[Dict[str, Any]]:
        target = self.get_profile(profile_id)
        if not target:
            return None

        now = utc_now_iso()
        zone_id = target["zone_id"]
        sim_flag = int(bool(target.get("is_simulation", False)))
        with self.connect() as conn:
            conn.execute(
                "UPDATE plant_profiles SET is_active = 0 WHERE zone_id = ? AND is_simulation = ?",
                (zone_id, sim_flag),
            )
            # Bab 7.7.C Step 7: Switching profile forces monitoring_only & disables auto dosing first
            conn.execute(
                """
                UPDATE plant_profiles
                SET is_active = 1, dosing_mode = 'monitoring_only', auto_dosing_permitted = 0, updated_at = ?
                WHERE profile_id = ?
                """,
                (now, profile_id),
            )
            conn.execute(
                """
                INSERT INTO profile_history (timestamp, profile_id, actor, action, before_json, after_json, is_simulation)
                VALUES (?, ?, ?, 'activate_profile', ?, ?, ?)
                """,
                (
                    now,
                    profile_id,
                    actor,
                    json.dumps({"is_active": target["is_active"], "dosing_mode": target["dosing_mode"]}),
                    json.dumps({"is_active": True, "dosing_mode": "monitoring_only", "auto_dosing_permitted": False}),
                    sim_flag,
                ),
            )
        return self.get_profile(profile_id)

    def delete_profile(self, profile_id: str, actor: str = "operator") -> bool:
        target = self.get_profile(profile_id)
        if not target:
            return False
        now = utc_now_iso()
        sim_flag = int(bool(target.get("is_simulation", False)))
        with self.connect() as conn:
            conn.execute("DELETE FROM plant_profiles WHERE profile_id = ?", (profile_id,))
            conn.execute(
                """
                INSERT INTO profile_history (timestamp, profile_id, actor, action, before_json, after_json, is_simulation)
                VALUES (?, ?, ?, 'delete_profile', ?, NULL, ?)
                """,
                (now, profile_id, actor, json.dumps(target), sim_flag),
            )
        return True

    def get_profile_history(self, limit: int = 50, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM profile_history WHERE is_simulation = ? ORDER BY id DESC LIMIT ?",
                (int(is_simulation), limit),
            ).fetchall()
        return [dict(r) for r in rows]

    @staticmethod
    def _format_profile(row: sqlite3.Row) -> Dict[str, Any]:
        d = dict(row)
        d["is_active"] = bool(d["is_active"])
        d["auto_dosing_permitted"] = bool(d["auto_dosing_permitted"])
        d["is_simulation"] = bool(d.get("is_simulation", 0))
        d["auto_cycle_enabled"] = bool(d.get("auto_cycle_enabled", 0))
        d["planted_at"] = d.get("planted_at") or None
        schedule = normalize_stage_schedule(d.pop("stage_schedule_json", "[]"))
        d["stage_schedule"] = schedule
        d["growth_cycle"] = compute_growth_cycle(
            d["auto_cycle_enabled"], d["planted_at"], schedule
        )
        return d

    # ---------- Calibrations ----------
    def get_calibrations(self) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM calibrations ORDER BY sensor_key").fetchall()
        return [{**dict(r), "is_calibrated": bool(r["is_calibrated"])} for r in rows]

    def get_calibration(self, sensor_key: str) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM calibrations WHERE sensor_key = ?", (sensor_key,)
            ).fetchone()
        return {**dict(row), "is_calibrated": bool(row["is_calibrated"])} if row else None

    def update_calibration(self, sensor_key: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        existing = self.get_calibration(sensor_key)
        if not existing:
            return None
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE calibrations
                SET factor = ?, offset = ?, scale = ?, is_calibrated = ?, calibrated_at = ?, notes = ?
                WHERE sensor_key = ?
                """,
                (
                    float(updates.get("factor", existing["factor"])),
                    float(updates.get("offset", existing["offset"])),
                    updates.get("scale", existing["scale"]),
                    int(bool(updates.get("is_calibrated", True))),
                    now,
                    updates.get("notes", existing["notes"]),
                    sensor_key,
                ),
            )
        return self.get_calibration(sensor_key)

    # ---------- Operator Research Notes (Bab 15.6) ----------
    def add_operator_note(self, data: Dict[str, Any], is_simulation: bool = False) -> Dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO operator_notes (timestamp, zone_id, profile_id, plant_stage, leaf_count, plant_height_cm, note, is_simulation)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    data.get("zone_id", "tank_A"),
                    data.get("profile_id", ""),
                    data.get("plant_stage", "vegetatif"),
                    data.get("leaf_count"),
                    data.get("plant_height_cm"),
                    data["note"],
                    int(is_simulation),
                ),
            )
            row = conn.execute("SELECT * FROM operator_notes WHERE id = ?", (cur.lastrowid,)).fetchone()
            return dict(row)

    def get_operator_notes(self, limit: int = 100, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM operator_notes WHERE is_simulation = ? ORDER BY id DESC LIMIT ?",
                (int(is_simulation), limit),
            ).fetchall()
        return [dict(r) for r in rows]

    # ---------- LCA Factors & Cultivation Cycles (Before-After / EEI) ----------
    def get_lca_factors(self) -> Dict[str, Any]:
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM lca_factors WHERE id = 1").fetchone()
        return dict(row) if row else {}

    def update_lca_factors(self, updates: Dict[str, Any]) -> Dict[str, Any]:
        existing = self.get_lca_factors()
        merged = {**existing, **updates}
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE lca_factors
                SET electricity_tariff_idr_kwh = ?,
                    electricity_ef_kg_co2e_kwh = ?,
                    nutrient_a_price_idr_ml = ?,
                    nutrient_b_price_idr_ml = ?,
                    ph_down_price_idr_ml = ?,
                    nutrient_ef_kg_co2e_l = ?,
                    ph_down_ef_kg_co2e_l = ?,
                    water_price_idr_l = ?,
                    water_ef_kg_co2e_m3 = ?,
                    gwp_target_kg_co2e_per_kg = ?,
                    energy_target_kwh_per_kg = ?,
                    water_target_m3_per_kg = ?,
                    reference_note = ?,
                    updated_at = ?
                WHERE id = 1
                """,
                (
                    float(merged["electricity_tariff_idr_kwh"]),
                    float(merged["electricity_ef_kg_co2e_kwh"]),
                    float(merged["nutrient_a_price_idr_ml"]),
                    float(merged["nutrient_b_price_idr_ml"]),
                    float(merged["ph_down_price_idr_ml"]),
                    float(merged["nutrient_ef_kg_co2e_l"]),
                    float(merged["ph_down_ef_kg_co2e_l"]),
                    float(merged["water_price_idr_l"]),
                    float(merged["water_ef_kg_co2e_m3"]),
                    float(merged.get("gwp_target_kg_co2e_per_kg", 6.0)),
                    float(merged.get("energy_target_kwh_per_kg", 6.5)),
                    float(merged.get("water_target_m3_per_kg", 0.025)),
                    str(merged.get("reference_note", "")),
                    now,
                ),
            )
        return self.get_lca_factors()

    def list_cycles(self, is_simulation: bool = False) -> List[Dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute(
                "SELECT * FROM cultivation_cycles WHERE is_simulation = ? ORDER BY is_active DESC, phase_type ASC, cycle_id ASC",
                (int(is_simulation),),
            ).fetchall()
        return [{**dict(r), "is_active": bool(r["is_active"]), "is_simulation": bool(r["is_simulation"])} for r in rows]

    def get_cycle(self, cycle_id: str) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM cultivation_cycles WHERE cycle_id = ?", (cycle_id,)
            ).fetchone()
        return {**dict(row), "is_active": bool(row["is_active"]), "is_simulation": bool(row["is_simulation"])} if row else None

    def get_active_cycle(self, is_simulation: bool = False) -> Optional[Dict[str, Any]]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM cultivation_cycles WHERE is_active = 1 AND is_simulation = ? LIMIT 1",
                (int(is_simulation),),
            ).fetchone()
        return {**dict(row), "is_active": bool(row["is_active"]), "is_simulation": bool(row["is_simulation"])} if row else None

    def create_cycle(self, data: Dict[str, Any], is_simulation: bool = False) -> Dict[str, Any]:
        now = utc_now_iso()
        sim_flag = int(is_simulation)
        with self.connect() as conn:
            has_active = conn.execute(
                "SELECT COUNT(*) AS cnt FROM cultivation_cycles WHERE is_active = 1 AND is_simulation = ?",
                (sim_flag,),
            ).fetchone()["cnt"]
            initial_active = 1 if has_active == 0 else 0
            manual_gwp = data.get("manual_gwp_check")
            conn.execute(
                """
                INSERT INTO cultivation_cycles (
                    cycle_id, name, unit_name, phase_type, profile_id, started_at, ended_at, is_active,
                    greenhouse_area_m2, cycle_duration_days, elapsed_days,
                    harvest_yield_kg, harvest_price_per_kg,
                    manual_energy_kwh, manual_water_l,
                    manual_nutrient_a_ml, manual_nutrient_b_ml, manual_ph_down_ml,
                    fixed_cost_idr, fixed_emission_kg_co2e, manual_gwp_check, notes, updated_at, is_simulation
                ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    data["cycle_id"],
                    data["name"],
                    str(data.get("unit_name") or "Greenhouse Unit 1"),
                    data.get("phase_type", "after"),
                    data.get("profile_id", ""),
                    now,
                    initial_active,
                    float(data.get("greenhouse_area_m2", 12.0)),
                    int(data.get("cycle_duration_days", 30)),
                    float(data.get("elapsed_days", 0.0)),
                    float(data.get("harvest_yield_kg", 0.0)),
                    float(data.get("harvest_price_per_kg", 25000.0)),
                    float(data.get("manual_energy_kwh", 0.0)),
                    float(data.get("manual_water_l", 0.0)),
                    float(data.get("manual_nutrient_a_ml", 0.0)),
                    float(data.get("manual_nutrient_b_ml", 0.0)),
                    float(data.get("manual_ph_down_ml", 0.0)),
                    float(data.get("fixed_cost_idr", 15000.0)),
                    float(data.get("fixed_emission_kg_co2e", 0.45)),
                    float(manual_gwp) if manual_gwp is not None else None,
                    data.get("notes", ""),
                    now,
                    sim_flag,
                ),
            )
        return self.get_cycle(data["cycle_id"])  # type: ignore

    def update_cycle(self, cycle_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        existing = self.get_cycle(cycle_id)
        if not existing:
            return None
        merged = {**existing, **updates}
        now = utc_now_iso()
        manual_gwp = merged.get("manual_gwp_check")
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE cultivation_cycles
                SET name = ?, unit_name = ?, phase_type = ?,
                    greenhouse_area_m2 = ?, cycle_duration_days = ?, elapsed_days = ?,
                    harvest_yield_kg = ?, harvest_price_per_kg = ?,
                    manual_energy_kwh = ?, manual_water_l = ?,
                    manual_nutrient_a_ml = ?, manual_nutrient_b_ml = ?, manual_ph_down_ml = ?,
                    fixed_cost_idr = ?, fixed_emission_kg_co2e = ?, manual_gwp_check = ?,
                    notes = ?, updated_at = ?
                WHERE cycle_id = ?
                """,
                (
                    merged["name"],
                    str(merged.get("unit_name") or "Greenhouse Unit 1"),
                    merged["phase_type"],
                    float(merged.get("greenhouse_area_m2", 12.0)),
                    int(merged.get("cycle_duration_days", 30)),
                    float(merged.get("elapsed_days", 0.0)),
                    float(merged["harvest_yield_kg"]),
                    float(merged["harvest_price_per_kg"]),
                    float(merged["manual_energy_kwh"]),
                    float(merged["manual_water_l"]),
                    float(merged["manual_nutrient_a_ml"]),
                    float(merged["manual_nutrient_b_ml"]),
                    float(merged["manual_ph_down_ml"]),
                    float(merged["fixed_cost_idr"]),
                    float(merged["fixed_emission_kg_co2e"]),
                    float(manual_gwp) if manual_gwp is not None else None,
                    str(merged.get("notes", "")),
                    now,
                    cycle_id,
                ),
            )
        return self.get_cycle(cycle_id)

    def activate_cycle(self, cycle_id: str) -> Optional[Dict[str, Any]]:
        target = self.get_cycle(cycle_id)
        if not target:
            return None
        now = utc_now_iso()
        sim_flag = int(bool(target.get("is_simulation", False)))
        with self.connect() as conn:
            conn.execute("UPDATE cultivation_cycles SET is_active = 0 WHERE is_simulation = ?", (sim_flag,))
            conn.execute(
                "UPDATE cultivation_cycles SET is_active = 1, updated_at = ? WHERE cycle_id = ?",
                (now, cycle_id),
            )
        return self.get_cycle(cycle_id)

    def get_iot_lci_totals(self, is_simulation: bool = False) -> Dict[str, float]:
        """Aggregate real or simulated IoT resource usage from PZEM, Flow, and Dosing Logs."""
        sim_flag = int(is_simulation)
        with self.connect() as conn:
            pzem_row = conn.execute(
                "SELECT COALESCE(MAX(energy_kwh), 0.0) AS max_e FROM pzem_readings WHERE is_simulation = ?",
                (sim_flag,),
            ).fetchone()
            flow_row = conn.execute(
                "SELECT COALESCE(MAX(volume_l), 0.0) AS max_v FROM sensor_readings WHERE is_simulation = ?",
                (sim_flag,),
            ).fetchone()
            dose_rows = conn.execute(
                """
                SELECT pump_id, COALESCE(SUM(estimated_volume_ml), 0.0) AS total_ml
                FROM dosing_logs
                WHERE is_simulation = ? AND action = 'dose' AND state NOT IN ('rejected', 'error')
                GROUP BY pump_id
                """,
                (sim_flag,),
            ).fetchall()

        doses = {r["pump_id"]: float(r["total_ml"]) for r in dose_rows}
        return {
            "iot_energy_kwh": round(float(pzem_row["max_e"]), 4),
            "iot_water_l": round(float(flow_row["max_v"]), 2),
            "iot_nutrient_a_ml": round(doses.get("nutrient_a", 0.0), 2),
            "iot_nutrient_b_ml": round(doses.get("nutrient_b", 0.0), 2),
            "iot_ph_down_ml": round(doses.get("ph_down", 0.0), 2),
        }

    # ---------- ESP32 #1 GPIO Pin Map (Tukar Pin Pompa & Pilot Lamp Tanpa Solder Ulang) ----------
    DEFAULT_ESP1_PIN_MAP: Dict[str, int] = {
        "pump_nutrient_a": 25,
        "pump_nutrient_b": 26,
        "pump_ph_down": 33,
        "lamp_red": 13,
        "lamp_yellow": 19,
        "lamp_green": 23,
    }

    def get_esp1_pin_map(self) -> Dict[str, int]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT value FROM system_settings WHERE key = 'esp32_1_pin_map'"
            ).fetchone()
        if row and row["value"]:
            try:
                parsed = json.loads(row["value"])
                if isinstance(parsed, dict):
                    merged = {**self.DEFAULT_ESP1_PIN_MAP}
                    for k in merged:
                        if k in parsed and isinstance(parsed[k], int):
                            merged[k] = int(parsed[k])
                    return merged
            except Exception:
                pass
        return dict(self.DEFAULT_ESP1_PIN_MAP)

    def save_esp1_pin_map(self, pin_map: Dict[str, int]) -> Dict[str, int]:
        clean = {k: int(pin_map[k]) for k in self.DEFAULT_ESP1_PIN_MAP if k in pin_map}
        merged = {**self.DEFAULT_ESP1_PIN_MAP, **clean}
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO system_settings (key, value)
                VALUES ('esp32_1_pin_map', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (json.dumps(merged),),
            )
        return merged

    # ---------- ESP32 #1 Buzzer & Startup Melody Settings ----------
    DEFAULT_BUZZER_CONFIG: Dict[str, Any] = {
        "startup_melody": "nokia",
        "alarm_buzzer_enabled": True,
        "dosing_done_beep": True,
    }

    def get_buzzer_config(self) -> Dict[str, Any]:
        with self.connect() as conn:
            row = conn.execute(
                "SELECT value FROM system_settings WHERE key = 'esp32_1_buzzer_config'"
            ).fetchone()
        if row and row["value"]:
            try:
                parsed = json.loads(row["value"])
                if isinstance(parsed, dict):
                    merged = {**self.DEFAULT_BUZZER_CONFIG}
                    if parsed.get("startup_melody") in ("nokia", "mario", "chime", "silent"):
                        merged["startup_melody"] = parsed["startup_melody"]
                    if isinstance(parsed.get("alarm_buzzer_enabled"), bool):
                        merged["alarm_buzzer_enabled"] = parsed["alarm_buzzer_enabled"]
                    if isinstance(parsed.get("dosing_done_beep"), bool):
                        merged["dosing_done_beep"] = parsed["dosing_done_beep"]
                    return merged
            except Exception:
                pass
        return dict(self.DEFAULT_BUZZER_CONFIG)

    def save_buzzer_config(self, cfg: Dict[str, Any]) -> Dict[str, Any]:
        merged = {**self.get_buzzer_config(), **cfg}
        if merged["startup_melody"] not in ("nokia", "mario", "chime", "silent"):
            merged["startup_melody"] = "nokia"
        merged["alarm_buzzer_enabled"] = bool(merged["alarm_buzzer_enabled"])
        merged["dosing_done_beep"] = bool(merged["dosing_done_beep"])
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO system_settings (key, value)
                VALUES ('esp32_1_buzzer_config', ?)
                ON CONFLICT(key) DO UPDATE SET value = excluded.value
                """,
                (json.dumps(merged),),
            )
        return merged

    def clear_all_data(self) -> Dict[str, int]:
        """Wipe all user/telemetry/profile/cycle/alarm/log tables while preserving auth_secret & pin_map."""
        tables = (
            "sensor_readings",
            "pzem_readings",
            "dosing_logs",
            "alarms",
            "device_status",
            "plant_profiles",
            "profile_history",
            "operator_notes",
            "cultivation_cycles",
            "calibrations",
            "lca_factors",
        )
        deleted_counts: Dict[str, int] = {}
        with self.connect() as conn:
            for tbl in tables:
                cur = conn.execute(f"DELETE FROM {tbl}")
                deleted_counts[tbl] = cur.rowcount
            conn.execute(
                "DELETE FROM system_settings WHERE key NOT IN ('auth_secret', 'esp32_1_pin_map', 'esp32_1_buzzer_config')"
            )
        # Re-seed clean defaults (Simulasi demo data + default calibrations/settings; Production stays empty)
        self._seed_defaults()
        return deleted_counts
