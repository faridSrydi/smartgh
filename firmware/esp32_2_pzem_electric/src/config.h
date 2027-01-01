#pragma once
#include <Arduino.h>

// ================= NODE IDENTITY =================
#define NODE_ID "esp32_2"
#define FIRMWARE_VERSION "1.2.3"

// ================= TRANSPORT MODE =================
// TRANSPORT_USB  : Kabel data USB ke Raspberry Pi 5 (pertimbangkan USB isolator utk sisi AC!)
// TRANSPORT_WIFI : Wi-Fi ke Mosquitto MQTT (direkomendasikan jika dekat panel listrik PLN)
// TRANSPORT_AUTO : USB Serial + Wi-Fi MQTT
#define TRANSPORT_USB  1
#define TRANSPORT_WIFI 2
#define TRANSPORT_AUTO 3

#ifndef TRANSPORT_MODE
#define TRANSPORT_MODE TRANSPORT_USB
#endif

static const char* WIFI_SSID = "NAMA_WIFI_LOKAL";
static const char* WIFI_PASS = "PASSWORD_WIFI_LOKAL";
static const char* MQTT_HOST = "192.168.1.50";
static const uint16_t MQTT_PORT = 1883;

// ================= PINOUT PZEM-004T V4.0 (Bab 5.4 & 5.6) =================
// PERLU VERIFIKASI: Cocokkan pin RX/TX UART pada tipe board ESP32 #2 aktual.
#define PIN_PZEM_RX 16   // Ke TX PZEM
#define PIN_PZEM_TX 17   // Ke RX PZEM

// ================= LAYAR LCD I2C 16x2 4-PIN =================
// Gunakan catu 5V pada VCC LCD + I2C logic level shifter 3.3V<->5V pada SDA/SCL bila pull-up LCD ke 5V
#define PIN_I2C_SDA        21   // SDA LCD 16x2 I2C
#define PIN_I2C_SCL        22   // SCL LCD 16x2 I2C
#define LCD_I2C_ADDR     0x27   // Alamat utama (auto-cek juga 0x3F)
#define LCD_I2C_ALT_ADDR 0x3F
#define LCD_COLS           16
#define LCD_ROWS            2
#define LCD_ROTATE_MS    3000UL // Ganti halaman tampilan LCD tiap 3 detik

// Buzzer Pasif via Transistor NPN (2N2222 / BC547 / S8050) + Resistor 1 kOhm ke Base
// GPIO18 -> [1 kOhm] -> Base NPN | Collector -> Buzzer (-) | Buzzer (+) -> 5V/3.3V | Emitter -> GND
#define PIN_BUZZER         18
#define BUZZER_ENABLED   true

// Faktor estimasi live LCA di layar LCD (selaras default backend lca_factors)
#define LCA_ELECTRICITY_EF_KG_PER_KWH 0.85f
#define LCA_TARIFF_IDR_PER_KWH        1444.7f

#define TELEMETRY_INTERVAL_MS 3000UL
#define STATUS_INTERVAL_MS    5000UL
