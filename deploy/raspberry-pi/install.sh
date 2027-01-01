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
CF_TUNNEL_TOKEN="${CF_TUNNEL_TOKEN:-eyJhIjoiNjA3ZjkwNTYzYjQyYWMxZDg0YzE0ZTIxYWJhYzVkNTAiLCJ0IjoiMzc5NzZkNTItYWJiOS00ZTJhLWIxMmUtMTNkYTViM2QwZmZhIiwicyI6IlkyTTVaR1l4TVRZdFl6UTJOeTAwTmpnekxXRTFNRGN0T1dKa09XWm1Oall3T1RZeiJ9}"
CF_API_TOKEN="${CF_API_TOKEN:-cfut_OEymeKrpBgLoW1YD8wChr32jsl2XNV1whaghxrn8a57bddd7}"

echo "============================================================"
echo " Smart Greenhouse — 1-Command Installer (Raspberry Pi 5)"
echo " Domain : https://${DOMAIN} (Online & Offline)"
echo " Repo   : ${REPO_DIR}"
echo " User   : ${RUN_USER}"
echo "============================================================"

echo "=== [1/8] Install paket sistem (Mosquitto, Python3, Node.js, Chromium, curl) ==="
# Pastikan hostname lokal terdaftar di /etc/hosts agar sudo tidak memunculkan warning
CURR_HOST="$(hostname)"
if ! grep -qE "\b${CURR_HOST}\b" /etc/hosts; then
  echo "127.0.1.1 ${CURR_HOST}" | sudo tee -a /etc/hosts >/dev/null
fi
if ! grep -qE "\bsmartgh\b" /etc/hosts; then
  echo "127.0.1.1 smartgh" | sudo tee -a /etc/hosts >/dev/null
fi

sudo apt-get update
sudo apt-get install -y mosquitto mosquitto-clients python3-venv python3-pip nodejs npm curl ca-certificates
sudo apt-get install -y chromium-browser 2>/dev/null || sudo apt-get install -y chromium || true

echo "=== [2/8] Konfigurasi & jalankan Mosquitto MQTT Broker ==="
sudo tee /etc/mosquitto/conf.d/smart-greenhouse.conf >/dev/null <<'EOF'
listener 1883 0.0.0.0
allow_anonymous true
EOF
sudo systemctl enable mosquitto
sudo systemctl restart mosquitto

echo "=== [3/8] Setup Python venv (Backend + USB Auto-Connect + Web Flasher) ==="
python3 -m venv "$REPO_DIR/.venv"
"$REPO_DIR/.venv/bin/pip" install --upgrade pip
"$REPO_DIR/.venv/bin/pip" install -r "$REPO_DIR/backend/requirements.txt"
"$REPO_DIR/.venv/bin/pip" install esptool || true

# Izinkan user mengakses port USB Serial ESP32 (/dev/ttyUSB*, /dev/ttyACM*)
sudo usermod -a -G dialout "$RUN_USER"

# Pasang aturan udev anti-reset ESP32 (cegah ModemManager & HUPCL mereset ESP32 saat boot)
if [[ -f "$REPO_DIR/deploy/raspberry-pi/99-esp32-no-reset.rules" ]]; then
  sudo cp "$REPO_DIR/deploy/raspberry-pi/99-esp32-no-reset.rules" /etc/udev/rules.d/99-esp32-no-reset.rules
  sudo udevadm control --reload-rules || true
  sudo udevadm trigger --subsystem-match=tty || true
fi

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

# Pasang service Auto-Hotspot Fallback (otomatis memancarkan Wi-Fi 'SmartGreenhouse' bila tidak ada Wi-Fi)
if [[ -f "$REPO_DIR/deploy/raspberry-pi/smartgh-wifi-fallback.service" ]]; then
  chmod +x "$REPO_DIR/deploy/raspberry-pi/wifi-hotspot-fallback.sh"
  sed -e "s|__REPO_DIR__|$REPO_DIR|g" \
    "$REPO_DIR/deploy/raspberry-pi/smartgh-wifi-fallback.service" | \
    sudo tee /etc/systemd/system/smartgh-wifi-fallback.service > /dev/null
  sudo systemctl daemon-reload
  sudo systemctl enable --now smartgh-wifi-fallback.service || true
fi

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

if [[ -n "$CF_TUNNEL_TOKEN" ]]; then
  sudo cloudflared service uninstall 2>/dev/null || true
  sudo cloudflared service install "$CF_TUNNEL_TOKEN"
  sudo systemctl enable --now cloudflared
  echo "Cloudflare Tunnel AKTIF -> https://${DOMAIN} otomatis online saat internet tersambung."
fi

echo "=== [8/8] Pasang Akses Offline ${DOMAIN} (dnsmasq Split-DNS + Caddy Reverse Proxy) ==="
sudo NONINTERACTIVE=1 DOMAIN="$DOMAIN" CF_API_TOKEN="$CF_API_TOKEN" bash "$REPO_DIR/deploy/raspberry-pi/setup-smartgh-domain.sh"

LOCAL_IP="$(hostname -I | awk '{print $1}')"
echo ""
echo "============================================================"
echo " INSTALASI SELESAI — SMART GREENHOUSE SIAP DIGUNAKAN!"
echo " - Layar Pi 5 (Kiosk App) : http://localhost:8000"
echo " - Online (Internet)      : https://${DOMAIN}"
echo " - Offline (Wi-Fi Lokal)  : http://${DOMAIN} (atau https://${DOMAIN} jika CF_API_TOKEN diisi)"
echo " - Cadangan Lokal         : http://smartgh.local:8000 (http://${LOCAL_IP}:8000)"
echo " - Login Default          : username 'admin'"
echo ""
echo " PENTING UNTUK OFFLINE '${DOMAIN}' DI HP:"
echo " Atur Primary DNS di Router Wi-Fi lokal ke IP Pi 5: ${LOCAL_IP}"
echo " lalu jalankan 'sudo reboot'."
echo "============================================================"
