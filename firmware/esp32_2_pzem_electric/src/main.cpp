/**
 * ESP32 #2 — Electrical Monitoring Node (PZEM-004T V4.0 ONLY) + LCD I2C 16x2
 * - Dedicated strictly to AC electrical monitoring via UART2 (GPIO16 RX, GPIO17 TX, 9600 8N1)
 * - Display: LCD I2C 16x2 4-pin (SDA GPIO21, SCL GPIO22, auto-detect 0x27 / 0x3F)
 * - Contains ZERO pump dosing control logic (Bab 4.1)
 * - Dual Transport: USB Serial NDJSON & Wi-Fi MQTT
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <LiquidCrystal_I2C.h>
#include <PZEM004Tv30.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_task_wdt.h>
#include "config.h"

PZEM004Tv30 pzem(Serial2, PIN_PZEM_RX, PIN_PZEM_TX);
WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);
LiquidCrystal_I2C* g_lcd = nullptr;
bool g_lcdReady = false;

// Cached latest PZEM readings for LCD display
float g_voltage = 0.0f;
float g_current = 0.0f;
float g_power = 0.0f;
float g_energy = 0.0f;
float g_freq = 0.0f;
float g_pf = 0.0f;
bool g_pzemOk = false;

uint32_t g_lastTelemetryMs = 0;
uint32_t g_lastStatusMs = 0;
uint32_t g_lastLcdUpdateMs = 0;
uint32_t g_lastLcdRotateMs = 0;
uint8_t g_lcdPage = 0;

bool probeI2cAddr(uint8_t addr) {
  Wire.beginTransmission(addr);
  return Wire.endTransmission() == 0;
}

// ================= BUZZER PASIF (NPN + R 1k) =================
void buzzerSilence() {
  noTone(PIN_BUZZER);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW); // Pastikan transistor NPN OFF total saat idle
}

void playToneNote(uint16_t freqHz, uint16_t durationMs, uint16_t gapMs = 20) {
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

// Melodi startup: Nada Dering Klasik HP Nokia (Gran Vals — Key of A Major)
void playStartupMelody() {
#if BUZZER_ENABLED
  const uint16_t notes[] = { 1319, 1175, 740, 831, 1109, 988, 587, 659, 988, 880, 554, 659, 880 };
  const uint16_t durs[]  = {  125,  125, 250, 250,  125, 125, 250, 250, 125, 125, 250, 250, 520 };
  const size_t count = sizeof(notes) / sizeof(notes[0]);
  for (size_t i = 0; i < count; i++) {
    playToneNote(notes[i], durs[i], 15);
  }
  buzzerSilence();
#endif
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
  lcdPrintRow(0, "LISTRIK AC PZEM ");
  lcdPrintRow(1, "ESP32 #2 READY  ");
}

void updateLcdDisplay(uint32_t nowMs) {
  if (!g_lcdReady) return;
  if (nowMs - g_lastLcdUpdateMs < 500UL) return;
  g_lastLcdUpdateMs = nowMs;

  char line0[20];
  char line1[20];

  if (!g_pzemOk) {
    lcdPrintRow(0, "PZEM-004T ERROR!");
    lcdPrintRow(1, "Cek UART / AC   ");
    return;
  }

  if (nowMs - g_lastLcdRotateMs >= LCD_ROTATE_MS) {
    g_lastLcdRotateMs = nowMs;
    g_lcdPage = (g_lcdPage + 1) % 2;
  }

  if (g_lcdPage == 0) {
    // Halaman 1: Tegangan (V), Arus (A), Daya (W), Faktor Daya (PF)
    snprintf(line0, sizeof(line0), "V:%5.1fV I:%4.2fA", g_voltage, g_current);
    snprintf(line1, sizeof(line1), "P:%5.1fW PF:%4.2f", g_power, g_pf);
  } else {
    // Halaman 2: Energi (kWh), Frekuensi (Hz), Status Koneksi
    snprintf(line0, sizeof(line0), "E:%5.3fkWh %2.0fHz", g_energy, g_freq);
    const char* linkStr = "USB";
#if TRANSPORT_MODE == TRANSPORT_WIFI
    linkStr = mqttClient.connected() ? "WIFI" : "NO-W";
#elif TRANSPORT_MODE == TRANSPORT_AUTO
    linkStr = mqttClient.connected() ? "U+WF" : "USB";
#endif
    snprintf(line1, sizeof(line1), "ESP2  LINK:%-4s", linkStr);
  }

  lcdPrintRow(0, line0);
  lcdPrintRow(1, line1);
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
      const char* lwt = "{\"node_id\":\"esp32_2\",\"online\":false,\"transport\":\"wifi\"}";
      mqttClient.connect("esp32_2_pzem", nullptr, nullptr, "water/esp32_2/status", 1, true, lwt);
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
  emitMessage("water/esp32_2/status", doc);
}

void readAndPublishPzem() {
  float voltage = pzem.voltage();
  float current = pzem.current();
  float power = pzem.power();
  float energy = pzem.energy();
  float frequency = pzem.frequency();
  float pf = pzem.pf();

  bool ok = !isnan(voltage) && !isnan(current) && !isnan(power);
  g_pzemOk = ok;

  JsonDocument doc;
  if (ok) {
    g_voltage = voltage;
    g_current = current;
    g_power = power;
    g_energy = isnan(energy) ? 0.0f : energy;
    g_freq = isnan(frequency) ? 50.0f : frequency;
    g_pf = isnan(pf) ? 0.0f : pf;

    doc["voltage_v"] = roundf(g_voltage * 10.0f) / 10.0f;
    doc["current_a"] = roundf(g_current * 1000.0f) / 1000.0f;
    doc["power_w"] = roundf(g_power * 10.0f) / 10.0f;
    doc["energy_kwh"] = roundf(g_energy * 1000.0f) / 1000.0f;
    doc["frequency_hz"] = roundf(g_freq * 10.0f) / 10.0f;
    doc["power_factor"] = roundf(g_pf * 100.0f) / 100.0f;
  } else {
    doc["voltage_v"] = 0.0f;
    doc["current_a"] = 0.0f;
    doc["power_w"] = 0.0f;
    doc["energy_kwh"] = 0.0f;
    doc["frequency_hz"] = 0.0f;
    doc["power_factor"] = 0.0f;
  }
  doc["pzem_ok"] = ok;
  doc["is_simulation"] = false;
  emitMessage("water/esp32_2/pzem", doc);
}

void setup() {
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);

  Serial.begin(115200);
  initLcd();
  playStartupMelody();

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
#endif

  publishStatus();
}

void loop() {
  esp_task_wdt_reset();
  ensureWifiMqtt();

  uint32_t now = millis();
  if (now - g_lastTelemetryMs >= TELEMETRY_INTERVAL_MS) {
    g_lastTelemetryMs = now;
    readAndPublishPzem();
  }
  if (now - g_lastStatusMs >= STATUS_INTERVAL_MS) {
    g_lastStatusMs = now;
    publishStatus();
  }
  updateLcdDisplay(now);
}
