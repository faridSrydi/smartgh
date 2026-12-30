/**
 * ESP32 #1 — Water Quality, Flow, Dosing Controller & LCD I2C 16x2
 * - Sensors: pH (GPIO34), TDS 1 (GPIO35), TDS 2 (GPIO32), AM2301 (GPIO27), YF-S201 (GPIO14)
 * - Display: LCD I2C 16x2 4-pin (SDA GPIO21, SCL GPIO22, auto-detect 0x27 / 0x3F)
 * - Actuators: 3x Relay Dosing Pumps (GPIO25 Nutrisi A, GPIO26 Nutrisi B, GPIO33 pH Down)
 * - Dual Transport: USB Serial NDJSON (default) & Wi-Fi MQTT
 * - Local Fail-Safe: Relay forced OFF before pinMode OUTPUT, local timeout, WDT, flow interlock
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <LiquidCrystal_I2C.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_task_wdt.h>
#include "config.h"

DHT am2301(PIN_AM2301_DATA, DHT21);
WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);
LiquidCrystal_I2C* g_lcd = nullptr;
bool g_lcdReady = false;

// Flow pulse counter (ISR)
volatile uint32_t g_flowPulses = 0;
float g_totalVolumeL = 0.0f;
float g_lastFlowLMin = 0.0f;
bool g_lastSensorsOk = false;

// Cached latest readings for LCD display & EMA smoothing
float g_lastPh = 0.0f;
float g_lastTds1 = 0.0f;
float g_lastTds2 = 0.0f;
bool g_emaReady = false;
float g_emaPhV = 0.0f;
float g_emaTds1V = 0.0f;
float g_emaTds2V = 0.0f;
float g_lastAirTemp = NAN;
float g_lastAirHum = NAN;
bool g_lastPhOk = false;
bool g_lastTds1Ok = false;
bool g_lastTds2Ok = false;
bool g_lastAmOk = false;

// Active pump tracking (local hard timeout)
struct ActivePump {
  bool running = false;
  String pumpId;
  String requestId;
  uint8_t pin = 0;
  uint32_t startMs = 0;
  uint32_t durationMs = 0;
};
ActivePump g_activePump;

// Hourly relay activation ring buffer
uint32_t g_activationTimestamps[MAX_ACTIVATIONS_PER_HOUR];
int g_activationCount = 0;

uint32_t g_lastTelemetryMs = 0;
uint32_t g_lastStatusMs = 0;
uint32_t g_lastFlowCalcMs = 0;
uint32_t g_lastLcdUpdateMs = 0;
uint32_t g_lastLcdRotateMs = 0;
uint8_t g_lcdPage = 0;
String g_serialBuf;

void IRAM_ATTR onFlowPulse() {
  g_flowPulses++;
}

void setPilotLamps(bool red, bool yellow, bool green) {
  digitalWrite(PIN_LAMP_RED, red ? HIGH : LOW);
  digitalWrite(PIN_LAMP_YELLOW, yellow ? HIGH : LOW);
  digitalWrite(PIN_LAMP_GREEN, green ? HIGH : LOW);
}

void setPilotLampForPump(const String& pumpId) {
  setPilotLamps(
    pumpId == "ph_down",     // Merah  = pH Down
    pumpId == "nutrient_a",  // Kuning = Nutrisi A
    pumpId == "nutrient_b"   // Hijau  = Nutrisi B
  );
}

void forceAllRelaysOff() {
  digitalWrite(PIN_RELAY_NUTRIENT_A, RELAY_OFF_LEVEL);
  digitalWrite(PIN_RELAY_NUTRIENT_B, RELAY_OFF_LEVEL);
  digitalWrite(PIN_RELAY_PH_DOWN, RELAY_OFF_LEVEL);
  setPilotLamps(false, false, false);
}

// ================= BUZZER PASIF (NPN + R 1k) =================
void buzzerSilence() {
  noTone(PIN_BUZZER);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW); // Pastikan transistor NPN OFF total saat idle
}

void playToneNote(uint16_t freqHz, uint16_t durationMs, uint16_t gapMs = 25) {
#if BUZZER_ENABLED
  if (freqHz > 0) {
    tone(PIN_BUZZER, freqHz);
    delay(durationMs);
    noTone(PIN_BUZZER);
  } else {
    delay(durationMs);
  }
  if (gapMs > 0) delay(gapMs);
#endif
}

// Melodi startup: Nada Dering Klasik HP Nokia + Pilot Lamp Merah->Kuning->Hijau menyala bergantian
void playStartupMelody() {
  const uint16_t notes[] = { 1319, 1175, 740, 831, 1109, 988, 587, 659, 988, 880, 554, 659, 880 };
  const uint16_t durs[]  = {  125,  125, 250, 250,  125, 125, 250, 250, 125, 125, 250, 250, 520 };
  const size_t count = sizeof(notes) / sizeof(notes[0]);
  for (size_t i = 0; i < count; i++) {
    if (i == count - 1) {
      setPilotLamps(true, true, true);
    } else {
      uint8_t step = i % 3;
      setPilotLamps(step == 0, step == 1, step == 2);
    }
    playToneNote(notes[i], durs[i], 15);
  }
  buzzerSilence();
  setPilotLamps(false, false, false);
}

void playDosingBeep() {
#if BUZZER_ENABLED
  playToneNote(880, 55, 15);
  playToneNote(1175, 70, 0);
  buzzerSilence();
#endif
}

void playStopAllBeep() {
#if BUZZER_ENABLED
  playToneNote(988, 90, 20);
  playToneNote(523, 160, 0);
  buzzerSilence();
#endif
}

int getPumpPin(const String& pumpId) {
  if (pumpId == "nutrient_a") return PIN_RELAY_NUTRIENT_A;
  if (pumpId == "nutrient_b") return PIN_RELAY_NUTRIENT_B;
  if (pumpId == "ph_down") return PIN_RELAY_PH_DOWN;
  return -1;
}

const char* getPumpShortLabel(const String& pumpId) {
  if (pumpId == "nutrient_a") return "NUT A";
  if (pumpId == "nutrient_b") return "NUT B";
  if (pumpId == "ph_down") return "pH DN";
  return "POMPA";
}

bool probeI2cAddr(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

void lcdPrintRow(uint8_t row, const char* text) {
  if (!g_lcdReady || !g_lcd) return;
  char padded[LCD_COLS + 1];
  snprintf(padded, sizeof(padded), "%-16.16s", text);
  g_lcd->setCursor(0, row);
  g_lcd->print(padded);
}

void initLcd() {
  Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
  uint8_t addr = 0;
  if (probeI2cAddr(LCD_I2C_ADDR)) {
    addr = LCD_I2C_ADDR;
  } else if (probeI2cAddr(LCD_I2C_ALT_ADDR)) {
    addr = LCD_I2C_ALT_ADDR;
  }
  if (addr == 0) {
    g_lcdReady = false;
    return;
  }
  g_lcd = new LiquidCrystal_I2C(addr, LCD_COLS, LCD_ROWS);
  g_lcd->init();
  g_lcd->backlight();
  g_lcdReady = true;
  lcdPrintRow(0, "SMART GREENHOUSE");
  lcdPrintRow(1, "ESP32 #1 READY  ");
}

void updateLcdDisplay(uint32_t nowMs) {
  if (!g_lcdReady) return;
  if (nowMs - g_lastLcdUpdateMs < 500UL) return;
  g_lastLcdUpdateMs = nowMs;

  char line0[20];
  char line1[20];

  // Prioritas 1: Tampilkan status langsung saat pompa dosing sedang berjalan
  if (g_activePump.running) {
    uint32_t elapsed = nowMs - g_activePump.startMs;
    uint32_t remMs = (g_activePump.durationMs > elapsed) ? (g_activePump.durationMs - elapsed) : 0;
    snprintf(line0, sizeof(line0), "DOSING: %s", getPumpShortLabel(g_activePump.pumpId));
    snprintf(line1, sizeof(line1), "Sisa:%3.1fs  [ON]", remMs / 1000.0f);
    lcdPrintRow(0, line0);
    lcdPrintRow(1, line1);
    return;
  }

  // Rotasi 2 halaman setiap LCD_ROTATE_MS (3 detik)
  if (nowMs - g_lastLcdRotateMs >= LCD_ROTATE_MS) {
    g_lastLcdRotateMs = nowMs;
    g_lcdPage = (g_lcdPage + 1) % 2;
  }

  if (g_lcdPage == 0) {
    // Halaman 1: pH, Flow, TDS 1, TDS 2
    char phStr[8];
    if (g_lastPhOk) snprintf(phStr, sizeof(phStr), "%.2f", g_lastPh);
    else snprintf(phStr, sizeof(phStr), "ERR");

    char flowStr[8];
    if (g_lastFlowLMin < MIN_FLOW_L_MIN) snprintf(flowStr, sizeof(flowStr), "0.0");
    else snprintf(flowStr, sizeof(flowStr), "%.1f", g_lastFlowLMin);

    snprintf(line0, sizeof(line0), "pH:%-4s F:%sL", phStr, flowStr);

    char t1Str[6];
    char t2Str[6];
    if (g_lastTds1Ok) snprintf(t1Str, sizeof(t1Str), "%.0f", g_lastTds1);
    else snprintf(t1Str, sizeof(t1Str), "ERR");
    if (g_lastTds2Ok) snprintf(t2Str, sizeof(t2Str), "%.0f", g_lastTds2);
    else snprintf(t2Str, sizeof(t2Str), "ERR");

    snprintf(line1, sizeof(line1), "T1:%-4s T2:%-4s", t1Str, t2Str);
  } else {
    // Halaman 2: Suhu/Kelembapan Udara (AM2301) & Link/Status
    if (g_lastAmOk) {
      snprintf(line0, sizeof(line0), "Air:%4.1fC %2.0f%%RH", g_lastAirTemp, g_lastAirHum);
    } else {
      snprintf(line0, sizeof(line0), "AM2301: ERR     ");
    }

    const char* linkStr = "USB";
#if TRANSPORT_MODE == TRANSPORT_WIFI
    linkStr = mqttClient.connected() ? "WIFI" : "NO-W";
#elif TRANSPORT_MODE == TRANSPORT_AUTO
    linkStr = mqttClient.connected() ? "U+WF" : "USB";
#endif
    const char* flowWarn = (g_lastFlowLMin < MIN_FLOW_L_MIN) ? "NOFLOW" : "IDLE  ";
    snprintf(line1, sizeof(line1), "LN:%-4s %s", linkStr, flowWarn);
  }

  lcdPrintRow(0, line0);
  lcdPrintRow(1, line1);
}

float readAdcVoltage(uint8_t pin) {
  const int N = 41;
  uint32_t buf[N];
  for (int i = 0; i < N; i++) {
    buf[i] = analogReadMilliVolts(pin);
    delay(1);
  }
  for (int i = 1; i < N; i++) {
    uint32_t key = buf[i];
    int j = i - 1;
    while (j >= 0 && buf[j] > key) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }
  uint32_t sumMv = 0;
  for (int i = 10; i < N - 10; i++) {
    sumMv += buf[i];
  }
  return ((float)sumMv / (float)(N - 20)) / 1000.0f;
}

float voltageToTdsPpm(float v, float factor) {
  // Abaikan batas bawah (dead-zone ~142 mV) ADC1 ESP32 agar kering/tidak terpasang terbaca 0 ppm
  if (v <= 0.16f) return 0.0f;
  float tds = (133.42f * v * v * v - 255.86f * v * v + 857.39f * v) * 0.5f * factor;
  return tds < 0.0f ? 0.0f : tds;
}

void emitMessage(const char* topic, JsonDocument& payloadDoc) {
#if (TRANSPORT_MODE == TRANSPORT_USB) || (TRANSPORT_MODE == TRANSPORT_AUTO)
  {
    JsonDocument wrapper;
    wrapper["node_id"] = NODE_ID;
    wrapper["topic"] = topic;
    wrapper["payload"] = payloadDoc.as<JsonVariant>();
    serializeJson(wrapper, Serial);
    Serial.println();
  }
#endif

#if (TRANSPORT_MODE == TRANSPORT_WIFI) || (TRANSPORT_MODE == TRANSPORT_AUTO)
  if (mqttClient.connected()) {
    String out;
    serializeJson(payloadDoc, out);
    mqttClient.publish(topic, out.c_str());
  }
#endif
}

void publishDosingStatus(
    const String& pumpId,
    const char* state,
    uint32_t durationMs,
    const String& requestId,
    const char* message) {
  JsonDocument doc;
  doc["pump_id"] = pumpId;
  doc["state"] = state;
  doc["duration_ms"] = durationMs;
  doc["request_id"] = requestId;
  doc["message"] = message;
  doc["is_simulation"] = false;
  emitMessage("water/esp32_1/dosing/status", doc);
}

int countActivationsLastHour(uint32_t nowMs) {
  int cnt = 0;
  for (int i = 0; i < g_activationCount; i++) {
    if (nowMs - g_activationTimestamps[i] <= 3600000UL) {
      cnt++;
    }
  }
  return cnt;
}

void recordActivation(uint32_t nowMs) {
  if (g_activationCount < MAX_ACTIVATIONS_PER_HOUR) {
    g_activationTimestamps[g_activationCount++] = nowMs;
  } else {
    for (int i = 1; i < MAX_ACTIVATIONS_PER_HOUR; i++) {
      g_activationTimestamps[i - 1] = g_activationTimestamps[i];
    }
    g_activationTimestamps[MAX_ACTIVATIONS_PER_HOUR - 1] = nowMs;
  }
}

void stopActivePump(const char* finalState, const char* msg) {
  forceAllRelaysOff();
  if (g_activePump.running) {
    String pid = g_activePump.pumpId;
    String reqId = g_activePump.requestId;
    uint32_t elapsed = millis() - g_activePump.startMs;
    g_activePump.running = false;
    publishDosingStatus(pid, finalState, elapsed, reqId, msg);
  }
}

void handleDosingCommand(JsonVariantConst payload) {
  String action = payload["action"] | "";
  String pumpId = payload["pump_id"] | "";
  String requestId = payload["request_id"] | "unknown";
  uint32_t durationMs = payload["duration_ms"] | 0;

  if (action == "stop_all") {
    forceAllRelaysOff();
    g_activePump.running = false;
    lcdPrintRow(0, "STOP ALL AKTIF! ");
    lcdPrintRow(1, "SEMUA POMPA OFF ");
    playStopAllBeep();
    publishDosingStatus("all", "stopped", 0, requestId, "STOP ALL executed locally");
    return;
  }

  if (action != "dose") {
    publishDosingStatus(pumpId, "rejected", 0, requestId, "Unknown action");
    return;
  }

  int pin = getPumpPin(pumpId);
  if (pin < 0) {
    publishDosingStatus(pumpId, "rejected", 0, requestId, "Unregistered pump_id");
    return;
  }

  if (g_activePump.running) {
    publishDosingStatus(pumpId, "rejected", 0, requestId, "Another pump is active");
    return;
  }

  if (durationMs < MIN_RELAY_DURATION_MS || durationMs > MAX_LOCAL_DURATION_MS) {
    publishDosingStatus(pumpId, "rejected", durationMs, requestId, "Duration out of local relay bounds");
    return;
  }

  bool ignoreSensors = payload["ignore_sensors"] | false;
  if (!ignoreSensors && !g_lastSensorsOk) {
    publishDosingStatus(pumpId, "rejected", durationMs, requestId, "Local sensor check failed");
    return;
  }

  bool ignoreFlow = payload["ignore_flow"] | false;
  if (REQUIRE_FLOW_INTERLOCK && !ignoreFlow && g_lastFlowLMin < MIN_FLOW_L_MIN) {
    publishDosingStatus(pumpId, "rejected", durationMs, requestId, "Local flow interlock failed");
    return;
  }

  uint32_t nowMs = millis();
  bool ignoreHourly = payload["ignore_hourly_limit"] | false;
  if (!ignoreHourly && countActivationsLastHour(nowMs) >= MAX_ACTIVATIONS_PER_HOUR) {
    publishDosingStatus(pumpId, "rejected", durationMs, requestId, "Local hourly relay limit reached");
    return;
  }

  forceAllRelaysOff();
  digitalWrite(pin, RELAY_ON_LEVEL);
  setPilotLampForPump(pumpId);
  playDosingBeep();
  g_activePump.running = true;
  g_activePump.pumpId = pumpId;
  g_activePump.requestId = requestId;
  g_activePump.pin = (uint8_t)pin;
  g_activePump.startMs = nowMs;
  g_activePump.durationMs = durationMs;
  recordActivation(nowMs);

  publishDosingStatus(pumpId, "running", durationMs, requestId, "Relay ON (local timeout armed)");
}

void pollSerialCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\n') {
      g_serialBuf.trim();
      if (g_serialBuf.startsWith("{")) {
        JsonDocument doc;
        if (deserializeJson(doc, g_serialBuf) == DeserializationError::Ok) {
          const char* topic = doc["topic"] | "";
          if (strcmp(topic, "water/esp32_1/dosing/command") == 0) {
            handleDosingCommand(doc["payload"]);
          }
        }
      }
      g_serialBuf = "";
    } else if (g_serialBuf.length() < 512) {
      g_serialBuf += c;
    }
  }
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  if (strcmp(topic, "water/esp32_1/dosing/command") != 0) return;
  JsonDocument doc;
  if (deserializeJson(doc, payload, length) == DeserializationError::Ok) {
    handleDosingCommand(doc.as<JsonVariantConst>());
  }
}

void ensureWifiMqtt() {
#if (TRANSPORT_MODE == TRANSPORT_WIFI) || (TRANSPORT_MODE == TRANSPORT_AUTO)
  if (WiFi.status() != WL_CONNECTED) {
    static uint32_t lastWifiTry = 0;
    if (millis() - lastWifiTry > 10000UL) {
      lastWifiTry = millis();
      WiFi.begin(WIFI_SSID, WIFI_PASS);
    }
    return;
  }
  if (!mqttClient.connected()) {
    static uint32_t lastMqttTry = 0;
    if (millis() - lastMqttTry > 5000UL) {
      lastMqttTry = millis();
      const char* lwt = "{\"node_id\":\"esp32_1\",\"online\":false,\"transport\":\"wifi\"}";
      if (mqttClient.connect("esp32_1_water", nullptr, nullptr, "water/esp32_1/status", 1, true, lwt)) {
        mqttClient.subscribe("water/esp32_1/dosing/command", 1);
      }
    }
  }
  mqttClient.loop();
#endif
}

void publishStatus() {
  JsonDocument doc;
  doc["node_id"] = NODE_ID;
  doc["online"] = true;
#if TRANSPORT_MODE == TRANSPORT_WIFI
  doc["transport"] = "wifi";
#elif TRANSPORT_MODE == TRANSPORT_AUTO
  doc["transport"] = mqttClient.connected() ? "usb+wifi" : "usb";
#else
  doc["transport"] = "usb";
#endif
  doc["uptime_s"] = millis() / 1000UL;
  if (WiFi.status() == WL_CONNECTED) {
    doc["rssi_dbm"] = WiFi.RSSI();
  }
  doc["firmware"] = FIRMWARE_VERSION;
  doc["lcd_ready"] = g_lcdReady;
  doc["is_simulation"] = false;
  emitMessage("water/esp32_1/status", doc);
}

void readAndPublishTelemetry() {
  float rawPhV = readAdcVoltage(PIN_PH_ADC);
  float rawTds1V = readAdcVoltage(PIN_TDS1_ADC);
  float rawTds2V = readAdcVoltage(PIN_TDS2_ADC);

  const float alpha = 0.30f;
  if (!g_emaReady) {
    g_emaPhV = rawPhV;
    g_emaTds1V = rawTds1V;
    g_emaTds2V = rawTds2V;
    g_emaReady = true;
  } else {
    g_emaPhV = alpha * rawPhV + (1.0f - alpha) * g_emaPhV;
    g_emaTds1V = alpha * rawTds1V + (1.0f - alpha) * g_emaTds1V;
    g_emaTds2V = alpha * rawTds2V + (1.0f - alpha) * g_emaTds2V;
  }

  float phV = g_emaPhV;
  float tds1V = g_emaTds1V;
  float tds2V = g_emaTds2V;

  float phVal = PH_SLOPE * phV + PH_INTERCEPT;
  bool phOk = (phVal >= 0.0f && phVal <= 14.0f);
  float tds1Ppm = voltageToTdsPpm(tds1V, TDS1_FACTOR);
  float tds2Ppm = voltageToTdsPpm(tds2V, TDS2_FACTOR);
  bool tds1Ok = (tds1V >= 0.0f && tds1V <= 3.25f);
  bool tds2Ok = (tds2V >= 0.0f && tds2V <= 3.25f);

  float airTemp = am2301.readTemperature();
  float airHum = am2301.readHumidity();
  bool amOk = !isnan(airTemp) && !isnan(airHum);

  g_lastPh = phVal;
  g_lastTds1 = tds1Ppm;
  g_lastTds2 = tds2Ppm;
  g_lastAirTemp = airTemp;
  g_lastAirHum = airHum;
  g_lastPhOk = phOk;
  g_lastTds1Ok = tds1Ok;
  g_lastTds2Ok = tds2Ok;
  g_lastAmOk = amOk;
  g_lastSensorsOk = phOk && tds1Ok && tds2Ok;

  JsonDocument qDoc;
  qDoc["ph"] = roundf(phVal * 100.0f) / 100.0f;
  qDoc["tds_1_ppm"] = roundf(tds1Ppm * 10.0f) / 10.0f;
  qDoc["tds_2_ppm"] = roundf(tds2Ppm * 10.0f) / 10.0f;
  if (amOk) {
    qDoc["air_temp_c"] = roundf(airTemp * 10.0f) / 10.0f;
    qDoc["air_humidity_rh"] = roundf(airHum * 10.0f) / 10.0f;
  }
  qDoc["ph_raw_v"] = roundf(phV * 1000.0f) / 1000.0f;
  qDoc["tds_1_raw_v"] = roundf(tds1V * 1000.0f) / 1000.0f;
  qDoc["tds_2_raw_v"] = roundf(tds2V * 1000.0f) / 1000.0f;
  qDoc["ph_sensor_ok"] = phOk;
  qDoc["tds_1_sensor_ok"] = tds1Ok;
  qDoc["tds_2_sensor_ok"] = tds2Ok;
  qDoc["am2301_sensor_ok"] = amOk;
  qDoc["is_simulation"] = false;
  emitMessage("water/esp32_1/quality", qDoc);

  uint32_t nowMs = millis();
  float dtSec = (nowMs - g_lastFlowCalcMs) / 1000.0f;
  g_lastFlowCalcMs = nowMs;
  noInterrupts();
  uint32_t pulses = g_flowPulses;
  g_flowPulses = 0;
  interrupts();

  float deltaL = (float)pulses / FLOW_PULSES_PER_L;
  g_totalVolumeL += deltaL;
  g_lastFlowLMin = (dtSec > 0.05f) ? (deltaL / dtSec) * 60.0f : 0.0f;

  JsonDocument fDoc;
  fDoc["flow_l_min"] = roundf(g_lastFlowLMin * 100.0f) / 100.0f;
  fDoc["volume_l"] = roundf(g_totalVolumeL * 1000.0f) / 1000.0f;
  fDoc["pulse_hz"] = (dtSec > 0.05f) ? roundf((pulses / dtSec) * 10.0f) / 10.0f : 0.0f;
  fDoc["flow_sensor_ok"] = true;
  fDoc["is_simulation"] = false;
  emitMessage("water/esp32_1/flow", fDoc);
}

void setup() {
  // CRITICAL SAFETY: Write OFF to all MOSFETs & pilot lamps BEFORE pinMode OUTPUT
  forceAllRelaysOff();
  pinMode(PIN_RELAY_NUTRIENT_A, OUTPUT);
  pinMode(PIN_RELAY_NUTRIENT_B, OUTPUT);
  pinMode(PIN_RELAY_PH_DOWN, OUTPUT);
  pinMode(PIN_LAMP_RED, OUTPUT);
  pinMode(PIN_LAMP_YELLOW, OUTPUT);
  pinMode(PIN_LAMP_GREEN, OUTPUT);
  forceAllRelaysOff();

  // Pastikan buzzer OFF sejak boot awal
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);

  Serial.begin(115200);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  initLcd();
  playStartupMelody();
  am2301.begin();
  pinMode(PIN_FLOW_PULSE, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW_PULSE), onFlowPulse, RISING);

  // Kompatibel ESP32 Arduino Core 2.x dan 3.x
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  esp_task_wdt_config_t wdtCfg = { .timeout_ms = 10000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdtCfg);
  esp_task_wdt_add(NULL);
#else
  esp_task_wdt_init(10, true);
  esp_task_wdt_add(NULL);
#endif

#if (TRANSPORT_MODE == TRANSPORT_WIFI) || (TRANSPORT_MODE == TRANSPORT_AUTO)
  WiFi.mode(WIFI_STA);
  mqttClient.setServer(MQTT_HOST, MQTT_PORT);
  mqttClient.setCallback(onMqttMessage);
#endif

  g_lastFlowCalcMs = millis();
  publishStatus();
}

void loop() {
  esp_task_wdt_reset();

  if (g_activePump.running) {
    uint32_t elapsed = millis() - g_activePump.startMs;
    if (elapsed >= g_activePump.durationMs || elapsed >= MAX_LOCAL_DURATION_MS) {
      stopActivePump("done", "Completed (local timer)");
    }
  }

  pollSerialCommands();
  ensureWifiMqtt();

  uint32_t now = millis();
  if (now - g_lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
    g_lastTelemetryMs = now;
    readAndPublishTelemetry();
  }
  if (now - g_lastStatusMs >= STATUS_INTERVAL_MS) {
    g_lastStatusMs = now;
    publishStatus();
  }
  updateLcdDisplay(now);
}
