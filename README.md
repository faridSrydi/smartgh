# Smart Greenhouse — DSS Berbasis Life Cycle Assessment (LCA)

**Rancang Bangun Decision Support System Berbasis Life Cycle Assessment untuk Peningkatan Keberlanjutan Smart Greenhouse** — sistem lokal & online berbasis **2× ESP32 (USB Serial & Wi-Fi MQTT)** + **Raspberry Pi 5** sebagai server lokal, **Apps Dashboard PWA/Kiosk**, dan akses domain **`https://smartgh.web.id`**.

---

## 1-Command Install di Raspberry Pi 5 (Zero-Prompt: Auto-Start + App Kiosk + `https://smartgh.web.id` Online & Offline)

Buka Terminal di **Raspberry Pi 5** (Raspberry Pi OS 64-bit) lalu jalankan **1 perintah ini saja** *(langsung memasang server lokal, MQTT, Kiosk App, Cloudflare Tunnel online, serta Caddy HTTPS + dnsmasq offline untuk `https://smartgh.web.id` tanpa perlu input manual)*:

```bash
# 1. Lihat proses apa yang sedang pegang port 80, 443, dan 8000
sudo ss -tulpn | grep -E ':80|:443|:8000'

# 2. Matikan web server lama (nginx / apache2)
sudo systemctl disable --now nginx apache2 2>/dev/null || true

# 3. Nyalakan ulang backend kita, Caddy, dan Cloudflare Tunnel
sudo systemctl restart smart-greenhouse-backend caddy cloudflared

# 4. Cek statusnya
sudo systemctl status smart-greenhouse-backend caddy cloudflared --no-pager```

> **1 langkah di Router Wi-Fi lokal (agar `https://smartgh.web.id` juga jalan saat internet mati):** atur **Primary DNS** di menu DHCP Router ke **IP lokal Raspberry Pi 5** *(kosongkan Secondary DNS)*.

### Apa yang Otomatis Terpasang & Langsung Hidup Setelah Reboot?
1. **Server Lokal & MQTT Auto-Start (`systemd`):** Mosquitto MQTT + FastAPI + SQLite + Auto-Dosing Engine + **USB Auto-Connect ESP32** langsung berjalan di background setiap Raspberry Pi 5 menyala.
2. **Jadi App di Layar Raspberry Pi 5 (Kiosk Mode):** Layar Pi 5 otomatis membuka aplikasi Smart Greenhouse fullscreen tanpa toolbar browser.
3. **Otomatis Online saat Konek Internet (`cloudflared`):** Begitu Pi 5 mendapat koneksi internet, dashboard langsung bisa diakses dari HP/laptop mana saja lewat **`https://smartgh.web.id`** (dengan halaman Login).
4. **Tetap Jalan Saat Offline (Wi-Fi Lokal):**
   - Langsung bisa diakses di Wi-Fi lokal lewat **`http://smartgh.local:8000`** *(atau **`https://smartgh.web.id`** bila opsi Split-DNS + Caddy diaktifkan dan DNS router diarahkan ke IP Pi 5)*.
   - Di HP/laptop, buka dashboard lewat Chrome lalu pilih **Install App / Tambahkan ke Layar Utama** (PWA).

> **Catatan Token Cloudflare:** Ambil `CF_TUNNEL_TOKEN` dari **Cloudflare Zero Trust → Networks → Tunnels → `smartgh`** (Public Hostname: `smartgh.web.id` → `HTTP` → `localhost:8000`). Panduan detail ada di [`docs/panduan-deploy-pi5-cloudflare.md`](docs/panduan-deploy-pi5-cloudflare.md).

---

## Login & Mode Operasi

- **Halaman Login:** Terproteksi sesi `HttpOnly` + HMAC-SHA256 sampai ke API dan WebSocket (`/ws`).
  - Default login: `username: admin` | `password: smartgh423` *(bisa diubah lewat env `ADMIN_USERNAME` & `ADMIN_PASSWORD` di service systemd)*.
- **Tombol Header `Production` | `Simulasi`:**
  - **Production:** 100% data real, mulai bersih (tanpa tanaman/siklus dummy), bisa tambah/edit/hapus/pilih tanaman sendiri, dukung dosing **Manual**, **Semi-Otomatis**, dan **Otomatis** dengan pengaman interlock penuh.
  - **Simulasi:** Terisolasi penuh untuk demo & uji skenario (2 tanaman contoh Pakcoy & Selada + data Before–After LCA); perintah dosing di mode Simulasi **tidak pernah** menggerakkan pompa fisik.
- **Halaman Perangkat:** Koneksi USB/Wi-Fi ESP32, **Web Firmware Flasher (`.bin`)**, dan tombol **Bersihkan Semua DB**.

---

## Arsitektur Perangkat Keras

Detail lengkap tersedia di [`docs/wiring-lengkap.md`](docs/wiring-lengkap.md) dan layout PCB 7×3 cm di [`docs/pcb-pilot-lamp-7x3cm.png`](docs/pcb-pilot-lamp-7x3cm.png).

- **ESP32 #1 (`v1.4.1`):**
  - Sensor: pH PH-4502C (`GPIO34`), TDS #1 (`GPIO35`), TDS #2 (`GPIO32`), AM2301 udara (`GPIO27`), Flow YF-S201 (`GPIO14`).
  - Output: 3× Pompa Dosing 6 V via **MOSFET D4184** (`GPIO25` Nutrisi A, `GPIO26` Nutrisi B, `GPIO33` pH Down), 3× **Pilot Lamp 12 V** via **IRLZ44N** (`GPIO13` Merah, `GPIO19` Kuning, `GPIO23` Hijau — seirama melodi Nokia saat boot & indikator pompa), LCD I2C 16×2 (`GPIO21`/`GPIO22`), dan Buzzer Pasif NPN (`GPIO18`).
- **ESP32 #2 (`v1.2.1`):**
  - Khusus monitoring listrik AC **PZEM-004T V4.0 + CT** (`GPIO16` RX2 / `GPIO17` TX2), LCD I2C 16×2 (`GPIO21`/`GPIO22`), dan Buzzer Pasif NPN (`GPIO18`).

---

## Menjalankan di Laptop Windows (Development / Uji Lokal)

```

sudo tee /etc/caddy/Caddyfile >/dev/null <<'EOF'
smartgh.web.id {
    tls {
        dns cloudflare {env.CF_API_TOKEN}
        resolvers 1.1.1.1
    }
    reverse_proxy 127.0.0.1:8000
}
EOF
sudo systemctl restart caddy
sleep 15
sudo journalctl -u caddy -n 15 --no-pager
```
Lalu buka **http://localhost:8000** dan login.

Menjalankan automated tests backend (`8/8`):
```powershell
$env:PYTHONPATH="backend"; .\.venv\Scripts\python.exe -m pytest backend\tests -v
```
