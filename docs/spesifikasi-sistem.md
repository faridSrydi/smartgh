# Spesifikasi Sistem — DSS Smart Greenhouse Berbasis Life Cycle Assessment (LCA)

Dokumen ringkasan arsitektur final yang diselaraskan dengan penelitian **Rancang Bangun Decision Support System Berbasis Life Cycle Assessment untuk Peningkatan Keberlanjutan Smart Greenhouse** (BIMA Kemdiktisaintek 2026) menggunakan perangkat **2 ESP32 + 2 LCD I2C 16×2 + Raspberry Pi 5**.

## 1. Arsitektur 3 Node

1. **ESP32 #1 — Water Quality, Flow & Dosing Controller** (`ESP32 DevKit V1 30-pin`)
   - Sensor kualitas air & lingkungan:
     - `GPIO34` (ADC1): Modul pH (`PO` dari elektroda E201-C BNC; wajib verifikasi <= 3,3 V).
     - `GPIO35` (ADC1): Modul TDS #1 (`TDS Meter V1.0`, probe terpisah).
     - `GPIO32` (ADC1): Modul TDS #2 (`TDS Meter V1.0`, probe terpisah).
     - `GPIO27`: AM2301 / DHT21 (suhu & kelembapan udara, bukan suhu air).
     - `GPIO14`: Flow sensor YF-S201 (interrupt pulsa, pull-up 3,3 V bila open-collector).
   - Layar & audio lokal:
     - **LCD I2C 16×2 4-pin:** `GPIO21` (SDA), `GPIO22` (SCL), `5 V` (VCC), `GND` — menampilkan pH, Flow, TDS 1, TDS 2, udara (AM2301), status koneksi, dan prioritas status pompa saat dosing berjalan.
     - **Buzzer Pasif (driver NPN + R 1 kΩ):** `GPIO18` → Resistor `1 kΩ` → Base NPN, Collector → Buzzer `(−)`, Buzzer `(+)` → `5 V/3,3 V`, Emitter → `GND` — memutar melodi startup saat alat menyala, bip singkat saat dosing mulai, dan nada turun saat `STOP ALL`.
   - Aktuator dosing (3 pompa peristaltik 6 V via **modul relay 3 kanal**, kontak **COM–NO**, dioda flyback paralel tiap pompa):
     - `GPIO25` → Relay CH1 (`IN1`) → `nutrient_a` (Pompa Nutrisi A)
     - `GPIO26` → Relay CH2 (`IN2`) → `nutrient_b` (Pompa Nutrisi B)
     - `GPIO33` → Relay CH3 (`IN3`) → `ph_down` (Pompa pH Down — bebas kedipan boot & bersebelahan dengan `GPIO25`/`GPIO26`)
   - **Batas aktuator:** Belum ada pompa pH Up. Jika pH terlalu rendah → alarm, **dilarang** menyalakan `ph_down`.
   - **Pengaman lokal wajib di ESP32 #1:** Relay OFF saat boot/reset (set level OFF sebelum `pinMode OUTPUT`), timeout lokal independen meski USB/Wi-Fi/server putus, hanya 1 pompa aktif pada satu waktu, durasi minimum (>= 300 ms) & maksimum terbatasi, batas aktivasi relay per jam/hari.

2. **ESP32 #2 — Electrical Monitoring Node**
   - Khusus membaca **PZEM-004T V4.0** melalui UART TTL (`GPIO16` RX / `GPIO17` TX, `9600 bps 8N1`).
   - Layar lokal **LCD I2C 16×2 4-pin** (`GPIO21` SDA, `GPIO22` SCL, `5 V` VCC, `GND`) — menampilkan Tegangan (V), Arus (A), Daya (W), PF, Energi (kWh), Frekuensi (Hz), status link, dan peringatan bila PZEM error.
   - **Buzzer Pasif (driver NPN + R 1 kΩ)** pada `GPIO18` — memutar melodi startup *Power-Up Tech Chime* (nada D-mayor agar berbeda dari ESP32 #1).
   - Tidak memiliki kendali pompa dan tidak membaca sensor air.
   - Jika ESP32 #2 offline, monitoring air dan kendali lokal ESP32 #1 tetap berjalan.

3. **Raspberry Pi 5 — Server Lokal & Dashboard Apps**
   - **MQTT Broker:** Eclipse Mosquitto (lokal LAN, tanpa cloud).
   - **USB Serial-to-MQTT Bridge:** Menghubungkan ESP32 #1 & #2 via **kabel data USB** (auto-detect berdasarkan `node_id`) dan tetap kompatibel penuh jika ESP32 menggunakan **Wi-Fi MQTT**.
   - **Backend:** Python FastAPI + SQLite (mode WAL) + WebSocket realtime + Safety Interlock Engine + Simulator Data Dummy + Ekspor CSV penelitian.
   - **Frontend Apps:** React + TypeScript + Vite + Tailwind + **PWA** (bisa dibuka langsung fullscreen di Raspberry Pi 5 lewat Chromium Kiosk/App Mode dan di-install sebagai Apps di HP/Laptop).

## 2. Mode Operasi & Pengembangan Bertahap

1. **Monitoring Only (`monitoring_only`)** — Default saat commissioning dan setiap kali profil/fase tanaman berubah.
2. **Manual Dosing (`manual`)** — Operator memicu dosis terukur per pompa dengan timeout lokal dan tombol **STOP ALL**.
3. **Semi-Otomatis (`semi_auto`)** — Sistem memberi rekomendasi dosing, operator menyetujui dari dashboard.
4. **Otomatis Tervalidasi (`auto`)** — Hanya diaktifkan setelah kalibrasi sensor & debit pompa tervalidasi, dengan interlock lengkap.

## 3. Studi Kasus Pengujian Pertama: Pakcoy Hidroponik

- Profil bawaan: **`Pakcoy - Percobaan 01`** (`profile_id: pakcoy_default`), Zona `tank_A`, Metode `DFT`, Fase awal `adaptasi`/`vegetatif`, Target pH awal `5.5–6.5`, Mode awal `monitoring_only`.
- Dua sensor TDS dikalibrasi secara independen (mencatat skala `500` atau `700`) dan dibandingkan selisih antarkanalnya.
- Seluruh kolom data penelitian (Bab 15.6) dapat diekspor dalam format CSV.
