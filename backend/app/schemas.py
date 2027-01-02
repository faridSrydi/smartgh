"""Pydantic schemas for REST API requests and validation."""

from __future__ import annotations

from typing import List, Literal, Optional

from pydantic import BaseModel, Field, model_validator

from .config import ABSOLUTE_MAX_DURATION_MS, MIN_RELAY_DURATION_MS


class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)


class ManualDoseRequest(BaseModel):
    pump_id: Literal["nutrient_a", "nutrient_b", "ph_down"]
    duration_ms: int = Field(..., ge=MIN_RELAY_DURATION_MS, le=ABSOLUTE_MAX_DURATION_MS)
    operator: str = Field(default="operator", min_length=1, max_length=64)
    reason: str = Field(default="Manual dosing dari dashboard", max_length=200)


class DosingModeRequest(BaseModel):
    mode: Literal["monitoring_only", "manual", "semi_auto", "auto"]
    actor: str = Field(default="operator", min_length=1, max_length=64)


class AutoPermissionRequest(BaseModel):
    permitted: bool
    actor: str = Field(default="operator", min_length=1, max_length=64)


class StageScheduleItem(BaseModel):
    stage: Literal["semai", "adaptasi", "vegetatif", "pembesaran"]
    days: int = Field(..., ge=0, le=180)
    ph_min: float = Field(..., ge=3.5, le=8.5)
    ph_max: float = Field(..., ge=4.0, le=9.0)
    tds_min: float = Field(..., ge=0.0, le=3500.0)
    tds_max: float = Field(..., ge=50.0, le=4000.0)

    @model_validator(mode="after")
    def validate_ranges(self) -> "StageScheduleItem":
        if self.ph_min >= self.ph_max:
            raise ValueError(f"ph_min fase {self.stage} harus lebih kecil dari ph_max")
        if self.tds_min >= self.tds_max:
            raise ValueError(f"tds_min fase {self.stage} harus lebih kecil dari tds_max")
        return self


class PlantProfileCreate(BaseModel):
    profile_id: str = Field(..., pattern=r"^[a-z0-9_-]{3,48}$")
    zone_id: str = Field(default="tank_A", min_length=1, max_length=32)
    plant_name: str = Field(..., min_length=2, max_length=80)
    variety: str = Field(default="", max_length=80)
    method: Literal["DFT", "NFT", "DWC", "Drip", "Lainnya"] = "DFT"
    stage: Literal["semai", "adaptasi", "vegetatif", "pembesaran"] = "semai"
    ph_min: float = Field(..., ge=3.5, le=8.5)
    ph_max: float = Field(..., ge=4.0, le=9.0)
    tds_min: float = Field(..., ge=0.0, le=3500.0)
    tds_max: float = Field(..., ge=50.0, le=4000.0)
    tds_scale: Literal[500, 700] = 500
    tds_1_location: str = Field(default="Sisi masuk tandon", max_length=100)
    tds_2_location: str = Field(default="Sisi kembali tandon", max_length=100)
    mixing_wait_s: int = Field(default=120, ge=15, le=1800)
    auto_cycle_enabled: bool = False
    planted_at: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    stage_schedule: List[StageScheduleItem] = Field(default_factory=list)
    notes: str = Field(default="", max_length=500)
    actor: str = Field(default="operator", max_length=64)

    @model_validator(mode="after")
    def validate_ranges(self) -> "PlantProfileCreate":
        if self.ph_min >= self.ph_max:
            raise ValueError("ph_min harus lebih kecil dari ph_max")
        if self.tds_min >= self.tds_max:
            raise ValueError("tds_min harus lebih kecil dari tds_max")
        if self.auto_cycle_enabled and not any(item.days > 0 for item in self.stage_schedule):
            raise ValueError("Siklus otomatis memerlukan minimal 1 fase dengan durasi > 0 hari")
        return self


class PlantProfileUpdate(BaseModel):
    plant_name: Optional[str] = Field(default=None, min_length=2, max_length=80)
    variety: Optional[str] = Field(default=None, max_length=80)
    method: Optional[Literal["DFT", "NFT", "DWC", "Drip", "Lainnya"]] = None
    stage: Optional[Literal["semai", "adaptasi", "vegetatif", "pembesaran"]] = None
    ph_min: Optional[float] = Field(default=None, ge=3.5, le=8.5)
    ph_max: Optional[float] = Field(default=None, ge=4.0, le=9.0)
    tds_min: Optional[float] = Field(default=None, ge=0.0, le=3500.0)
    tds_max: Optional[float] = Field(default=None, ge=50.0, le=4000.0)
    tds_scale: Optional[Literal[500, 700]] = None
    tds_1_location: Optional[str] = Field(default=None, max_length=100)
    tds_2_location: Optional[str] = Field(default=None, max_length=100)
    mixing_wait_s: Optional[int] = Field(default=None, ge=15, le=1800)
    auto_cycle_enabled: Optional[bool] = None
    planted_at: Optional[str] = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    stage_schedule: Optional[List[StageScheduleItem]] = None
    notes: Optional[str] = Field(default=None, max_length=500)
    actor: str = Field(default="operator", max_length=64)


class CalibrationUpdate(BaseModel):
    factor: float
    offset: float = 0.0
    scale: Optional[Literal[500, 700]] = None
    is_calibrated: bool = True
    notes: str = Field(default="", max_length=300)


class SafetySettingsUpdate(BaseModel):
    max_duration_ms: Optional[int] = Field(default=None, ge=MIN_RELAY_DURATION_MS, le=ABSOLUTE_MAX_DURATION_MS)
    max_relay_per_hour: Optional[int] = Field(default=None, ge=1, le=60)
    max_daily_volume_ml: Optional[float] = Field(default=None, ge=5.0, le=2000.0)
    cooldown_s: Optional[int] = Field(default=None, ge=5, le=1800)
    require_flow_interlock: Optional[bool] = None
    require_cooldown: Optional[bool] = None
    require_hourly_limit: Optional[bool] = None
    bypass_all_interlocks: Optional[bool] = None
    auto_nutrient_dose_ms: Optional[int] = Field(default=None, ge=MIN_RELAY_DURATION_MS, le=ABSOLUTE_MAX_DURATION_MS)
    auto_ph_dose_ms: Optional[int] = Field(default=None, ge=MIN_RELAY_DURATION_MS, le=ABSOLUTE_MAX_DURATION_MS)
    min_flow_l_min: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    tds_divergence_tolerance_ppm: Optional[float] = Field(default=None, ge=10.0, le=500.0)


class SimulationControlRequest(BaseModel):
    enabled: bool
    scenario: Literal[
        "normal",
        "ph_low",
        "ph_high",
        "tds_low",
        "no_flow",
        "tds_divergence",
        "pzem_offline",
        "high_power",
    ] = "normal"


class OperatorNoteCreate(BaseModel):
    leaf_count: Optional[int] = Field(default=None, ge=0, le=200)
    plant_height_cm: Optional[float] = Field(default=None, ge=0.0, le=200.0)
    note: str = Field(..., min_length=2, max_length=500)


class LcaFactorsUpdate(BaseModel):
    electricity_tariff_idr_kwh: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    electricity_ef_kg_co2e_kwh: Optional[float] = Field(default=None, ge=0.0, le=10.0)
    nutrient_a_price_idr_ml: Optional[float] = Field(default=None, ge=0.0, le=10000.0)
    nutrient_b_price_idr_ml: Optional[float] = Field(default=None, ge=0.0, le=10000.0)
    ph_down_price_idr_ml: Optional[float] = Field(default=None, ge=0.0, le=10000.0)
    nutrient_ef_kg_co2e_l: Optional[float] = Field(default=None, ge=0.0, le=50.0)
    ph_down_ef_kg_co2e_l: Optional[float] = Field(default=None, ge=0.0, le=50.0)
    water_price_idr_l: Optional[float] = Field(default=None, ge=0.0, le=1000.0)
    water_ef_kg_co2e_m3: Optional[float] = Field(default=None, ge=0.0, le=20.0)
    gwp_target_kg_co2e_per_kg: Optional[float] = Field(default=None, ge=0.1, le=500.0)
    energy_target_kwh_per_kg: Optional[float] = Field(default=None, ge=0.1, le=500.0)
    water_target_m3_per_kg: Optional[float] = Field(default=None, ge=0.001, le=50.0)
    reference_note: Optional[str] = Field(default=None, max_length=500)


class CultivationCycleCreate(BaseModel):
    cycle_id: str = Field(..., pattern=r"^[a-z0-9_-]{3,48}$")
    name: str = Field(..., min_length=2, max_length=120)
    unit_name: str = Field(default="Greenhouse Unit 1", min_length=1, max_length=80)
    phase_type: Literal["before", "after"] = "after"
    profile_id: str = Field(default="", max_length=48)
    greenhouse_area_m2: float = Field(default=12.0, gt=0.0, le=100000.0)
    cycle_duration_days: int = Field(default=30, ge=1, le=365)
    elapsed_days: float = Field(default=0.0, ge=0.0, le=365.0)
    harvest_yield_kg: float = Field(default=0.0, ge=0.0, le=10000.0)
    harvest_price_per_kg: float = Field(default=25000.0, ge=0.0, le=1000000.0)
    manual_energy_kwh: float = Field(default=0.0, ge=0.0, le=100000.0)
    manual_water_l: float = Field(default=0.0, ge=0.0, le=1000000.0)
    manual_nutrient_a_ml: float = Field(default=0.0, ge=0.0, le=1000000.0)
    manual_nutrient_b_ml: float = Field(default=0.0, ge=0.0, le=1000000.0)
    manual_ph_down_ml: float = Field(default=0.0, ge=0.0, le=1000000.0)
    fixed_cost_idr: float = Field(default=15000.0, ge=0.0, le=100000000.0)
    fixed_emission_kg_co2e: float = Field(default=0.45, ge=0.0, le=10000.0)
    manual_gwp_check: Optional[float] = Field(default=None, ge=0.0, le=1000.0)
    notes: str = Field(default="", max_length=500)


class CultivationCycleUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=2, max_length=120)
    unit_name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    phase_type: Optional[Literal["before", "after"]] = None
    greenhouse_area_m2: Optional[float] = Field(default=None, gt=0.0, le=100000.0)
    cycle_duration_days: Optional[int] = Field(default=None, ge=1, le=365)
    elapsed_days: Optional[float] = Field(default=None, ge=0.0, le=365.0)
    harvest_yield_kg: Optional[float] = Field(default=None, ge=0.0, le=10000.0)
    harvest_price_per_kg: Optional[float] = Field(default=None, ge=0.0, le=1000000.0)
    manual_energy_kwh: Optional[float] = Field(default=None, ge=0.0, le=100000.0)
    manual_water_l: Optional[float] = Field(default=None, ge=0.0, le=1000000.0)
    manual_nutrient_a_ml: Optional[float] = Field(default=None, ge=0.0, le=1000000.0)
    manual_nutrient_b_ml: Optional[float] = Field(default=None, ge=0.0, le=1000000.0)
    manual_ph_down_ml: Optional[float] = Field(default=None, ge=0.0, le=1000000.0)
    fixed_cost_idr: Optional[float] = Field(default=None, ge=0.0, le=100000000.0)
    fixed_emission_kg_co2e: Optional[float] = Field(default=None, ge=0.0, le=10000.0)
    manual_gwp_check: Optional[float] = Field(default=None, ge=0.0, le=1000.0)
    notes: Optional[str] = Field(default=None, max_length=500)


class LcaWhatIfRequest(BaseModel):
    cycle_id: Optional[str] = Field(default=None, max_length=48)
    energy_change_pct: float = Field(default=0.0, ge=-80.0, le=100.0)
    nutrient_change_pct: float = Field(default=0.0, ge=-80.0, le=100.0)
    water_change_pct: float = Field(default=0.0, ge=-80.0, le=100.0)
    yield_change_pct: float = Field(default=0.0, ge=-50.0, le=150.0)


class FirmwareProbeRequest(BaseModel):
    port: str = Field(..., min_length=2, max_length=64)


class FirmwareFlashRequest(BaseModel):
    target: Literal["esp32_1_water_dosing", "esp32_2_pzem_electric"]
    port: str = Field(..., min_length=2, max_length=64)
    baud: Literal[115200, 230400, 460800, 921600] = 460800
    mode: Literal["auto", "bin", "pio", "arduino_cli"] = "auto"
    flash_offset: Optional[Literal["0x0", "0x1000", "0x10000"]] = None


class UsbConnectRequest(BaseModel):
    port: str = Field(..., min_length=2, max_length=64)
    baud: Literal[9600, 115200, 230400] = 115200


class EspConfigPushRequest(BaseModel):
    mode: Literal["usb", "wifi", "auto"] = "auto"
    wifi_ssid: str = Field(default="", max_length=64)
    wifi_pass: str = Field(default="", max_length=64)
    mqtt_host: str = Field(default="", max_length=64)
    mqtt_port: int = Field(default=1883, ge=1, le=65535)
    port: Optional[str] = Field(default=None, max_length=64)
    target_node: Optional[Literal["esp32_1", "esp32_2"]] = None


class Esp1PinMapUpdate(BaseModel):
    pump_nutrient_a: Literal[25, 26, 33] = 25
    pump_nutrient_b: Literal[25, 26, 33] = 26
    pump_ph_down: Literal[25, 26, 33] = 33
    lamp_red: Literal[13, 19, 23] = 13
    lamp_yellow: Literal[13, 19, 23] = 19
    lamp_green: Literal[13, 19, 23] = 23

    @model_validator(mode="after")
    def validate_unique_pins(self) -> "Esp1PinMapUpdate":
        if len({self.pump_nutrient_a, self.pump_nutrient_b, self.pump_ph_down}) != 3:
            raise ValueError("Ketiga pin GPIO pompa dosing (25, 26, 33) harus berbeda satu sama lain.")
        if len({self.lamp_red, self.lamp_yellow, self.lamp_green}) != 3:
            raise ValueError("Ketiga pin GPIO pilot lamp (13, 19, 23) harus berbeda satu sama lain.")
        return self


class TerminalExecRequest(BaseModel):
    command: str = Field(..., min_length=1, max_length=2000)
    cwd: Optional[str] = Field(default=None, max_length=512)
    timeout_s: int = Field(default=30, ge=2, le=120)


class PiWifiConnectRequest(BaseModel):
    ssid: str = Field(..., min_length=1, max_length=64)
    password: str = Field(default="", max_length=128)


class PiHotspotToggleRequest(BaseModel):
    enabled: bool


class BuzzerConfigUpdate(BaseModel):
    startup_melody: Literal["nokia", "mario", "chime", "silent"] = "nokia"
    alarm_buzzer_enabled: bool = True
    dosing_done_beep: bool = True


class BuzzerPreviewRequest(BaseModel):
    startup_melody: Optional[Literal["nokia", "mario", "chime", "silent"]] = None
    pattern: Optional[Literal["hotspot_on", "alarm_flow", "alarm_ph", "dosing_done", "beep", "alert"]] = None
