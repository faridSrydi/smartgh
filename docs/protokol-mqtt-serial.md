# Kontrak Protokol MQTT & USB Serial (Dual Transport)

Sistem mendukung **dua jalur transport** untuk ESP32 #1 dan ESP32 #2:
1. **Kabel Data USB (Serial `115200 bps`, 8N1)** — mode default, menggunakan format **NDJSON** (1 baris = 1 objek JSON diakhiri `\n`).
2. **Wi-Fi (MQTT TCP port `1883`)** — mode opsional / fallback, menggunakan topik & payload JSON yang identik.

---

## 1. Daftar Topik MQTT

| Topik | Arah | Pengirim | Keterangan |
|---|---|---|---|
| `water/esp32_1/quality` | Node → Server | ESP32 #1 | pH, TDS 1, TDS 2, AM2301 & status sensor |
| `water/esp32_1/flow` | Node → Server | ESP32 #1 | Debit air (L/min), volume kumulatif (L) |
| `water/esp32_1/status` | Node → Server | ESP32 #1 / Bridge / LWT | Online/offline, transport aktif, uptime, mode |
| `water/esp32_1/dosing/command` | Server → Node | Backend | Perintah `dose` atau `stop_all` ke ESP32 #1 |
| `water/esp32_1/dosing/status` | Node → Server | ESP32 #1 | Status tiap pompa (`idle`/`running`/`done`/`stopped`/`error`) |
| `water/esp32_2/pzem` | Node → Server | ESP32 #2 | Tegangan, arus, daya, energi, frekuensi, PF |
| `water/esp32_2/status` | Node → Server | ESP32 #2 / Bridge / LWT | Online/offline, status komunikasi PZEM |
| `water/system/alarm` | Server → Subscribers | Backend | Alarm sistem yang terdeteksi |

---

## 2. Format Framing USB Serial (NDJSON)

Setiap baris yang dikirim ESP32 ke Raspberry Pi via USB Serial berbentuk JSON wrapper:

```json
{"node_id":"esp32_1","topic":"water/esp32_1/quality","payload":{"ph":6.8,"tds_1_ppm":245,"tds_2_ppm":251,"air_temp_c":27.4,"air_humidity_rh":68.0,"ph_sensor_ok":true,"tds_1_sensor_ok":true,"tds_2_sensor_ok":true,"am2301_sensor_ok":true}}
```

Setiap baris perintah dari Raspberry Pi (via `serial-bridge`) ke ESP32 #1 via USB Serial:

```json
{"topic":"water/esp32_1/dosing/command","payload":{"pump_id":"nutrient_a","action":"dose","duration_ms":1000,"request_id":"dose-0001"}}
```

Handshake/Identifikasi port otomatis:
- ESP32 mengirim `water/<node_id>/status` segera setelah boot dan setiap 5 detik sekali.
- `serial-bridge` membaca `node_id` (`esp32_1` atau `esp32_2`) dari frame pertama untuk memetakan port USB secara otomatis tanpa bergantung pada nomor port `COM*` atau `/dev/ttyUSB*`.

---

## 3. Skema Payload JSON

### `water/esp32_1/quality`
```json
{
  "ph": 6.2,
  "tds_1_ppm": 640.0,
  "tds_2_ppm": 648.0,
  "air_temp_c": 27.4,
  "air_humidity_rh": 68.0,
  "ph_raw_v": 1.65,
  "tds_1_raw_v": 1.12,
  "tds_2_raw_v": 1.14,
  "ph_sensor_ok": true,
  "tds_1_sensor_ok": true,
  "tds_2_sensor_ok": true,
  "am2301_sensor_ok": true,
  "is_simulation": false
}
```

### `water/esp32_1/flow`
```json
{
  "flow_l_min": 2.45,
  "volume_l": 14.2,
  "pulse_hz": 18.4,
  "flow_sensor_ok": true,
  "is_simulation": false
}
```

### `water/esp32_2/pzem`
```json
{
  "voltage_v": 221.4,
  "current_a": 0.42,
  "power_w": 82.1,
  "energy_kwh": 0.14,
  "frequency_hz": 50.0,
  "power_factor": 0.89,
  "pzem_ok": true,
  "is_simulation": false
}
```

### `water/esp32_1/status` dan `water/esp32_2/status`
```json
{
  "node_id": "esp32_1",
  "online": true,
  "transport": "usb",
  "uptime_s": 3600,
  "rssi_dbm": null,
  "firmware": "1.0.0",
  "is_simulation": false
}
```

### `water/esp32_1/dosing/command`
`pump_id` yang diizinkan hanya: `"nutrient_a"`, `"nutrient_b"`, `"ph_down"` (atau `"all"` khusus untuk `action: "stop_all"`).

```json
{
  "pump_id": "nutrient_a",
  "action": "dose",
  "duration_ms": 1500,
  "request_id": "dose-20261225-0001"
}
```

Perintah berhenti darurat:
```json
{
  "pump_id": "all",
  "action": "stop_all",
  "duration_ms": 0,
  "request_id": "stop-20261225-0002"
}
```

### `water/esp32_1/dosing/status`
```json
{
  "pump_id": "nutrient_a",
  "state": "done",
  "duration_ms": 1500,
  "request_id": "dose-20261225-0001",
  "message": "Completed",
  "is_simulation": false
}
```
Nilai `state`: `idle`, `running`, `done`, `stopped`, `rejected`, `error`.
