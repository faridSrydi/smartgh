"""Central configuration and safety constants for the Smart Greenhouse server."""

from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DATA_DIR = Path(os.getenv("DATA_DIR", str(BASE_DIR / "data")))
DB_PATH = Path(os.getenv("DB_PATH", str(DATA_DIR / "greenhouse.db")))
FRONTEND_DIST_DIR = Path(os.getenv("FRONTEND_DIST_DIR", str(BASE_DIR / "frontend" / "dist")))

MQTT_HOST = os.getenv("MQTT_HOST", "127.0.0.1")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_CLIENT_ID = os.getenv("MQTT_CLIENT_ID", "smart-greenhouse-backend")

# Allowed dosing pumps (Bab 5.5 & 6.3: no pH Up pump installed)
ALLOWED_PUMPS = ("nutrient_a", "nutrient_b", "ph_down")

PUMP_LABELS = {
    "nutrient_a": "Nutrisi A",
    "nutrient_b": "Nutrisi B",
    "ph_down": "pH Down",
}

PUMP_GPIO = {
    "nutrient_a": "GPIO25 (MOSFET D4184 #1 • Lampu Kuning)",
    "nutrient_b": "GPIO26 (MOSFET D4184 #2 • Lampu Hijau)",
    "ph_down": "GPIO33 (MOSFET D4184 #3 • Lampu Merah)",
}

VALID_MODES = ("monitoring_only", "manual", "semi_auto", "auto")
VALID_STAGES = ("semai", "adaptasi", "vegetatif", "pembesaran")

# Relay & dosing safety defaults (Bab 5.5 & Bab 8)
MIN_RELAY_DURATION_MS = 300       # Below ~300 ms relay timing is inaccurate
DEFAULT_MAX_DURATION_MS = 10000   # Max single dose duration default (10s)
ABSOLUTE_MAX_DURATION_MS = 60000  # Hard ceiling (60s, matches ESP32 #1 v1.4.7 MAX_LOCAL_DURATION_MS)
DEFAULT_MAX_RELAY_PER_HOUR = 12   # Protect mechanical relay contacts
DEFAULT_MAX_DAILY_VOLUME_ML = 150.0
DEFAULT_COOLDOWN_S = 60           # Wait for mixing between doses
SENSOR_STALE_TIMEOUT_S = 30       # Readings older than 30s block dosing
MIN_FLOW_INTERLOCK_L_MIN = 0.2    # Minimum circulation flow required when interlock enabled
TDS_DIVERGENCE_TOLERANCE_PPM = 80.0
