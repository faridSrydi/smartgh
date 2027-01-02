export interface QualityReading {
  timestamp?: string;
  ph: number | null;
  tds_1_ppm: number | null;
  tds_2_ppm: number | null;
  air_temp_c: number | null;
  air_humidity_rh: number | null;
  ph_sensor_ok: boolean;
  tds_1_sensor_ok: boolean;
  tds_2_sensor_ok: boolean;
  am2301_sensor_ok: boolean;
  is_simulation?: boolean;
}

export interface FlowReading {
  timestamp?: string;
  flow_l_min: number | null;
  volume_l: number | null;
  flow_sensor_ok: boolean;
  is_simulation?: boolean;
}

export interface PzemReading {
  timestamp?: string;
  voltage_v: number | null;
  current_a: number | null;
  power_w: number | null;
  energy_kwh: number | null;
  frequency_hz: number | null;
  power_factor: number | null;
  pzem_ok: boolean;
  is_simulation?: boolean;
}

export interface DeviceStatus {
  node_id: string;
  online: boolean;
  transport: string;
  uptime_s: number;
  rssi_dbm: number | null;
  firmware: string;
  last_seen: string;
  is_simulation: boolean;
}

export interface PumpState {
  pump_id: "nutrient_a" | "nutrient_b" | "ph_down";
  label: string;
  gpio: string;
  state: "idle" | "running" | "done" | "stopped" | "rejected" | "error";
  duration_ms: number;
  request_id: string | null;
  message: string;
  updated_at: string | null;
}

export interface StageScheduleItem {
  stage: "semai" | "adaptasi" | "vegetatif" | "pembesaran";
  days: number;
  ph_min: number;
  ph_max: number;
  tds_min: number;
  tds_max: number;
}

export interface GrowthCycleStageTimeline extends StageScheduleItem {
  start_day: number;
  end_day: number;
}

export interface GrowthCycleStatus {
  enabled: boolean;
  planted_at: string;
  current_day: number;
  total_days: number;
  days_remaining: number;
  progress_pct: number;
  harvest_date: string;
  ready_to_harvest: boolean;
  expected_stage: PlantProfile["stage"];
  expected_targets: {
    ph_min: number;
    ph_max: number;
    tds_min: number;
    tds_max: number;
  };
  stages: GrowthCycleStageTimeline[];
}

export interface PlantProfile {
  profile_id: string;
  zone_id: string;
  plant_name: string;
  variety: string;
  method: "DFT" | "NFT" | "DWC" | "Drip" | "Lainnya";
  stage: "semai" | "adaptasi" | "vegetatif" | "pembesaran";
  ph_min: number;
  ph_max: number;
  tds_min: number;
  tds_max: number;
  tds_scale: 500 | 700;
  tds_1_location: string;
  tds_2_location: string;
  mixing_wait_s: number;
  is_active: boolean;
  dosing_mode: "monitoring_only" | "manual" | "semi_auto" | "auto";
  auto_dosing_permitted: boolean;
  auto_cycle_enabled?: boolean;
  planted_at?: string | null;
  stage_schedule?: StageScheduleItem[];
  growth_cycle?: GrowthCycleStatus | null;
  notes: string;
  updated_at: string;
}

export interface InterlockCheck {
  key: string;
  label: string;
  ok: boolean;
}

export interface InterlockSummary {
  mode: string;
  mode_allows_manual: boolean;
  auto_dosing_permitted: boolean;
  all_interlocks_ok: boolean;
  running_pump: string | null;
  cooldown_remaining_s: number;
  usage: {
    activations_last_hour: number;
    daily_volume_ml: number;
    last_dose_timestamp: string | null;
  };
  checks: InterlockCheck[];
}

export interface SafetySettings {
  max_duration_ms: number;
  max_relay_per_hour: number;
  max_daily_volume_ml: number;
  cooldown_s: number;
  require_flow_interlock: boolean;
  require_cooldown: boolean;
  require_hourly_limit: boolean;
  bypass_all_interlocks: boolean;
  auto_nutrient_dose_ms: number;
  auto_ph_dose_ms: number;
  min_flow_l_min: number;
  tds_divergence_tolerance_ppm: number;
  simulation_enabled: boolean;
}

export interface DosingRecommendation {
  needed: boolean;
  action: "dose" | "manual_ph_up" | "none";
  pump_id: "nutrient_a" | "nutrient_b" | "ph_down" | null;
  duration_ms: number;
  estimated_volume_ml: number;
  reason: string;
  can_execute: boolean;
  blocked_reason: string | null;
}

export interface SystemSnapshot {
  mqtt_connected: boolean;
  is_simulation: boolean;
  simulation_enabled: boolean;
  simulation_scenario: string;
  quality: QualityReading | null;
  flow: FlowReading | null;
  pzem: PzemReading | null;
  quality_age_s: number | null;
  flow_age_s: number | null;
  pzem_age_s: number | null;
  devices: DeviceStatus[];
  pumps: PumpState[];
  active_profile: PlantProfile | null;
  interlocks: InterlockSummary;
  dosing_recommendation?: DosingRecommendation;
  settings: SafetySettings;
  unacked_alarm_count: number;
}

export interface SensorHistoryRow {
  id: number;
  timestamp: string;
  ph: number | null;
  tds_1_ppm: number | null;
  tds_2_ppm: number | null;
  air_temp_c: number | null;
  air_humidity_rh: number | null;
  flow_l_min: number | null;
  volume_l: number | null;
  is_simulation: number;
}

export interface PzemHistoryRow {
  id: number;
  timestamp: string;
  voltage_v: number | null;
  current_a: number | null;
  power_w: number | null;
  energy_kwh: number | null;
  frequency_hz: number | null;
  power_factor: number | null;
}

export interface DosingLogRow {
  id: number;
  timestamp: string;
  request_id: string;
  pump_id: string;
  action: string;
  mode: string;
  duration_ms: number;
  estimated_volume_ml: number;
  state: string;
  operator: string;
  reason: string;
  ph_before: number | null;
  ph_after: number | null;
  tds_1_before: number | null;
  tds_1_after: number | null;
  is_simulation: number;
}

export interface AlarmRow {
  id: number;
  timestamp: string;
  code: string;
  severity: "critical" | "warning" | "info";
  message: string;
  source: string;
  acknowledged: boolean;
  acknowledged_at: string | null;
  is_simulation: boolean;
}

export interface CalibrationRow {
  sensor_key: string;
  label: string;
  factor: number;
  offset: number;
  scale: 500 | 700 | null;
  unit: string;
  is_calibrated: boolean;
  calibrated_at: string | null;
  notes: string;
}

export interface ProfileHistoryRow {
  id: number;
  timestamp: string;
  profile_id: string;
  actor: string;
  action: string;
  before_json: string | null;
  after_json: string | null;
}

export interface OperatorNoteRow {
  id: number;
  timestamp: string;
  zone_id: string;
  profile_id: string;
  plant_stage: string;
  leaf_count: number | null;
  plant_height_cm: number | null;
  note: string;
}

export interface LcaFactors {
  electricity_tariff_idr_kwh: number;
  electricity_ef_kg_co2e_kwh: number;
  nutrient_a_price_idr_ml: number;
  nutrient_b_price_idr_ml: number;
  ph_down_price_idr_ml: number;
  nutrient_ef_kg_co2e_l: number;
  ph_down_ef_kg_co2e_l: number;
  water_price_idr_l: number;
  water_ef_kg_co2e_m3: number;
  gwp_target_kg_co2e_per_kg: number;
  energy_target_kwh_per_kg: number;
  water_target_m3_per_kg: number;
  reference_note: string;
  updated_at?: string;
}

export interface RawCultivationCycle {
  cycle_id: string;
  name: string;
  unit_name: string;
  phase_type: "before" | "after";
  profile_id: string;
  is_active: boolean;
  greenhouse_area_m2: number;
  cycle_duration_days: number;
  elapsed_days: number;
  harvest_yield_kg: number;
  harvest_price_per_kg: number;
  manual_energy_kwh: number;
  manual_water_l: number;
  manual_nutrient_a_ml: number;
  manual_nutrient_b_ml: number;
  manual_ph_down_ml: number;
  fixed_cost_idr: number;
  fixed_emission_kg_co2e: number;
  manual_gwp_check: number | null;
  notes: string;
}

export interface LcaFu2Metrics {
  area_m2: number;
  cycle_duration_days: number;
  cycles_per_year: number;
  gwp_kg_co2e_m2_year: number;
  energy_kwh_m2_year: number;
  water_m3_m2_year: number;
  yield_kg_m2_year: number;
}

export interface LcaTargetCompliance {
  gwp_target: number;
  energy_target: number;
  water_target: number;
  gwp_ok: boolean | null;
  energy_ok: boolean | null;
  water_ok: boolean | null;
  gwp_gap_pct: number | null;
  energy_gap_pct: number | null;
  water_gap_pct: number | null;
  overall_status: "memenuhi" | "melebihi" | "belum_panen";
}

export interface LcaSensitivity {
  gwp_change_if_elec_minus_10pct: number;
  gwp_change_if_nut_minus_10pct: number;
  gwp_change_if_yield_plus_10pct: number;
  energy_change_if_elec_minus_10pct: number;
  energy_change_if_yield_plus_10pct: number;
  top_lever: string;
}

export interface LcaProjection {
  elapsed_days: number;
  cycle_duration_days: number;
  remaining_days: number;
  progress_pct: number;
  method_label: string;
  projected_energy_kwh: number;
  projected_emission_kg_co2e: number;
  projected_gwp_fu: number;
  projected_energy_intensity_kwh_per_kg: number;
  projected_energy_cost_idr_per_kg: number;
  projected_eei_score: number;
  will_exceed_gwp_target: boolean;
  will_exceed_energy_target: boolean;
}

export interface LcaValidation {
  manual_gwp_check: number | null;
  dss_gwp_fu: number;
  deviation_pct: number | null;
  within_tolerance: boolean | null;
  strict_pass: boolean | null;
  status: "sangat_akurat" | "memenuhi" | "perlu_periksa" | "belum_diisi";
}

export interface LcaWhatIfResponse {
  cycle_id: string;
  cycle_name: string;
  adjustments: {
    energy_change_pct: number;
    nutrient_change_pct: number;
    water_change_pct: number;
    yield_change_pct: number;
  };
  baseline: {
    gwp_fu: number;
    energy_intensity_kwh_per_kg: number;
    water_intensity_m3_per_kg: number;
    energy_cost_idr_per_kg: number;
    total_cost_idr: number;
    total_emission_kg_co2e: number;
    eei_score: number;
    targets: LcaTargetCompliance;
  };
  scenario: {
    gwp_fu: number;
    energy_intensity_kwh_per_kg: number;
    water_intensity_m3_per_kg: number;
    energy_cost_idr_per_kg: number;
    total_cost_idr: number;
    total_emission_kg_co2e: number;
    eei_score: number;
    targets: LcaTargetCompliance;
  };
  deltas_pct: {
    gwp_fu: number | null;
    energy_intensity_kwh_per_kg: number | null;
    water_intensity_m3_per_kg: number | null;
    energy_cost_idr_per_kg: number | null;
    total_cost_idr: number | null;
    eei_score: number | null;
  };
}

export interface EvaluatedCycle {
  cycle_id: string;
  name: string;
  unit_name: string;
  phase_type: "before" | "after";
  is_active: boolean;
  includes_live_iot: boolean;
  notes: string;
  greenhouse_area_m2: number;
  cycle_duration_days: number;
  elapsed_days: number;
  harvest_yield_kg: number;
  harvest_price_per_kg: number;
  economic_value_idr: number;
  net_value_idr: number;
  total_cost_idr: number;
  total_nutrient_ml: number;
  total_nutrient_l: number;
  eei_score: number;
  eei_idr_per_kg_co2e: number;
  eei_yield_per_co2e: number;
  eei_category: string;
  gwp_fu: number;
  carbon_intensity_kg_co2e_per_kg: number;
  energy_intensity_kwh_per_kg: number;
  water_intensity_m3_per_kg: number;
  energy_cost_idr_per_kg: number;
  fu2: LcaFu2Metrics;
  targets: LcaTargetCompliance;
  sensitivity: LcaSensitivity;
  projection: LcaProjection;
  validation: LcaValidation;
  lci: {
    energy_kwh: number;
    water_l: number;
    water_m3: number;
    nutrient_a_ml: number;
    nutrient_b_ml: number;
    ph_down_ml: number;
  };
  cost_breakdown_idr: {
    electricity: number;
    nutrients: number;
    water: number;
    fixed: number;
  };
  emission_breakdown_kg_co2e: {
    electricity: number;
    nutrients: number;
    water: number;
    fixed: number;
    total: number;
  };
  bc_ratio: number;
}

export interface BeforeAfterMetric {
  key: string;
  label: string;
  before: number;
  after: number;
  delta_pct: number | null;
  better_when: "higher" | "lower";
}

export interface DssRecommendation {
  id: string;
  priority: "high" | "medium" | "low";
  category: string;
  title: string;
  action: string;
  impact: string;
}

export interface LcaDssSummary {
  research_title: string;
  active_cycle: EvaluatedCycle | null;
  cycles: EvaluatedCycle[];
  raw_cycles: RawCultivationCycle[];
  iot_totals: {
    iot_energy_kwh: number;
    iot_water_l: number;
    iot_nutrient_a_ml: number;
    iot_nutrient_b_ml: number;
    iot_ph_down_ml: number;
  };
  factors: LcaFactors;
  before_after: {
    before_cycle: string;
    after_cycle: string;
    metrics: BeforeAfterMetric[];
  } | null;
  recommendations: DssRecommendation[];
}

export interface SerialPortInfo {
  device: string;
  description: string;
  manufacturer: string;
  hwid: string;
  vid: string | null;
  pid: string | null;
  is_likely_esp32: boolean;
}

export interface FirmwareBinaryInfo {
  path: string;
  filename: string;
  size_bytes: number;
  flash_offset: "0x0" | "0x1000" | "0x10000";
  source: string;
  updated_at: string | null;
}

export interface FirmwareTargetInfo {
  id: "esp32_1_water_dosing" | "esp32_2_pzem_electric";
  name: string;
  description: string;
  board: string;
  binary: FirmwareBinaryInfo | null;
  ino_path: string;
}

export interface FirmwareJob {
  status: "idle" | "running" | "success" | "error" | "cancelled";
  action: string | null;
  target: string | null;
  port: string | null;
  progress: number;
  logs: string[];
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
}

export interface FirmwareStatusResponse {
  tools: {
    esptool_available: boolean;
    esptool_path: string | null;
    pio_available: boolean;
    pio_path: string | null;
    arduino_cli_available: boolean;
    arduino_cli_path: string | null;
  };
  targets: FirmwareTargetInfo[];
  ports: SerialPortInfo[];
  job: FirmwareJob;
}

export interface ManagedSerialPort extends SerialPortInfo {
  connected: boolean;
  node_id: string | null;
  rx_count: number;
}

export interface ConnectionStatusResponse {
  lan_ips: string[];
  ports: ManagedSerialPort[];
  connected_ports: {
    port: string;
    baud: number;
    node_id: string | null;
    rx_count: number;
    connected: boolean;
  }[];
  mqtt_connected: boolean;
  mqtt_port: number;
  devices: DeviceStatus[];
}

export interface GitVersionInfo {
  git_available: boolean;
  branch: string | null;
  commit: string | null;
  subject: string;
  committed_at: string | null;
}

export interface SystemUpdateCheckInfo {
  checked_at: string;
  branch: string;
  local_commit: string;
  remote_commit: string;
  behind_count: number;
  up_to_date: boolean;
  pending_commits: string[];
}

export interface SystemUpdateJob {
  status: "idle" | "running" | "success" | "error";
  step: string | null;
  progress: number;
  logs: string[];
  started_at: string | null;
  finished_at: string | null;
  old_commit: string | null;
  new_commit: string | null;
  will_restart: boolean;
  error: string | null;
}

export interface SystemUpdateStatusResponse {
  version: GitVersionInfo;
  last_check: SystemUpdateCheckInfo | null;
  job: SystemUpdateJob;
}

export interface Esp1PinMap {
  pump_nutrient_a: 25 | 26 | 33;
  pump_nutrient_b: 25 | 26 | 33;
  pump_ph_down: 25 | 26 | 33;
  lamp_red: 13 | 19 | 23;
  lamp_yellow: 13 | 19 | 23;
  lamp_green: 13 | 19 | 23;
}

export interface Esp1PinMapResponse {
  pin_map: Esp1PinMap;
  pump_options: (25 | 26 | 33)[];
  lamp_options: (13 | 19 | 23)[];
}

export type StartupMelodyId = "nokia" | "mario" | "chime" | "silent";

export interface BuzzerConfig {
  startup_melody: StartupMelodyId;
  alarm_buzzer_enabled: boolean;
  dosing_done_beep: boolean;
}

export interface BuzzerMelodyOption {
  id: StartupMelodyId;
  label: string;
  desc: string;
}

export interface BuzzerConfigResponse {
  config: BuzzerConfig;
  melodies: BuzzerMelodyOption[];
}

export interface TerminalInfoResponse {
  user: string;
  host: string;
  default_cwd: string;
  platform: string;
  is_linux: boolean;
}

export interface TerminalExecResponse {
  stdout: string;
  stderr: string;
  returncode: number;
  cwd: string;
  duration_ms: number;
}

export interface PiWifiNetwork {
  ssid: string;
  signal: number;
  security: string;
  in_use: boolean;
}

export interface PiWifiStatusResponse {
  available: boolean;
  mode: "wifi" | "hotspot" | "connecting" | "disconnected" | "unsupported";
  current_ssid: string | null;
  ip_address: string | null;
  saved_networks: { name: string; active: boolean }[];
  hotspot_ssid: string;
  hotspot_pass: string;
  hotspot_ip: string;
  note: string;
}
