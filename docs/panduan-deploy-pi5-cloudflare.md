# Panduan Deploy Raspberry Pi 5 + 1 Domain `https://smartgh.web.id` (Online & Offline)

Panduan lengkap menjalankan **Smart Greenhouse** di **Raspberry Pi 5** sehingga **1 alamat yang sama — `https://smartgh.web.id` — bisa dibuka baik saat ONLINE (internet/4G) maupun saat OFFLINE (Wi-Fi lokal tanpa internet)**, tanpa port `:8000` dan tetap gembok HTTPS hijau.

---

## Arsitektur Online + Offline (1 Domain)

```text
[ HP di Luar / Internet 4G ]
   └─► https://smartgh.web.id ──► Cloudflare Tunnel ──► Pi 5 (localhost:8000)

[ HP di Wi-Fi Lokal Greenhouse (Walaupun Internet Putus) ]
   └─► DNS Router -> Pi 5 (dnsmasq) -> smartgh.web.id = IP Lokal Pi 5
       └─► https://smartgh.web.id ──► Caddy (SSL Lokal 90 hari) ──► Pi 5 (localhost:8000)

[ Layar Monitor Raspberry Pi 5 ]
   └─► Chromium Kiosk App ──► http://localhost:8000
```

---

## 1. Install Aplikasi Smart Greenhouse di Raspberry Pi 5

```bash
cd ~/smart-green-house
chmod +x deploy/raspberry-pi/install.sh deploy/raspberry-pi/setup-smartgh-domain.sh
bash deploy/raspberry-pi/install.sh
sudo hostnamectl set-hostname smartgh
sudo reboot
```

Verifikasi server berjalan setelah reboot:
```bash
curl http://localhost:8000/api/health
```

---

## 2. Pasang Akses ONLINE (`cloudflared` Tunnel)

```bash
# Tambah GPG key Cloudflare
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null

# Tambah repositori apt cloudflared
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | sudo tee /etc/apt/sources.list.d/cloudflared.list

# Install cloudflared
sudo apt-get update && sudo apt-get install -y cloudflared

# Pasang sebagai service permanen (ambil token dari file lokal deploy/raspberry-pi/cloudflare-token.local.md)
sudo cloudflared service install <CLOUDFLARE_TUNNEL_TOKEN>
sudo systemctl status cloudflared
```

Di **Cloudflare Zero Trust → Networks → Tunnels → `smartgh` → Public Hostname**:
- **Subdomain:** *(kosongkan)*
- **Domain:** `smartgh.web.id`
- **Service:** `HTTP` → `localhost:8000`

*(Disarankan)* Pasang kunci login OTP email di **Zero Trust → Access → Applications → Self-hosted** untuk `smartgh.web.id` agar orang luar tidak bisa mengakses kontrol pompa dari internet.

---

## 3. Pasang Akses OFFLINE dengan Domain yang Sama (`https://smartgh.web.id`)

### A. Siapkan 1 Cloudflare API Token (Khusus Sertifikat SSL Lokal)
Agar `https://smartgh.web.id` tetap punya **gembok HTTPS hijau** meskipun internet mati (sertifikat berlaku 90 hari di dalam Pi 5 dan otomatis diperbarui saat internet nyala):
1. Buka [dash.cloudflare.com/profile/api-tokens](https://dash.cloudflare.com/profile/api-tokens) → **Create Token**.
2. Pilih template **`Edit zone DNS`**.
3. Pada **Zone Resources**, pilih **`Include → Specific zone → smartgh.web.id`**.
4. Klik **Continue → Create Token**, lalu salin token-nya.

### B. Jalankan Skrip Otomatis di Raspberry Pi 5
```bash
cd ~/smart-green-house
sudo bash deploy/raspberry-pi/setup-smartgh-domain.sh
```
Masukkan IP lokal Raspberry Pi 5 dan tempel **Cloudflare API Token** tadi. Skrip ini otomatis memasang & menyalakan:
- **`dnsmasq`** (DNS lokal yang menjawab `smartgh.web.id` → IP lokal Raspberry Pi 5)
- **`Caddy`** (Reverse Proxy port `443` → `localhost:8000` + sertifikat SSL Let's Encrypt lokal)

### C. Atur 2 Baris di Router Wi-Fi Greenhouse
Masuk ke halaman admin Router Wi-Fi yang dipakai di greenhouse:
1. **DHCP Reservation / Static IP:** Kunci IP Raspberry Pi 5 agar tidak berubah (misalnya selalu `192.168.1.50`).
2. **DHCP Server → DNS Server:**
   - **Primary DNS:** isi **`192.168.1.50`** *(IP Raspberry Pi 5)*
   - **Secondary DNS:** **kosongkan** *(agar HP tidak melompati DNS lokal Pi 5 saat internet putus)*.

Reconnect Wi-Fi di HP → sekarang mau internet **nyala** maupun **mati total**, cukup buka 1 alamat yang sama:
```text
https://smartgh.web.id
```

---

## Ringkasan Akses
| Kondisi | Alamat |
|---|---|
| **Online (Internet / 4G / Luar Lokasi)** | `https://smartgh.web.id` |
| **Offline (Wi-Fi Lokal Greenhouse)** | `https://smartgh.web.id` *(cadangan: `http://smartgh.local:8000`)* |
| **Layar Raspberry Pi 5 (Kiosk App)** | `http://localhost:8000` |
