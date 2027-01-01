#pragma once
#include <Arduino.h>

// ================= NODE IDENTITY =================
#define NODE_ID "esp32_1"
#define FIRMWARE_VERSION "1.4.7"

// ================= TRANSPORT MODE =================
// TRANSPORT_USB  : Kabel data USB ke Raspberry Pi 5 (default)
// TRANSPORT_WIFI : Wi-Fi ke Mosquitto MQTT
// TRANSPORT_AUTO : Kirim via USB Serial + Wi-Fi MQTT jika tersedia
#define TRANSPORT_USB  1
#define TRANSPORT_WIFI 2
#define TRANSPORT_AUTO 3

#ifndef TRANSPORT_MODE
#define TRANSPORT_MODE TRANSPORT_USB
#endif

// Isi kredensial Wi-Fi & IP Raspberry Pi 5 jika memakai TRANSPORT_WIFI / TRANSPORT_AUTO
static const char* WIFI_SSID = "NAMA_WIFI_LOKAL";
static const char* WIFI_PASS = "PASSWORD_WIFI_LOKAL";
static const char* MQTT_HOST = "192.168.1.50";
static const uint16_t MQTT_PORT = 1883;

// ================= PINOUT (ESP32 DevKit V1 30-pin) =================
#define PIN_PH_ADC           34   // ADC1: Modul pH PO (WAJIB <= 3.3V)
#define PIN_TDS1_ADC         35   // ADC1: TDS 1 OUT (WAJIB <= 3.3V)
#define PIN_TDS2_ADC         32   // ADC1: TDS 2 OUT (WAJIB <= 3.3V)
#define PIN_AM2301_DATA      27   // DATA AM2301 / DHT21 (suhu & kelembapan udara)
#define PIN_FLOW_PULSE       14   // YF-S201 pulse input (pull-up ke 3.3V)

// Layar LCD I2C 16x2 4-pin (Hardware I2C default ESP32)
// Gunakan catu 5V pada VCC LCD + I2C logic level shifter 3.3V<->5V pada SDA/SCL bila pull-up LCD ke 5V
#define PIN_I2C_SDA          21   // SDA LCD 16x2 I2C
#define PIN_I2C_SCL          22   // SCL LCD 16x2 I2C
#define LCD_I2C_ADDR       0x27   // Alamat utama (auto-cek juga 0x3F)
#define LCD_I2C_ALT_ADDR   0x3F
#define LCD_COLS             16
#define LCD_ROWS              2
#define LCD_ROTATE_MS      3000UL // Ganti halaman tampilan LCD tiap 3 detik

// Buzzer Pasif via Transistor NPN (2N2222 / BC547 / S8050) + Resistor 1 kOhm ke Base
// GPIO18 -> [1 kOhm] -> Base NPN | Collector -> Buzzer (-) | Buzzer (+) -> 5V/3.3V | Emitter -> GND
#define PIN_BUZZER           18
#define BUZZER_ENABLED     true

// 3x Pilot Lamp 12V DC via 3x MOSFET IRLZ44N (220 Ohm gate + 1 kOhm pull-down)
#define PIN_LAMP_RED         13   // Merah  -> Indikator Pompa pH Down
#define PIN_LAMP_YELLOW      19   // Kuning -> Indikator Pompa Nutrisi A
#define PIN_LAMP_GREEN       23   // Hijau  -> Indikator Pompa Nutrisi B

// 3 Kanal Modul MOSFET D4184 Pompa Dosing (Active-HIGH: HIGH = ON, LOW = OFF)
#define PIN_RELAY_NUTRIENT_A 25   // MOSFET D4184 #1 -> Pompa Nutrisi A
#define PIN_RELAY_NUTRIENT_B 26   // MOSFET D4184 #2 -> Pompa Nutrisi B
// GPIO33 bebas pulsa boot & bersebelahan langsung dengan GPIO25 & GPIO26 di DevKit V1 30-pin
#define PIN_RELAY_PH_DOWN    33   // MOSFET D4184 #3 -> Pompa pH Down

// ================= LOGIKA DRIVER POMPA (MOSFET D4184 / RELAY) =================
// false = active-high (HIGH = ON, LOW = OFF — untuk modul MOSFET D4184)
// true  = active-low  (LOW = ON, HIGH = OFF — untuk modul relay optocoupler active-low)
#define RELAY_ACTIVE_LOW false
#define RELAY_ON_LEVEL  (RELAY_ACTIVE_LOW ? LOW  : HIGH)
#define RELAY_OFF_LEVEL (RELAY_ACTIVE_LOW ? HIGH : LOW)

// ================= PENGAMAN LOKAL (Bab 8) =================
#define MIN_RELAY_DURATION_MS     300UL    // Durasi < 300ms tidak akurat utk relay mekanis
#define MAX_LOCAL_DURATION_MS     60000UL  // Timeout keras lokal (60 detik; batas praktis diatur dari dashboard)
#define MAX_ACTIVATIONS_PER_HOUR  12       // Lindungi umur kontak relay
#define REQUIRE_FLOW_INTERLOCK    true     // Tolak dosing jika aliran < ambang
#define MIN_FLOW_L_MIN            0.2f

// ================= KALIBRASI AWAL (SESUAIKAN SETELAH UJI BUFFER/LARUTAN) =================
#define PH_SLOPE           -5.70f
#define PH_INTERCEPT       21.34f
#define TDS1_FACTOR         1.0f
#define TDS2_FACTOR         1.0f
#define FLOW_PULSES_PER_L 450.0f   // Kalibrasi dengan volume terukur

// Interval pembacaan & pengiriman
#define TELEMETRY_INTERVAL_MS 3000UL
#define STATUS_INTERVAL_MS    5000UL
