#!/usr/bin/env bash
set -euo pipefail

# Smart Greenhouse — 1-Command Production Installer untuk Raspberry Pi 5 (Raspberry Pi OS 64-bit)
#
# Cara pakai (1 perintah langsung dari Pi 5):
#   git clone https://github.com/faridSrydi/smartgh.git ~/smartgh && cd ~/smartgh && bash deploy/raspberry-pi/install.sh
#
# Atau langsung sertakan token Cloudflare (tanpa tanya interaktif):
#   CF_TUNNEL_TOKEN="<TOKEN_TUNNEL>" CF_API_TOKEN="<TOKEN_DNS_API>" bash deploy/raspberry-pi/install.sh

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUN_USER="${SUDO_USER:-$USER}"
DOMAIN="${DOMAIN:-smartgh.web.id}"
CF_TUNNEL_TOKEN="${CF_TUNNEL_TOKEN:-}"
CF_API_TOKEN="${CF_API_TOKEN:-}"

echo "============================================================"
echo " Smart Greenhouse — 1-Command Installer (Raspberry Pi 5)"
echo " Domain : https://${DOMAIN} (Online & Offline)"
echo " Repo   : ${REPO_DIR}"
echo " User   : ${RUN_USER}"
echo "============================================================"

echo "=== [1/8] Install paket sistem (Mosquitto, Python3, Node.js, Chromium, curl) ==="
sudo apt-get update
sudo apt-get install -y mosquitto mosquitto-clients python3-venv python3-pip nodejs npm curl ca-certificates
sudo apt-get install -y chromium-browser 2>/dev/null || sudo apt-get install -y chromium || true

echo "=== [2/8] Konfigurasi & jalankan Mosquitto MQTT Broker ==="
sudo cp "$REPO_DIR/broker/mosquitto.conf" /etc/mosquitto/conf.d/smart-greenhouse.conf
sudo systemctl enable --now mosquitto

echo "=== [3/8] Setup Python venv (Backend + USB Auto-Connect + Web Flasher) ==="
python3 -m venv "$REPO_DIR/.venv"
"$REPO_DIR/.venv/bin/pip" install --upgrade pip
"$REPO_DIR/.venv/bin/pip" install -r "$REPO_DIR/backend/requirements.txt"
"$REPO_DIR/.venv/bin/pip" install esptool || true

# Izinkan user mengakses port USB Serial ESP32 (/dev/ttyUSB*, /dev/ttyACM*)
sudo usermod -a -G dialout "$RUN_USER"

echo "=== [4/8] Build React PWA Frontend ==="
cd "$REPO_DIR/frontend"
npm install
npm run build
cd "$REPO_DIR"

echo "=== [5/8] Pasang & jalankan systemd service (Auto-Start saat boot) ==="
sed -e "s|__REPO_DIR__|$REPO_DIR|g" -e "s|__USER__|$RUN_USER|g" \
  "$REPO_DIR/deploy/raspberry-pi/smart-greenhouse-backend.service" | \
  sudo tee /etc/systemd/system/smart-greenhouse-backend.service > /dev/null

# Nonaktifkan bridge terpisah lama agar tidak rebutan port USB dengan backend
sudo systemctl disable --now smart-greenhouse-bridge.service 2>/dev/null || true

sudo systemctl daemon-reload
sudo systemctl enable --now smart-greenhouse-backend.service

echo "=== [6/8] Set hostname lokal (smartgh.local) & Autostart Chromium App/Kiosk Mode ==="
sudo hostnamectl set-hostname smartgh || true
AUTOSTART_DIR="/home/${RUN_USER}/.config/autostart"
mkdir -p "$AUTOSTART_DIR"
cp "$REPO_DIR/deploy/raspberry-pi/kiosk.desktop" "$AUTOSTART_DIR/smart-greenhouse-kiosk.desktop"
chown -R "${RUN_USER}:${RUN_USER}" "$AUTOSTART_DIR"

echo "=== [7/8] Install Cloudflare Tunnel (cloudflared) untuk akses online https://${DOMAIN} ==="
sudo mkdir -p --mode=0755 /usr/share/keyrings
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' | \
  sudo tee /etc/apt/sources.list.d/cloudflared.list >/dev/null
sudo apt-get update
sudo apt-get install -y cloudflared

if [[ -z "$CF_TUNNEL_TOKEN" && -t 0 ]]; then
  echo ""
  read -r -p "Masukkan Cloudflare Tunnel Token untuk ${DOMAIN} (Enter untuk lewati dulu): " CF_TUNNEL_TOKEN || true
fi

if [[ -n "$CF_TUNNEL_TOKEN" ]]; then
  sudo cloudflared service uninstall 2>/dev/null || true
  sudo cloudflared service install "$CF_TUNNEL_TOKEN"
  sudo systemctl enable --now cloudflared
  echo "Cloudflare Tunnel AKTIF -> https://${DOMAIN} otomatis online saat internet tersambung."
else
  echo "Melewati registrasi token cloudflared. Jalankan nanti: sudo cloudflared service install <TOKEN>"
fi

echo "=== [8/8] Setup Akses Offline https://${DOMAIN} (Split-DNS + Caddy Reverse Proxy) ==="
SETUP_OFFLINE_DOMAIN="n"
if [[ -n "$CF_API_TOKEN" ]]; then
  SETUP_OFFLINE_DOMAIN="y"
elif [[ -t 0 ]]; then
  read -r -p "Aktifkan juga https://${DOMAIN} untuk akses OFFLINE di Wi-Fi lokal (dnsmasq + Caddy)? [y/N]: " SETUP_OFFLINE_DOMAIN || true
fi

if [[ "${SETUP_OFFLINE_DOMAIN,,}" == "y" ]]; then
  sudo DOMAIN="$DOMAIN" CF_API_TOKEN="$CF_API_TOKEN" bash "$REPO_DIR/deploy/raspberry-pi/setup-smartgh-domain.sh"
fi

LOCAL_IP="$(hostname -I | awk '{print $1}')"
echo ""
echo "============================================================"
echo " INSTALASI SELESAI — SMART GREENHOUSE SIAP DIGUNAKAN!"
echo " - Layar Pi 5 (Kiosk App) : http://localhost:8000"
echo " - Wi-Fi Lokal (Offline)  : http://smartgh.local:8000 (atau http://${LOCAL_IP}:8000)"
echo " - Akses Online           : https://${DOMAIN}"
echo " - Login Default          : username 'admin'"
echo ""
echo " Jalankan 'sudo reboot' agar akses USB ESP32 (dialout) & Kiosk App langsung aktif."
echo "============================================================"
