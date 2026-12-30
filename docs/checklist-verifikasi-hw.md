# Checklist Verifikasi Hardware (Sebelum Menyalakan Rangkaian Fisik)

Merangkum **Bab 12 & Bab 13** panduan sistem + pengamanan kabel data USB. Jangan menyambungkan seluruh rangkaian dan memberi daya sebelum item bertanda **PERLU VERIFIKASI** dipastikan dengan multimeter.

## A. Item yang Masih Perlu Verifikasi Fisik (Bab 13)

- [ ] **ESP32 #2:** Pastikan tipe board ESP32 #2 dan ketersediaan pin UART (`GPIO16`/`GPIO17`) untuk PZEM-004T V4.0.
- [ ] **TDS 1 & TDS 2 (TDS Meter V1.0):** Verifikasi label `VCC`, `GND`, `OUT` pada PCB kedua modul, pastikan output analog (0–2,3 V) dan tidak melebihi 3,3 V sebelum masuk `GPIO35` & `GPIO32`.
- [ ] **Modul pH (6 pin: TO, DO, PO, G, G, V+):** Pastikan tegangan catu `V+` (umumnya 5 V) dan ukur tegangan `PO` terhadap `GND` pada buffer pH 4/7/10 agar dipastikan **<= 3,3 V**.
- [ ] **PZEM-004T V4.0:** Verifikasi pin TTL (`5V/3V3`, `TX`, `RX`, `GND`), level logika 3,3 V (gunakan level shifter bila perlu), serta wiring terminal AC & arah CT sesuai manual resmi.
- [ ] **Modul Relay 3/4 Kanal:**
  - [ ] Catat tegangan coil (umumnya 5 V, ~70–90 mA per kanal).
  - [ ] Pastikan logika trigger: **active-low** atau **active-high**, lalu cocokkan konstanta `RELAY_ACTIVE_LOW` di `firmware/esp32_1_water_dosing/src/config.h`.
  - [ ] Pastikan modul dapat dipicu sinyal `3,3 V` dari ESP32 dan rating kontak DC di atas arus start/stall pompa 6 V.
  - [ ] Cek keberadaan jumper `VCC–JD-VCC` untuk isolasi optocoupler.
- [ ] **Catu Daya:** Tetapkan adaptor terpisah:
  - Adaptor **5 V** yang cukup untuk coil relay + sensor (jangan ambil arus coil dari pin `3V3` ESP32 maupun arus tinggi dari port USB Raspberry Pi).
  - Adaptor **6 V DC** terpisah untuk 3 pompa peristaltik + sekering pada jalur `+6 V`.
- [ ] **2 × Layar LCD I2C 16×2 4-pin (PCF8574):**
  - [ ] Sambungkan `SDA → GPIO21`, `SCL → GPIO22`, `VCC → 5 V`, `GND → GND` pada masing-masing ESP32.
  - [ ] Cek apakah backpack I2C memiliki pull-up ke 5 V pada jalur SDA/SCL; sangat disarankan memakai **I2C logic level shifter (3,3 V ↔ 5 V)** agar `GPIO21`/`GPIO22` ESP32 aman untuk jangka panjang.
  - [ ] Jika layar menyala tetapi teks tidak terlihat/kotak penuh, putar trimpot kontras biru di belakang modul I2C perlahan. Alamat `0x27` dan `0x3F` sudah auto-detect di firmware.
- [ ] **Buzzer Pasif (Transistor NPN + Resistor 1 kΩ pada `GPIO18`):**
  - [ ] Pastikan urutan kaki transistor NPN (mis. `2N2222` / `BC547` / `S8050`: E-B-C berbeda tiap tipe — cek datasheet!).
  - [ ] Wiring: `GPIO18 → Resistor 1 kΩ → Base (B)`, `Buzzer (+) → 5 V (atau 3,3 V)`, `Buzzer (−) → Collector (C)`, `Emitter (E) → GND`.
  - [ ] (Opsional/disarankan untuk buzzer magnetik): pasang dioda 1N4148/1N4007 paralel pada kaki buzzer (katoda ke `+`, anoda ke Collector).
- [ ] **Jenis Cairan & Volume Tangki:** Catat volume tandon aktual (L), konsentrasi AB Mix / pH Down, dan hasil kalibrasi debit mL/detik tiap pompa sebelum mengaktifkan dosing.

## B. Checklist Keselamatan Sebelum Power-On (Bab 12)

- [ ] Semua komponen dalam keadaan mati saat pemasangan kabel.
- [ ] Pompa dihubungkan lewat kontak **COM–NO** relay (bukan NC) pada jalur `+6 V`.
- [ ] **Dioda flyback** (1N4007 / 1N5819) terpasang paralel pada masing-masing pompa (katoda ke `+`, anoda ke `-`).
- [ ] Uji modul relay **tanpa pompa terlebih dahulu** (pakai LED/multimeter) saat ESP32 #1 boot & reset.
- [ ] Pastikan 3 relay (`GPIO25`, `GPIO26`, `GPIO33`) tidak menyala saat ESP32 #1 boot/reset.
- [ ] Flow sensor YF-S201 memakai pull-up ke **3,3 V** (bukan 5 V) pada `GPIO14`.
- [ ] Sisi AC 220 V PZEM-004T terpisah total dari kabel tegangan rendah, tertutup enclosure, dipasang oleh orang kompeten.
- [ ] Jika **ESP32 #2 (PZEM)** dihubungkan ke Raspberry Pi 5 lewat kabel USB, pertimbangkan memakai **USB isolator** atau gunakan mode **Wi-Fi** untuk ESP32 #2 agar terisolasi galvanis penuh dari panel listrik AC.
- [ ] Mode dosing awal tetap **`monitoring_only`** saat commissioning.
