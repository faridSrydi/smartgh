/*
 * =====================================================================
 * SMART GREENHOUSE — ESP32 #2 (Versi Arduino IDE .ino)
 * Fungsi: Khusus Monitoring Listrik AC via PZEM-004T V4.0 (UART2)
 *         dan Layar LCD I2C 16x2 4-pin (GPIO21 SDA, GPIO22 SCL).
 *         TIDAK memiliki kendali pompa dosing.
 * Koneksi: Kabel Data USB (default) dan/atau Wi-Fi MQTT (atur di config.h).
 *
 * LIBRARY YANG WAJIB DIINSTALL DI ARDUINO IDE (Library Manager):
 *   1. PubSubClient         (by Nick O'Leary)
 *   2. ArduinoJson          (by Benoit Blanchon — versi 7.x)
 *   3. PZEM004Tv30          (by Jakub Mandula)
 *   4. LiquidCrystal I2C    (by Frank de Brabander / Marco Schwartz)
 *
 * BOARD ARDUINO IDE:
 *   Tools -> Board -> ESP32 Arduino -> DOIT ESP32 DEVKIT V1 (sesuaikan tipe ESP32 #2)
 *   Serial Monitor: 115200 baud
 * =====================================================================
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <LiquidCrystal_I2C.h>
#include <PZEM004Tv30.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_task_wdt.h>
#include "config.h"

PZEM004Tv30 pzem(Serial2, PIN_PZEM_RX, PIN_PZEM_TX);
WiFiClient wifiClient;
PubSubClient mqttClient(wifiClient);
Preferences g_prefs;
LiquidCrystal_I2C* g_lcd = nullptr;
bool g_lcdReady = false;

// Runtime transport & Wi-Fi/MQTT settings (disimpan di NVS Preferences, bisa diubah dari Web!)
uint8_t g_transportMode = TRANSPORT_MODE;
String g_wifiSsid = WIFI_SSID;
String g_wifiPass = WIFI_PASS;
String g_mqttHost = MQTT_HOST;
uint16_t g_mqttPort = MQTT_PORT;
String g_serialBuf;
bool g_serialOverflow = false;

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
  lcdPrintRow(0, "SMART GREENHOUSE");
  lcdPrintRow(1, "Monitor Listrik ");
}

void updateLcdDisplay(uint32_t nowMs) {
  if (!g_lcdReady) return;
  if (nowMs - g_lastLcdUpdateMs < 500UL) return;
  g_lastLcdUpdateMs = nowMs;

  char line0[24];
  char line1[24];

  if (!g_pzemOk) {
    lcdPrintRow(0, "LISTRIK ERROR!  ");
    lcdPrintRow(1, "Cek Sensor PZEM ");
    return;
  }

  if (nowMs - g_lastLcdRotateMs >= LCD_ROTATE_MS) {
    g_lastLcdRotateMs = nowMs;
    g_lcdPage = (g_lcdPage + 1) % 2;
  }

  if (g_lcdPage == 0) {
    snprintf(line0, sizeof(line0), "V:%5.1fV I:%4.2fA", g_voltage, g_current);
    snprintf(line1, sizeof(line1), "P:%5.1fW PF:%4.2f", g_power, g_pf);
  } else {
    if (g_energy < 100.0f) {
      snprintf(line0, sizeof(line0), "E:%6.3fkWh %2.0fHz", g_energy, g_freq);
    } else {
      snprintf(line0, sizeof(line0), "E:%6.2fkWh %2.0fHz", g_energy, g_freq);
    }

    float co2Kg = g_energy * LCA_ELECTRICITY_EF_KG_PER_KWH;
    float costIdr = g_energy * LCA_TARIFF_IDR_PER_KWH;

    char co2Num[8];
    if (co2Kg < 10.0f) snprintf(co2Num, sizeof(co2Num), "%.2f", co2Kg);
    else if (co2Kg < 100.0f) snprintf(co2Num, sizeof(co2Num), "%.1f", co2Kg);
    else snprintf(co2Num, sizeof(co2Num), "%.0f", co2Kg);

    char rpStr[10];
    if (costIdr >= 100000.0f) snprintf(rpStr, sizeof(rpStr), "Rp%.0fk", costIdr / 1000.0f);
    else if (costIdr >= 10000.0f) snprintf(rpStr, sizeof(rpStr), "Rp%.1fk", costIdr / 1000.0f);
    else snprintf(rpStr, sizeof(rpStr), "Rp%.0f", costIdr);

    if (strlen(rpStr) <= 5) {
      snprintf(line1, sizeof(line1), "CO2:%skg %5s", co2Num, rpStr);
    } else {
      snprintf(line1, sizeof(line1), "CO2:%-4s %7s", co2Num, rpStr);
    }
  }

  lcdPrintRow(0, line0);
  lcdPrintRow(1, line1);
}

void onMqttMessage(char* topic, byte* payload, unsigned int length);

void emitMessage(const char* topic, JsonDocument& payloadDoc) {
  // Selalu kirim ke USB Serial agar koneksi kabel data selalu responsif walau NVS disetel ke Wi-Fi
  {
    JsonDocument wrapper;
    wrapper["node_id"] = NODE_ID;
    wrapper["topic"] = topic;
    wrapper["payload"] = payloadDoc.as<JsonVariant>();
    serializeJson(wrapper, Serial);
    Serial.println();
  }

  if ((g_transportMode == TRANSPORT_WIFI || g_transportMode == TRANSPORT_AUTO) && mqttClient.connected()) {
    String out;
    serializeJson(payloadDoc, out);
    mqttClient.publish(topic, out.c_str());
  }
}

void loadNetworkPrefs() {
  g_prefs.begin("gh_net", true);
  g_transportMode = g_prefs.getUChar("mode", TRANSPORT_MODE);
  if (g_transportMode < TRANSPORT_USB || g_transportMode > TRANSPORT_AUTO) {
    g_transportMode = TRANSPORT_USB;
  }
  g_wifiSsid = g_prefs.getString("ssid", WIFI_SSID);
  g_wifiPass = g_prefs.getString("pass", WIFI_PASS);
  g_mqttHost = g_prefs.getString("host", MQTT_HOST);
  g_mqttPort = g_prefs.getUShort("port", MQTT_PORT);
  g_prefs.end();
}

void applyNetworkConfig() {
  wifiClient.setTimeout(1);
  mqttClient.setSocketTimeout(1);
  mqttClient.setBufferSize(768);
  if (g_transportMode == TRANSPORT_WIFI || g_transportMode == TRANSPORT_AUTO) {
    WiFi.mode(WIFI_STA);
    mqttClient.setServer(g_mqttHost.c_str(), g_mqttPort);
    mqttClient.setCallback(onMqttMessage);
    if (g_wifiSsid.length() > 0 && g_wifiSsid != "NAMA_WIFI_LOKAL") {
      WiFi.disconnect(false);
      WiFi.begin(g_wifiSsid.c_str(), g_wifiPass.c_str());
    }
  } else {
    if (mqttClient.connected()) mqttClient.disconnect();
    WiFi.disconnect(true);
    WiFi.mode(WIFI_OFF);
  }
}

void handleConfigCommand(JsonVariantConst payload) {
  String modeStr = payload["mode"] | "usb";
  uint8_t newMode = TRANSPORT_USB;
  if (modeStr == "wifi") newMode = TRANSPORT_WIFI;
  else if (modeStr == "auto") newMode = TRANSPORT_AUTO;

  String ssid = payload["wifi_ssid"] | "";
  String pass = payload["wifi_pass"] | "";
  String host = payload["mqtt_host"] | "";
  uint16_t port = payload["mqtt_port"] | 1883;

  g_transportMode = newMode;
  if (ssid.length() > 0) g_wifiSsid = ssid;
  if (pass.length() > 0 || ssid.length() > 0) g_wifiPass = pass;
  if (host.length() > 0) g_mqttHost = host;
  if (port > 0) g_mqttPort = port;

  g_prefs.begin("gh_net", false);
  g_prefs.putUChar("mode", g_transportMode);
  g_prefs.putString("ssid", g_wifiSsid);
  g_prefs.putString("pass", g_wifiPass);
  g_prefs.putString("host", g_mqttHost);
  g_prefs.putUShort("port", g_mqttPort);
  g_prefs.end();

  playToneNote(880, 60, 20);
  playToneNote(1175, 80, 0);
  buzzerSilence();

  JsonDocument ack;
  ack["node_id"] = NODE_ID;
  ack["saved"] = true;
  ack["mode"] = (g_transportMode == TRANSPORT_WIFI) ? "wifi" : (g_transportMode == TRANSPORT_AUTO ? "auto" : "usb");
  ack["wifi_ssid"] = g_wifiSsid;
  ack["mqtt_host"] = g_mqttHost;
  ack["mqtt_port"] = g_mqttPort;
  JsonDocument wrapper;
  wrapper["node_id"] = NODE_ID;
  wrapper["topic"] = "water/esp32_2/config/ack";
  wrapper["payload"] = ack.as<JsonVariant>();
  serializeJson(wrapper, Serial);
  Serial.println();

  applyNetworkConfig();
}

void publishStatus();

void pollSerialCommands() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      if (!g_serialOverflow) {
        g_serialBuf.trim();
        int braceIdx = g_serialBuf.indexOf('{');
        if (braceIdx >= 0) {
          String jsonPart = (braceIdx == 0) ? g_serialBuf : g_serialBuf.substring(braceIdx);
          JsonDocument doc;
          if (deserializeJson(doc, jsonPart) == DeserializationError::Ok) {
            const char* topic = doc["topic"] | "";
            if (strcmp(topic, "water/config") == 0 || strcmp(topic, "water/esp32_2/config") == 0) {
              handleConfigCommand(doc["payload"]);
            } else if (strcmp(topic, "water/ping") == 0 || strcmp(topic, "water/esp32_2/ping") == 0) {
              publishStatus();
            }
          }
        }
      }
      g_serialBuf = "";
      g_serialOverflow = false;
    } else if (!g_serialOverflow) {
      if (g_serialBuf.length() < 1024) {
        g_serialBuf += c;
      } else {
        g_serialOverflow = true;
      }
    }
  }
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, length) != DeserializationError::Ok) return;
  if (strcmp(topic, "water/esp32_2/config") == 0 || strcmp(topic, "water/config") == 0) {
    handleConfigCommand(doc.as<JsonVariantConst>());
  } else if (strcmp(topic, "water/ping") == 0 || strcmp(topic, "water/esp32_2/ping") == 0) {
    publishStatus();
  }
}

void ensureWifiMqtt() {
  if (g_transportMode != TRANSPORT_WIFI && g_transportMode != TRANSPORT_AUTO) return;
  if (g_wifiSsid.length() == 0 || g_wifiSsid == "NAMA_WIFI_LOKAL") return;

  if (WiFi.status() != WL_CONNECTED) {
    static uint32_t lastWifiTry = 0;
    if (millis() - lastWifiTry > 15000UL) {
      lastWifiTry = millis();
      WiFi.begin(g_wifiSsid.c_str(), g_wifiPass.c_str());
    }
    return;
  }
  if (!mqttClient.connected()) {
    static uint32_t lastMqttTry = 0;
    if (millis() - lastMqttTry > 15000UL) {
      lastMqttTry = millis();
      esp_task_wdt_reset();
      wifiClient.setTimeout(1);
      mqttClient.setSocketTimeout(1);
      mqttClient.setServer(g_mqttHost.c_str(), g_mqttPort);
      const char* lwt = "{\"node_id\":\"esp32_2\",\"online\":false,\"transport\":\"wifi\"}";
      if (mqttClient.connect("esp32_2_pzem", nullptr, nullptr, "water/esp32_2/status", 1, true, lwt)) {
        mqttClient.subscribe("water/esp32_2/config", 1);
        mqttClient.subscribe("water/ping", 0);
        publishStatus();
      }
      esp_task_wdt_reset();
    }
  }
  mqttClient.loop();
}

void publishStatus() {
  JsonDocument doc;
  doc["node_id"] = NODE_ID;
  doc["online"] = true;
  if (g_transportMode == TRANSPORT_WIFI) {
    doc["transport"] = "wifi";
  } else if (g_transportMode == TRANSPORT_AUTO) {
    doc["transport"] = mqttClient.connected() ? "usb+wifi" : "usb";
  } else {
    doc["transport"] = "usb";
  }
  doc["uptime_s"] = millis() / 1000UL;
  if (WiFi.status() == WL_CONNECTED) {
    doc["rssi_dbm"] = WiFi.RSSI();
    doc["wifi_ip"] = WiFi.localIP().toString();
  }
  doc["firmware"] = FIRMWARE_VERSION;
  doc["lcd_ready"] = g_lcdReady;
  doc["is_simulation"] = false;
  emitMessage("water/esp32_2/status", doc);
}

void readAndPublishPzem() {
  float voltage = pzem.voltage();
  pollSerialCommands();

  // Fail-fast: jika tegangan NAN (AC PZEM belum menyala / UART terputus), lewati 5 pembacaan berikutnya
  // agar loop tidak tertahan 1.2 detik menunggu timeout Modbus.
  float current = NAN;
  float power = NAN;
  float energy = NAN;
  float frequency = NAN;
  float pf = NAN;
  bool ok = false;

  if (!isnan(voltage)) {
    current = pzem.current();
    power = pzem.power();
    pollSerialCommands();
    energy = pzem.energy();
    frequency = pzem.frequency();
    pf = pzem.pf();
    ok = !isnan(current) && !isnan(power);
  }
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

  Serial.setRxBufferSize(2048);
  Serial.begin(115200);
  g_serialBuf.reserve(512);
  initLcd();
  playStartupMelody();

  // Watchdog kompatibel ESP32 Arduino Core 2.x dan 3.x
#if defined(ESP_ARDUINO_VERSION_MAJOR) && (ESP_ARDUINO_VERSION_MAJOR >= 3)
  esp_task_wdt_config_t wdtCfg = { .timeout_ms = 10000, .idle_core_mask = 0, .trigger_panic = true };
  esp_task_wdt_reconfigure(&wdtCfg);
  esp_task_wdt_add(NULL);
#else
  esp_task_wdt_init(10, true);
  esp_task_wdt_add(NULL);
#endif

  loadNetworkPrefs();
  applyNetworkConfig();

  publishStatus();
}

void loop() {
  esp_task_wdt_reset();
  pollSerialCommands();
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
