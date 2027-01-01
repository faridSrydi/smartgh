import type {
  AlarmRow,
  BuzzerConfig,
  BuzzerConfigResponse,
  CalibrationRow,
  ConnectionStatusResponse,
  DosingLogRow,
  Esp1PinMap,
  Esp1PinMapResponse,
  FirmwareJob,
  FirmwareStatusResponse,
  LcaDssSummary,
  LcaFactors,
  LcaWhatIfResponse,
  OperatorNoteRow,
  PiWifiNetwork,
  PiWifiStatusResponse,
  PlantProfile,
  ProfileHistoryRow,
  PzemHistoryRow,
  RawCultivationCycle,
  SafetySettings,
  SensorHistoryRow,
  SerialPortInfo,
  SystemSnapshot,
  SystemUpdateJob,
  SystemUpdateStatusResponse,
  TerminalExecResponse,
  TerminalInfoResponse,
} from "./types";

const TOKEN_STORAGE_KEY = "smartgh_token";
export const HOTSPOT_DIRECT_URL = "http://10.42.0.1:8000";

export function isDirectLocalHost(): boolean {
  if (typeof window === "undefined") return false;
  const h = window.location.hostname;
  return h === "10.42.0.1" || h === "localhost" || h === "127.0.0.1" || h.endsWith(".local");
}

export class NetworkOfflineError extends Error {
  readonly isNetworkError = true;
  constructor(message?: string) {
    super(
      message ||
        "Tidak dapat terhubung ke server. Jika terhubung ke Hotspot SmartGreenhouse (tanpa internet), buka alamat lokal http://10.42.0.1:8000."
    );
    this.name = "NetworkOfflineError";
  }
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) localStorage.setItem(TOKEN_STORAGE_KEY, token);
    else localStorage.removeItem(TOKEN_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options?.headers as Record<string, string> | undefined),
  };
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }

  let res: Response;
  try {
    res = await fetch(url, {
      credentials: "same-origin",
      ...options,
      headers,
    });
  } catch {
    throw new NetworkOfflineError();
  }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith("/api/auth/")) {
      setStoredToken(null);
      window.dispatchEvent(new Event("smartgh:unauthorized"));
    }
    let detail = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      detail = err.detail || JSON.stringify(err);
    } catch {
      // keep default detail
    }
    throw new Error(detail);
  }
  return res.json();
}

export const api = {
  // Authentication
  authMe: async () => {
    const res = await request<{ authenticated: boolean; username: string | null; token?: string | null }>(
      "/api/auth/me"
    );
    if (res.authenticated && res.token) {
      setStoredToken(res.token);
    } else if (!res.authenticated) {
      setStoredToken(null);
    }
    return res;
  },
  login: async (username: string, password: string) => {
    const res = await request<{ authenticated: boolean; username: string; token: string }>(
      "/api/auth/login",
      { method: "POST", body: JSON.stringify({ username, password }) }
    );
    setStoredToken(res.token);
    return res;
  },
  logout: async () => {
    try {
      await request<{ authenticated: boolean }>("/api/auth/logout", { method: "POST" });
    } finally {
      setStoredToken(null);
    }
  },
  resetDatabase: () =>
    request<{ cleared: boolean; deleted: Record<string, number> }>("/api/system/reset-db", {
      method: "POST",
    }),
  getSystemUpdateStatus: () =>
    request<SystemUpdateStatusResponse>("/api/system/update/status"),
  checkSystemUpdate: () =>
    request<SystemUpdateStatusResponse>("/api/system/update/check", {
      method: "POST",
    }),
  runSystemUpdate: () =>
    request<SystemUpdateJob>("/api/system/update/run", {
      method: "POST",
    }),
  getTerminalInfo: () =>
    request<TerminalInfoResponse>("/api/system/terminal/info"),
  execTerminalCommand: (payload: { command: string; cwd?: string | null; timeout_s?: number }) =>
    request<TerminalExecResponse>("/api/system/terminal/exec", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getPiWifiStatus: () => request<PiWifiStatusResponse>("/api/system/wifi/status"),
  scanPiWifi: () =>
    request<{ networks: PiWifiNetwork[] }>("/api/system/wifi/scan", { method: "POST" }),
  connectPiWifi: (ssid: string, password: string) =>
    request<{ connected: boolean; ssid: string; status: PiWifiStatusResponse }>(
      "/api/system/wifi/connect",
      { method: "POST", body: JSON.stringify({ ssid, password }) }
    ),
  togglePiHotspot: (enabled: boolean) =>
    request<{ hotspot_enabled: boolean; status: PiWifiStatusResponse }>(
      "/api/system/wifi/hotspot",
      { method: "POST", body: JSON.stringify({ enabled }) }
    ),
  forgetPiWifi: (name: string) =>
    request<{ deleted: boolean; name: string; status: PiWifiStatusResponse }>(
      `/api/system/wifi/saved/${encodeURIComponent(name)}`,
      { method: "DELETE" }
    ),

  getSnapshot: () => request<SystemSnapshot>("/api/snapshot"),
  getSensorHistory: (limit = 80) =>
    request<{ items: SensorHistoryRow[] }>(`/api/history/sensors?limit=${limit}`),
  getPzemHistory: (limit = 80) =>
    request<{ items: PzemHistoryRow[] }>(`/api/history/pzem?limit=${limit}`),

  // Dosing
  getDosingLogs: (limit = 50) =>
    request<{ items: DosingLogRow[] }>(`/api/dosing/logs?limit=${limit}`),
  manualDose: (payload: {
    pump_id: "nutrient_a" | "nutrient_b" | "ph_down";
    duration_ms: number;
    operator?: string;
    reason?: string;
  }) =>
    request<{
      accepted: boolean;
      request_id: string;
      estimated_volume_ml: number;
      confirmed_by_device?: boolean;
      device_state?: string;
      device_message?: string;
    }>(
      "/api/dosing/manual",
      { method: "POST", body: JSON.stringify(payload) }
    ),
  stopAll: () =>
    request<{ stopped: boolean; request_id: string }>("/api/dosing/stop-all", {
      method: "POST",
    }),
  approveRecommendation: () =>
    request<{
      accepted: boolean;
      request_id: string;
      pump_id: string;
      duration_ms: number;
      estimated_volume_ml: number;
      reason: string;
      confirmed_by_device?: boolean;
      device_state?: string;
      device_message?: string;
    }>(
      "/api/dosing/approve-recommendation",
      { method: "POST" }
    ),
  setDosingMode: (mode: PlantProfile["dosing_mode"]) =>
    request<PlantProfile>("/api/dosing/mode", {
      method: "PUT",
      body: JSON.stringify({ mode }),
    }),
  setAutoPermission: (permitted: boolean) =>
    request<PlantProfile>("/api/dosing/auto-permission", {
      method: "PUT",
      body: JSON.stringify({ permitted }),
    }),

  // Profiles
  listProfiles: () => request<{ items: PlantProfile[] }>("/api/profiles"),
  createProfile: (payload: Partial<PlantProfile>) =>
    request<PlantProfile>("/api/profiles", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateProfile: (profileId: string, payload: Partial<PlantProfile>) =>
    request<PlantProfile>(`/api/profiles/${profileId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  activateProfile: (profileId: string) =>
    request<PlantProfile>(`/api/profiles/${profileId}/activate`, {
      method: "POST",
    }),
  deleteProfile: (profileId: string) =>
    request<{ deleted: boolean; profile_id: string }>(`/api/profiles/${profileId}`, {
      method: "DELETE",
    }),
  getProfileHistory: () =>
    request<{ items: ProfileHistoryRow[] }>("/api/profiles/history"),

  // Calibrations & Settings
  listCalibrations: () => request<{ items: CalibrationRow[] }>("/api/calibrations"),
  updateCalibration: (
    sensorKey: string,
    payload: {
      factor: number;
      offset: number;
      scale?: 500 | 700 | null;
      is_calibrated: boolean;
      notes: string;
    }
  ) =>
    request<CalibrationRow>(`/api/calibrations/${sensorKey}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  updateSettings: (payload: Partial<SafetySettings>) =>
    request<SafetySettings>("/api/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),

  // Alarms
  listAlarms: (limit = 100) =>
    request<{ items: AlarmRow[] }>(`/api/alarms?limit=${limit}`),
  ackAlarm: (id: number) =>
    request<{ acknowledged: boolean }>(`/api/alarms/${id}/ack`, { method: "POST" }),
  ackAllAlarms: () =>
    request<{ acknowledged_count: number }>("/api/alarms/ack-all", { method: "POST" }),

  // Simulation
  controlSimulation: (enabled: boolean, scenario: string) =>
    request<{ enabled: boolean; scenario: string }>("/api/simulation", {
      method: "POST",
      body: JSON.stringify({ enabled, scenario }),
    }),

  // Operator Notes
  listNotes: () => request<{ items: OperatorNoteRow[] }>("/api/notes"),
  createNote: (payload: {
    leaf_count?: number | null;
    plant_height_cm?: number | null;
    note: string;
  }) =>
    request<OperatorNoteRow>("/api/notes", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // LCA, Eco-Efficiency Index (EEI) & DSS
  getLcaSummary: () => request<LcaDssSummary>("/api/lca/summary"),
  updateLcaFactors: (payload: Partial<LcaFactors>) =>
    request<LcaFactors>("/api/lca/factors", {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  createCycle: (payload: Partial<RawCultivationCycle>) =>
    request<RawCultivationCycle>("/api/lca/cycles", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  updateCycle: (cycleId: string, payload: Partial<RawCultivationCycle>) =>
    request<RawCultivationCycle>(`/api/lca/cycles/${cycleId}`, {
      method: "PUT",
      body: JSON.stringify(payload),
    }),
  activateCycle: (cycleId: string) =>
    request<RawCultivationCycle>(`/api/lca/cycles/${cycleId}/activate`, {
      method: "POST",
    }),
  runLcaWhatIf: (payload: {
    cycle_id?: string | null;
    energy_change_pct: number;
    nutrient_change_pct: number;
    water_change_pct: number;
    yield_change_pct: number;
  }) =>
    request<LcaWhatIfResponse>("/api/lca/what-if", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // Web ESP32 Firmware Flasher
  getFirmwareStatus: () => request<FirmwareStatusResponse>("/api/firmware/status"),
  getSerialPorts: () => request<{ ports: SerialPortInfo[] }>("/api/firmware/ports"),
  getFirmwareJob: () => request<FirmwareJob>("/api/firmware/job"),
  probeEsp32Port: (port: string) =>
    request<FirmwareJob>("/api/firmware/probe", {
      method: "POST",
      body: JSON.stringify({ port }),
    }),
  flashFirmware: (payload: {
    target: "esp32_1_water_dosing" | "esp32_2_pzem_electric";
    port: string;
    baud: 115200 | 230400 | 460800 | 921600;
    mode?: "auto" | "bin" | "pio" | "arduino_cli";
    flash_offset?: "0x0" | "0x1000" | "0x10000";
  }) =>
    request<FirmwareJob>("/api/firmware/flash", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  cancelFirmwareJob: () =>
    request<FirmwareJob>("/api/firmware/cancel", { method: "POST" }),
  uploadFirmwareBin: async (
    target: "esp32_1_water_dosing" | "esp32_2_pzem_electric",
    file: File,
    flashOffset: "0x0" | "0x10000"
  ) => {
    const token = getStoredToken();
    const res = await fetch(
      `/api/firmware/upload/${target}?filename=${encodeURIComponent(file.name)}&flash_offset=${encodeURIComponent(flashOffset)}`,
      {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/octet-stream",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: file,
      }
    );
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const err = await res.json();
        detail = err.detail || JSON.stringify(err);
      } catch {
        // fallback
      }
      throw new Error(detail);
    }
    return res.json();
  },

  // Koneksi USB Serial & Wi-Fi MQTT Manager
  getConnectionsStatus: () => request<ConnectionStatusResponse>("/api/connections/status"),
  connectUsbPort: (port: string, baud = 115200) =>
    request<{ port: string; connected: boolean; node_id?: string | null; rx_count?: number }>(
      "/api/connections/usb/connect",
      {
        method: "POST",
        body: JSON.stringify({ port, baud }),
      }
    ),
  disconnectUsbPort: (port: string) =>
    request<{ disconnected: boolean; port: string }>("/api/connections/usb/disconnect", {
      method: "POST",
      body: JSON.stringify({ port }),
    }),
  pushEspConfig: (payload: {
    mode: "usb" | "wifi" | "auto";
    wifi_ssid: string;
    wifi_pass: string;
    mqtt_host: string;
    mqtt_port: number;
    port?: string | null;
    target_node?: "esp32_1" | "esp32_2" | null;
  }) =>
    request<{ sent: boolean; via: string; ack: Record<string, unknown> | null; note?: string }>(
      "/api/connections/esp-config",
      {
        method: "POST",
        body: JSON.stringify(payload),
      }
    ),
  getEsp1Pins: () => request<Esp1PinMapResponse>("/api/connections/esp1-pins"),
  saveEsp1Pins: (pinMap: Esp1PinMap) =>
    request<{
      pin_map: Esp1PinMap;
      sent: boolean;
      via: string;
      ack: Record<string, unknown> | null;
      note?: string;
    }>("/api/connections/esp1-pins", {
      method: "PUT",
      body: JSON.stringify(pinMap),
    }),
  testEsp1Lamps: () =>
    request<{
      sent: boolean;
      via: string;
      ack: Record<string, unknown> | null;
      note?: string;
    }>("/api/connections/esp1-pins/test-lamps", {
      method: "POST",
    }),
  getEsp1Buzzer: () => request<BuzzerConfigResponse>("/api/connections/esp1-buzzer"),
  saveEsp1Buzzer: (cfg: BuzzerConfig) =>
    request<{ config: BuzzerConfig; sent: boolean; via: string }>(
      "/api/connections/esp1-buzzer",
      {
        method: "PUT",
        body: JSON.stringify(cfg),
      }
    ),
  testEsp1Buzzer: (payload: {
    startup_melody?: BuzzerConfig["startup_melody"];
    pattern?: "hotspot_on" | "alarm_flow" | "alarm_ph" | "dosing_done" | "beep" | "alert";
  }) =>
    request<{ sent: boolean; via: string }>("/api/connections/esp1-buzzer/test", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
};

export function formatTimeShort(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatDateTime(iso?: string | null): string {
  if (!iso) return "-";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("id-ID", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}
