/*
 * =====================================================================
 * SMART GREENHOUSE — ESP32 #1 (Versi Arduino IDE .ino)
 * Fungsi: Kualitas Air (pH, TDS 1, TDS 2, AM2301), Flow (YF-S201),
 *         Kendali 3 Pompa Relay (Nutrisi A, Nutrisi B, pH Down),
 *         dan Layar LCD I2C 16x2 4-pin (GPIO21 SDA, GPIO22 SCL).
 * Koneksi: Kabel Data USB (default) dan/atau Wi-Fi MQTT (atur di config.h).
 *
 * LIBRARY YANG WAJIB DIINSTALL DI ARDUINO IDE (Library Manager):
 *   1. PubSubClient         (by Nick O'Leary)
 *   2. ArduinoJson          (by Benoit Blanchon — versi 7.x)
 *   3. DHT sensor library   (by Adafruit) + Adafruit Unified Sensor
 *   4. LiquidCrystal I2C    (by Frank de Brabander / Marco Schwartz)
 *
 * BOARD ARDUINO IDE:
 *   Tools -> Board -> ESP32 Arduino -> DOIT ESP32 DEVKIT V1
 *   Serial Monitor: 115200 baud
 * =====================================================================
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <DHT.h>
#include <LiquidCrystal_I2C.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <WiFi.h>
#include <Wire.h>
#include <esp_task_wdt.h>
#include "config.h"

DHT am2301(PIN_AM2301_DATA, DHT21);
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

// Runtime GPIO pin mapping untuk 3 pompa dosing & 3 pilot lamp (disimpan permanen di NVS "gh_pins")
uint8_t g_pinPumpA = PIN_RELAY_NUTRIENT_A;
uint8_t g_pinPumpB = PIN_RELAY_NUTRIENT_B;
uint8_t g_pinPumpPh = PIN_RELAY_PH_DOWN;
uint8_t g_pinLampRed = PIN_LAMP_RED;
uint8_t g_pinLampYellow = PIN_LAMP_YELLOW;
uint8_t g_pinLampGreen = PIN_LAMP_GREEN;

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

struct ActivePump {
  bool running = false;
  String pumpId;
  String requestId;
  uint8_t pin = 0;
  uint32_t startMs = 0;
  uint32_t durationMs = 0;
};
ActivePump g_activePump;

uint32_t g_activationTimestamps[MAX_ACTIVATIONS_PER_HOUR];
int g_activationCount = 0;

// Ring buffer request_id terakhir untuk mencegah eksekusi ganda / penolakan palsu pada mode Auto (USB + Wi-Fi)
static const uint8_t RECENT_REQ_SLOTS = 6;
String g_recentReqIds[RECENT_REQ_SLOTS];
uint8_t g_recentReqIdx = 0;

uint32_t g_lastTelemetryMs = 0;
uint32_t g_lastStatusMs = 0;
uint32_t g_lastFlowCalcMs = 0;
uint32_t g_lastLcdUpdateMs = 0;
uint32_t g_lastLcdRotateMs = 0;
uint8_t g_lcdPage = 0;
String g_serialBuf;
bool g_serialOverflow = false;

bool isRecentRequestId(const String& reqId) {
  if (reqId.length() == 0 || reqId == "unknown") return false;
  for (uint8_t i = 0; i < RECENT_REQ_SLOTS; i++) {
    if (g_recentReqIds[i] == reqId) return true;
  }
  return false;
}

void rememberRequestId(const String& reqId) {
  if (reqId.length() == 0 || reqId == "unknown") return;
  if (isRecentRequestId(reqId)) return;
  g_recentReqIds[g_recentReqIdx] = reqId;
  g_recentReqIdx = (g_recentReqIdx + 1) % RECENT_REQ_SLOTS;
}

void IRAM_ATTR onFlowPulse() {
  g_flowPulses++;
}

bool isValidPumpPin(uint8_t pin) {
  return pin == PIN_RELAY_NUTRIENT_A || pin == PIN_RELAY_NUTRIENT_B || pin == PIN_RELAY_PH_DOWN;
}

bool isValidLampPin(uint8_t pin) {
  return pin == PIN_LAMP_RED || pin == PIN_LAMP_YELLOW || pin == PIN_LAMP_GREEN;
}

void loadPinPrefs() {
  g_prefs.begin("gh_pins", true);
  uint8_t pa = g_prefs.getUChar("pump_a", PIN_RELAY_NUTRIENT_A);
  uint8_t pb = g_prefs.getUChar("pump_b", PIN_RELAY_NUTRIENT_B);
  uint8_t pp = g_prefs.getUChar("pump_ph", PIN_RELAY_PH_DOWN);
  uint8_t lr = g_prefs.getUChar("lamp_r", PIN_LAMP_RED);
  uint8_t ly = g_prefs.getUChar("lamp_y", PIN_LAMP_YELLOW);
  uint8_t lg = g_prefs.getUChar("lamp_g", PIN_LAMP_GREEN);
  g_prefs.end();

  if (isValidPumpPin(pa) && isValidPumpPin(pb) && isValidPumpPin(pp) && pa != pb && pb != pp && pa != pp) {
    g_pinPumpA = pa;
    g_pinPumpB = pb;
    g_pinPumpPh = pp;
  }
  if (isValidLampPin(lr) && isValidLampPin(ly) && isValidLampPin(lg) && lr != ly && ly != lg && lr != lg) {
    g_pinLampRed = lr;
    g_pinLampYellow = ly;
    g_pinLampGreen = lg;
  }
}

void setPilotLamps(bool red, bool yellow, bool green) {
  digitalWrite(g_pinLampRed, red ? HIGH : LOW);
  digitalWrite(g_pinLampYellow, yellow ? HIGH : LOW);
  digitalWrite(g_pinLampGreen, green ? HIGH : LOW);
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
  digitalWrite(PIN_LAMP_RED, LOW);
  digitalWrite(PIN_LAMP_YELLOW, LOW);
  digitalWrite(PIN_LAMP_GREEN, LOW);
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

// Melodi startup default: Nada Dering Klasik HP Nokia + Pilot Lamp menari
// Variasi (nokia, mario, chime, silent) tersimpan di NVS "gh_buzz" & bisa diubah dari Web!
String g_startupMelody = "nokia";
bool g_doneBeepEnabled = true;

void loadBuzzerPrefs() {
  g_prefs.begin("gh_buzz", true);
  String m = g_prefs.getString("startup", "nokia");
  if (m == "nokia" || m == "mario" || m == "chime" || m == "silent") {
    g_startupMelody = m;
  } else {
    g_startupMelody = "nokia";
  }
  g_doneBeepEnabled = g_prefs.getBool("done_beep", true);
  g_prefs.end();
}

void playNokiaMelody() {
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

void playMarioMelody() {
  const uint16_t notes[] = { 1319, 1319, 0, 1319, 0, 1047, 1319, 0, 1568, 0, 784 };
  const uint16_t durs[]  = {  115,  115, 115, 115, 115, 115, 130, 115, 240, 140, 320 };
  const size_t count = sizeof(notes) / sizeof(notes[0]);
  uint8_t lampStep = 0;
  for (size_t i = 0; i < count; i++) {
    if (notes[i] == 0) {
      setPilotLamps(false, false, false);
      playToneNote(0, durs[i], 10);
    } else if (i == count - 3 || i == count - 1) {
      setPilotLamps(true, true, true);
      playToneNote(notes[i], durs[i], 15);
    } else {
      uint8_t s = lampStep++ % 3;
      setPilotLamps(s == 0, s == 1, s == 2);
      playToneNote(notes[i], durs[i], 15);
    }
  }
  buzzerSilence();
  setPilotLamps(false, false, false);
}

void playSmartChimeMelody() {
  const uint16_t notes[] = { 523, 659, 784, 988, 1047, 0, 784, 1047 };
  const uint16_t durs[]  = { 110, 110, 110, 120,  200, 60, 110,  340 };
  const size_t count = sizeof(notes) / sizeof(notes[0]);
  for (size_t i = 0; i < count; i++) {
    if (notes[i] == 0) {
      setPilotLamps(false, false, false);
    } else if (i == 0) {
      setPilotLamps(false, false, true);
    } else if (i == 1) {
      setPilotLamps(false, true, true);
    } else if (i == 2) {
      setPilotLamps(false, true, false);
    } else if (i == 3) {
      setPilotLamps(true, true, false);
    } else {
      setPilotLamps(true, true, true);
    }
    playToneNote(notes[i], durs[i], 15);
  }
  buzzerSilence();
  setPilotLamps(false, false, false);
}

void playSilentLampCheck() {
  setPilotLamps(true, false, false);
  delay(140);
  setPilotLamps(false, true, false);
  delay(140);
  setPilotLamps(false, false, true);
  delay(140);
  setPilotLamps(false, false, false);
}

void playStartupByName(const String& melody) {
  if (melody == "mario") {
    playMarioMelody();
  } else if (melody == "chime") {
    playSmartChimeMelody();
  } else if (melody == "silent") {
    playSilentLampCheck();
  } else {
    playNokiaMelody();
  }
}

void playStartupMelody() {
  playStartupByName(g_startupMelody);
}

void playDosingDoneBeep() {
#if BUZZER_ENABLED
  if (!g_doneBeepEnabled) return;
  playToneNote(1319, 65, 0);
  buzzerSilence();
#endif
}

void playAlarmFlowBeep() {
#if BUZZER_ENABLED
  for (int i = 0; i < 3; i++) {
    if (!g_activePump.running) setPilotLamps(true, false, false);
    playToneNote(1047, 130, 80);
    if (!g_activePump.running) setPilotLamps(false, false, false);
  }
  buzzerSilence();
#endif
}

void playAlarmPhBeep() {
#if BUZZER_ENABLED
  if (!g_activePump.running) setPilotLamps(true, true, false);
  playToneNote(784, 140, 50);
  playToneNote(988, 160, 0);
  buzzerSilence();
  if (!g_activePump.running) setPilotLamps(false, false, false);
#endif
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

void playLampTestSequence() {
  setPilotLamps(true, false, false);   // Merah
  playToneNote(659, 220, 120);
  setPilotLamps(false, true, false);   // Kuning
  playToneNote(880, 220, 120);
  setPilotLamps(false, false, true);   // Hijau
  playToneNote(1175, 220, 120);
  buzzerSilence();
  setPilotLamps(false, false, false);
}

void playHotspotMelody() {
#if BUZZER_ENABLED
  // 3 nada naik khas + kedip kuning-hijau tanda mode Hotspot Offline aktif
  setPilotLamps(false, true, false);
  playToneNote(880, 130, 40);
  setPilotLamps(false, false, true);
  playToneNote(1175, 130, 40);
  setPilotLamps(false, true, true);
  playToneNote(1568, 280, 40);
  buzzerSilence();
  if (!g_activePump.running) {
    setPilotLamps(false, false, false);
  }
#endif
}

int getPumpPin(const String& pumpId) {
  if (pumpId == "nutrient_a") return g_pinPumpA;
  if (pumpId == "nutrient_b") return g_pinPumpB;
  if (pumpId == "ph_down") return g_pinPumpPh;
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
  lcdPrintRow(1, "Kualitas Air OK ");
}

uint32_t g_lcdHoldUntilMs = 0;

void handleBuzzerCommand(JsonVariantConst payload) {
  String action = payload["action"] | "";
  if (action == "preview") {
    String melody = payload["startup_melody"] | g_startupMelody;
    if (g_lcdReady && !g_activePump.running) {
      lcdPrintRow(0, "TES NADA STARTUP");
      char sub[20];
      snprintf(sub, sizeof(sub), "Nada: %-10s", melody.c_str());
      lcdPrintRow(1, sub);
      g_lcdHoldUntilMs = millis() + 2500UL;
    }
    playStartupByName(melody);
    return;
  }

  if (action == "set") {
    String melody = payload["startup_melody"] | g_startupMelody;
    if (melody == "nokia" || melody == "mario" || melody == "chime" || melody == "silent") {
      g_startupMelody = melody;
    }
    if (payload["done_beep"].is<bool>()) {
      g_doneBeepEnabled = payload["done_beep"].as<bool>();
    }
    g_prefs.begin("gh_buzz", false);
    g_prefs.putString("startup", g_startupMelody);
    g_prefs.putBool("done_beep", g_doneBeepEnabled);
    g_prefs.end();
    playDosingBeep();
    return;
  }

  String pattern = payload["pattern"] | "hotspot_on";
  if (pattern == "hotspot_on") {
    if (g_lcdReady && !g_activePump.running) {
      lcdPrintRow(0, "HOTSPOT AKTIF!  ");
      lcdPrintRow(1, "SmartGreenhouse ");
      g_lcdHoldUntilMs = millis() + 4000UL;
    }
    playHotspotMelody();
  } else if (pattern == "alarm_flow") {
    playAlarmFlowBeep();
  } else if (pattern == "alarm_ph") {
    playAlarmPhBeep();
  } else if (pattern == "dosing_done") {
    playDosingDoneBeep();
  } else if (pattern == "alert") {
    playStopAllBeep();
  } else {
    playDosingBeep();
  }
}

void updateLcdDisplay(uint32_t nowMs) {
  if (!g_lcdReady) return;
  if (g_lcdHoldUntilMs != 0 && !g_activePump.running) {
    if ((int32_t)(nowMs - g_lcdHoldUntilMs) < 0) return;
    g_lcdHoldUntilMs = 0;
  }
  if (nowMs - g_lastLcdUpdateMs < 500UL) return;
  g_lastLcdUpdateMs = nowMs;

  char line0[24];
  char line1[24];

  if (g_activePump.running) {
    uint32_t elapsed = nowMs - g_activePump.startMs;
    uint32_t remMs = (g_activePump.durationMs > elapsed) ? (g_activePump.durationMs - elapsed) : 0;
    snprintf(line0, sizeof(line0), "DOSING: %s", getPumpShortLabel(g_activePump.pumpId));
    snprintf(line1, sizeof(line1), "Sisa:%3.1fs  [ON]", remMs / 1000.0f);
    lcdPrintRow(0, line0);
    lcdPrintRow(1, line1);
    return;
  }

  if (nowMs - g_lastLcdRotateMs >= LCD_ROTATE_MS) {
    g_lastLcdRotateMs = nowMs;
    g_lcdPage = (g_lcdPage + 1) % 2;
  }

  if (g_lcdPage == 0) {
    char phStr[8];
    if (g_lastPhOk) snprintf(phStr, sizeof(phStr), "%.2f", g_lastPh);
    else snprintf(phStr, sizeof(phStr), "ERR");

    char flowStr[10];
    if (g_lastFlowLMin < MIN_FLOW_L_MIN) {
      snprintf(flowStr, sizeof(flowStr), "0.0L/m");
    } else if (g_lastFlowLMin >= 10.0f) {
      snprintf(flowStr, sizeof(flowStr), "%.1fL", g_lastFlowLMin);
    } else {
      snprintf(flowStr, sizeof(flowStr), "%.1fL/m", g_lastFlowLMin);
    }

    snprintf(line0, sizeof(line0), "pH:%-4s F:%s", phStr, flowStr);

    char t1Str[6];
    char t2Str[6];
    if (g_lastTds1Ok) snprintf(t1Str, sizeof(t1Str), "%.0f", g_lastTds1);
    else snprintf(t1Str, sizeof(t1Str), "ERR");
    if (g_lastTds2Ok) snprintf(t2Str, sizeof(t2Str), "%.0f", g_lastTds2);
    else snprintf(t2Str, sizeof(t2Str), "ERR");

    snprintf(line1, sizeof(line1), "T1:%-4s T2:%-4s", t1Str, t2Str);
  } else {
    if (g_lastAmOk) {
      snprintf(line0, sizeof(line0), "T:%4.1fC  RH:%2.0f%%", g_lastAirTemp, g_lastAirHum);
    } else {
      snprintf(line0, sizeof(line0), "Suhu Udara: ERR ");
    }

    const char* linkTag = "[USB]";
    if (g_transportMode == TRANSPORT_WIFI) {
      linkTag = mqttClient.connected() ? "[WIFI]" : "[OFF]";
    } else if (g_transportMode == TRANSPORT_AUTO) {
      linkTag = mqttClient.connected() ? "[AUTO]" : "[USB]";
    }

    if (g_lastFlowLMin < MIN_FLOW_L_MIN) {
      snprintf(line1, sizeof(line1), "!ALIRAN MATI!   ");
    } else {
      snprintf(line1, sizeof(line1), "Alir: OK  %6s", linkTag);
    }
  }

  lcdPrintRow(0, line0);
  lcdPrintRow(1, line1);
}

// Pembacaan ADC stabil: 41 sampel sepanjang ~40ms (2 siklus 50Hz PLN),
// pakai analogReadMilliVolts() terkalibrasi pabrik, buang 10 nilai terendah & 10 tertinggi (trimmed median)
float readAdcVoltage(uint8_t pin) {
  const int N = 41;
  uint32_t buf[N];
  for (int i = 0; i < N; i++) {
    buf[i] = analogReadMilliVolts(pin);
    delay(1);
  }
  // Insertion sort (ringan untuk N=41)
  for (int i = 1; i < N; i++) {
    uint32_t key = buf[i];
    int j = i - 1;
    while (j >= 0 && buf[j] > key) {
      buf[j + 1] = buf[j];
      j--;
    }
    buf[j + 1] = key;
  }
  // Rata-rata 21 sampel tengah (buang 10 spike bawah & 10 spike atas)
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

void onMqttMessage(char* topic, byte* payload, unsigned int length);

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

  playDosingBeep();
  JsonDocument ack;
  ack["node_id"] = NODE_ID;
  ack["saved"] = true;
  ack["mode"] = (g_transportMode == TRANSPORT_WIFI) ? "wifi" : (g_transportMode == TRANSPORT_AUTO ? "auto" : "usb");
  ack["wifi_ssid"] = g_wifiSsid;
  ack["mqtt_host"] = g_mqttHost;
  ack["mqtt_port"] = g_mqttPort;
  JsonDocument wrapper;
  wrapper["node_id"] = NODE_ID;
  wrapper["topic"] = "water/esp32_1/config/ack";
  wrapper["payload"] = ack.as<JsonVariant>();
  serializeJson(wrapper, Serial);
  Serial.println();

  applyNetworkConfig();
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

void serviceActivePump() {
  if (!g_activePump.running) return;
  uint32_t elapsed = millis() - g_activePump.startMs;
  if (elapsed >= g_activePump.durationMs || elapsed >= MAX_LOCAL_DURATION_MS) {
    stopActivePump("done", "Completed (local timer)");
    playDosingDoneBeep();
  }
}

void publishStatus();

void populatePinMapJson(JsonObject obj) {
  obj["pump_nutrient_a"] = g_pinPumpA;
  obj["pump_nutrient_b"] = g_pinPumpB;
  obj["pump_ph_down"] = g_pinPumpPh;
  obj["lamp_red"] = g_pinLampRed;
  obj["lamp_yellow"] = g_pinLampYellow;
  obj["lamp_green"] = g_pinLampGreen;
}

void handlePinsCommand(JsonVariantConst payload) {
  String action = payload["action"] | "set";
  if (action == "test_lamps") {
    JsonDocument ack;
    ack["node_id"] = NODE_ID;
    ack["tested"] = !g_activePump.running;
    populatePinMapJson(ack["pin_map"].to<JsonObject>());
    emitMessage("water/esp32_1/pins/ack", ack);
    Serial.flush();
    if (!g_activePump.running) {
      playLampTestSequence();
    }
    return;
  }

  uint8_t pa = payload["pump_nutrient_a"] | g_pinPumpA;
  uint8_t pb = payload["pump_nutrient_b"] | g_pinPumpB;
  uint8_t pp = payload["pump_ph_down"] | g_pinPumpPh;
  uint8_t lr = payload["lamp_red"] | g_pinLampRed;
  uint8_t ly = payload["lamp_yellow"] | g_pinLampYellow;
  uint8_t lg = payload["lamp_green"] | g_pinLampGreen;

  bool pumpsOk = isValidPumpPin(pa) && isValidPumpPin(pb) && isValidPumpPin(pp) && pa != pb && pb != pp && pa != pp;
  bool lampsOk = isValidLampPin(lr) && isValidLampPin(ly) && isValidLampPin(lg) && lr != ly && ly != lg && lr != lg;

  JsonDocument ack;
  ack["node_id"] = NODE_ID;
  if (!pumpsOk || !lampsOk) {
    ack["saved"] = false;
    ack["error"] = "Pin GPIO tidak valid atau duplikat";
    populatePinMapJson(ack["pin_map"].to<JsonObject>());
    emitMessage("water/esp32_1/pins/ack", ack);
    Serial.flush();
    return;
  }

  if (g_activePump.running) {
    stopActivePump("stopped", "Pin mapping updated");
  }
  forceAllRelaysOff();

  g_pinPumpA = pa;
  g_pinPumpB = pb;
  g_pinPumpPh = pp;
  g_pinLampRed = lr;
  g_pinLampYellow = ly;
  g_pinLampGreen = lg;

  g_prefs.begin("gh_pins", false);
  g_prefs.putUChar("pump_a", g_pinPumpA);
  g_prefs.putUChar("pump_b", g_pinPumpB);
  g_prefs.putUChar("pump_ph", g_pinPumpPh);
  g_prefs.putUChar("lamp_r", g_pinLampRed);
  g_prefs.putUChar("lamp_y", g_pinLampYellow);
  g_prefs.putUChar("lamp_g", g_pinLampGreen);
  g_prefs.end();

  ack["saved"] = true;
  populatePinMapJson(ack["pin_map"].to<JsonObject>());
  emitMessage("water/esp32_1/pins/ack", ack);
  publishStatus();
  Serial.flush();

  // Kedipkan Merah -> Kuning -> Hijau agar operator langsung melihat urutan warna baru secara fisik
  playLampTestSequence();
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
    publishDosingStatus("all", "stopped", 0, requestId, "STOP ALL executed locally");
    Serial.flush();
    playStopAllBeep();
    return;
  }

  if (action != "dose") {
    publishDosingStatus(pumpId, "rejected", 0, requestId, "Unknown action");
    return;
  }

  // Idempotency: cegah duplikasi perintah (USB + Wi-Fi atau retry otomatis) menolak perintah yang sama
  if (g_activePump.running && requestId != "unknown" && g_activePump.requestId == requestId) {
    publishDosingStatus(
      g_activePump.pumpId,
      "running",
      g_activePump.durationMs,
      requestId,
      "Relay ON (local timeout armed)"
    );
    return;
  }
  if (isRecentRequestId(requestId)) {
    publishDosingStatus(pumpId, "done", durationMs, requestId, "Completed (duplicate ACK)");
    return;
  }

  int pin = getPumpPin(pumpId);
  if (pin < 0) {
    publishDosingStatus(pumpId, "rejected", 0, requestId, "Unregistered pump_id");
    return;
  }

  serviceActivePump();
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
  nowMs = millis();
  g_activePump.running = true;
  g_activePump.pumpId = pumpId;
  g_activePump.requestId = requestId;
  g_activePump.pin = (uint8_t)pin;
  g_activePump.startMs = nowMs;
  g_activePump.durationMs = durationMs;
  recordActivation(nowMs);
  rememberRequestId(requestId);

  // Kirim ACK "running" seketika sebelum bunyi beep agar server menerima konfirmasi < 50ms
  publishDosingStatus(pumpId, "running", durationMs, requestId, "Relay ON (local timeout armed)");
  Serial.flush();
  playDosingBeep();
  serviceActivePump();
}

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
            if (strcmp(topic, "water/esp32_1/dosing/command") == 0) {
              handleDosingCommand(doc["payload"]);
            } else if (strcmp(topic, "water/config") == 0 || strcmp(topic, "water/esp32_1/config") == 0) {
              handleConfigCommand(doc["payload"]);
            } else if (strcmp(topic, "water/pins") == 0 || strcmp(topic, "water/esp32_1/pins") == 0) {
              handlePinsCommand(doc["payload"]);
            } else if (strcmp(topic, "water/buzzer") == 0 || strcmp(topic, "water/esp32_1/buzzer") == 0) {
              handleBuzzerCommand(doc["payload"]);
            } else if (strcmp(topic, "water/ping") == 0 || strcmp(topic, "water/esp32_1/ping") == 0) {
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
  if (strcmp(topic, "water/esp32_1/dosing/command") == 0) {
    handleDosingCommand(doc.as<JsonVariantConst>());
  } else if (strcmp(topic, "water/esp32_1/config") == 0 || strcmp(topic, "water/config") == 0) {
    handleConfigCommand(doc.as<JsonVariantConst>());
  } else if (strcmp(topic, "water/esp32_1/pins") == 0 || strcmp(topic, "water/pins") == 0) {
    handlePinsCommand(doc.as<JsonVariantConst>());
  } else if (strcmp(topic, "water/esp32_1/buzzer") == 0 || strcmp(topic, "water/buzzer") == 0) {
    handleBuzzerCommand(doc.as<JsonVariantConst>());
  } else if (strcmp(topic, "water/ping") == 0 || strcmp(topic, "water/esp32_1/ping") == 0) {
    publishStatus();
  }
}

void ensureWifiMqtt() {
  if (g_transportMode != TRANSPORT_WIFI && g_transportMode != TRANSPORT_AUTO) return;
  if (g_wifiSsid.length() == 0 || g_wifiSsid == "NAMA_WIFI_LOKAL") return;
  // Jangan lakukan TCP connect blocking saat pompa sedang aktif agar timer lokal selalu presisi
  if (g_activePump.running && !mqttClient.connected()) return;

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
      const char* lwt = "{\"node_id\":\"esp32_1\",\"online\":false,\"transport\":\"wifi\"}";
      if (mqttClient.connect("esp32_1_water", nullptr, nullptr, "water/esp32_1/status", 1, true, lwt)) {
        mqttClient.subscribe("water/esp32_1/dosing/command", 1);
        mqttClient.subscribe("water/esp32_1/config", 1);
        mqttClient.subscribe("water/esp32_1/pins", 1);
        mqttClient.subscribe("water/esp32_1/buzzer", 1);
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
  populatePinMapJson(doc["pin_map"].to<JsonObject>());
  doc["is_simulation"] = false;
  emitMessage("water/esp32_1/status", doc);
}

void readAndPublishTelemetry() {
  float rawPhV = readAdcVoltage(PIN_PH_ADC);
  serviceActivePump();
  pollSerialCommands();

  float rawTds1V = readAdcVoltage(PIN_TDS1_ADC);
  serviceActivePump();
  pollSerialCommands();

  float rawTds2V = readAdcVoltage(PIN_TDS2_ADC);
  serviceActivePump();
  pollSerialCommands();

  // EMA smoothing agar angka stabil & tetap responsif saat cairan berubah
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
  serviceActivePump();
  pollSerialCommands();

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
  // PENGAMAN BOOT: matikan semua MOSFET pompa & pilot lamp sebelum pinMode OUTPUT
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

  // Perbesar RX buffer UART sebelum Serial.begin agar frame JSON dosing/config tidak pernah terpotong
  Serial.setRxBufferSize(2048);
  Serial.begin(115200);
  g_serialBuf.reserve(512);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  initLcd();
  loadPinPrefs();
  loadBuzzerPrefs();
  playStartupMelody();
  am2301.begin();
  pinMode(PIN_FLOW_PULSE, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(PIN_FLOW_PULSE), onFlowPulse, RISING);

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

  g_lastFlowCalcMs = millis();
  publishStatus();
}

void loop() {
  esp_task_wdt_reset();

  serviceActivePump();
  pollSerialCommands();
  ensureWifiMqtt();
  serviceActivePump();
  pollSerialCommands();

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
