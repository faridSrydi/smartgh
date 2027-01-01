#!/usr/bin/env bash
set -euo pipefail

# Smart Greenhouse — Setup 1 Domain "https://smartgh.web.id" untuk Online & Offline (Split-DNS + Caddy HTTPS)
# Jalankan di Raspberry Pi 5 setelah install.sh selesai:
#   sudo bash deploy/raspberry-pi/setup-smartgh-domain.sh
#
# Opsional (biar tidak ditanya interaktif):
#   sudo DOMAIN=smartgh.web.id PI_IP=192.168.1.50 CF_API_TOKEN=xxxx bash deploy/raspberry-pi/setup-smartgh-domain.sh

DOMAIN="${DOMAIN:-smartgh.web.id}"
DETECTED_IP="$(hostname -I | awk '{print $1}')"
PI_IP="${PI_IP:-$DETECTED_IP}"
CF_API_TOKEN="${CF_API_TOKEN:-}"
NONINTERACTIVE="${NONINTERACTIVE:-0}"

if [[ $EUID -ne 0 ]]; then
  echo "Harap jalankan dengan sudo: sudo bash $0"
  exit 1
fi

echo "============================================================"
echo " Setup 1 Domain Online & Offline: ${DOMAIN} (${PI_IP})"
echo "============================================================"
if [[ "$NONINTERACTIVE" != "1" && -t 0 ]]; then
  read -r -p "IP lokal tetap Raspberry Pi 5 [${PI_IP}]: " INPUT_IP || true
  PI_IP="${INPUT_IP:-$PI_IP}"

  if [[ -z "$CF_API_TOKEN" ]]; then
    echo ""
    echo "Untuk sertifikat HTTPS hijau (Let's Encrypt) yang tetap valid saat OFFLINE,"
    echo "buat API Token di dash.cloudflare.com -> My Profile -> API Tokens -> Create Token"
    echo "-> pilih template 'Edit zone DNS' -> pilih zone '${DOMAIN}'."
    read -r -p "Tempel Cloudflare API Token (kosongkan untuk HTTP port 80 dulu): " CF_API_TOKEN || true
  fi
fi

echo ""
echo "=== [1/4] Pasang dnsmasq (Local Split-DNS untuk ${DOMAIN} -> ${PI_IP}) ==="
apt-get update
apt-get install -y dnsmasq curl

# Pastikan port 53 tidak diblokir systemd-resolved jika aktif
if systemctl is-active --quiet systemd-resolved; then
  mkdir -p /etc/systemd/resolved.conf.d
  cat > /etc/systemd/resolved.conf.d/no-stub.conf <<EOF
[Resolve]
DNSStubListener=no
EOF
  systemctl restart systemd-resolved || true
fi

cat > /etc/dnsmasq.d/smartgh.conf <<EOF
# Arahkan ${DOMAIN} ke IP lokal Raspberry Pi 5 di jaringan Wi-Fi lokal
address=/${DOMAIN}/${PI_IP}
address=/www.${DOMAIN}/${PI_IP}

# Domain internet lain tetap diteruskan saat internet aktif
server=1.1.1.1
server=8.8.8.8
cache-size=1000
EOF

systemctl enable dnsmasq
systemctl restart dnsmasq

# Tambahkan juga di /etc/hosts lokal Pi 5
if ! grep -q "${DOMAIN}" /etc/hosts; then
  echo "127.0.0.1 ${DOMAIN}" >> /etc/hosts
fi

echo ""
echo "=== [2/4] Install Caddy (Reverse Proxy Port 80/443 -> localhost:8000) ==="
ARCH="$(uname -m)"
if [[ "$ARCH" == "aarch64" ]]; then
  CADDY_ARCH="arm64"
else
  CADDY_ARCH="arm"
fi

if [[ -n "$CF_API_TOKEN" ]]; then
  echo "Mengunduh Caddy (linux/${CADDY_ARCH}) dengan plugin dns.providers.cloudflare..."
  curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=${CADDY_ARCH}&p=github.com%2Fcaddy-dns%2Fcloudflare" \
    -o /usr/local/bin/caddy
else
  echo "Mengunduh Caddy standar (linux/${CADDY_ARCH})..."
  curl -fsSL "https://caddyserver.com/api/download?os=linux&arch=${CADDY_ARCH}" \
    -o /usr/local/bin/caddy
fi
chmod +x /usr/local/bin/caddy

id -u caddy &>/dev/null || useradd --system --home /var/lib/caddy --create-home --shell /usr/sbin/nologin caddy
mkdir -p /etc/caddy /var/lib/caddy
chown -R caddy:caddy /var/lib/caddy

echo ""
echo "=== [3/4] Tulis konfigurasi Caddyfile untuk ${DOMAIN} ==="
if [[ -n "$CF_API_TOKEN" ]]; then
  cat > /etc/caddy/cloudflare.env <<EOF
CF_API_TOKEN=${CF_API_TOKEN}
EOF
  chmod 600 /etc/caddy/cloudflare.env
  chown caddy:caddy /etc/caddy/cloudflare.env

  cat > /etc/caddy/Caddyfile <<EOF
${DOMAIN}, www.${DOMAIN} {
    tls {
        dns cloudflare {env.CF_API_TOKEN}
        resolvers 1.1.1.1
    }
    reverse_proxy 127.0.0.1:8000
}

http://10.42.0.1, http://smartgh.local, http://smartgh {
    reverse_proxy 127.0.0.1:8000
}
EOF
else
  rm -f /etc/caddy/cloudflare.env
  cat > /etc/caddy/Caddyfile <<EOF
http://${DOMAIN}, http://www.${DOMAIN}, http://10.42.0.1, http://smartgh.local, http://smartgh {
    reverse_proxy 127.0.0.1:8000
}
EOF
fi

echo ""
echo "=== [4/4] Matikan web server lama (nginx/apache2 jika ada) & Jalankan Caddy ==="
systemctl disable --now nginx apache2 2>/dev/null || true
ENV_LINE=""
if [[ -f /etc/caddy/cloudflare.env ]]; then
  ENV_LINE="EnvironmentFile=/etc/caddy/cloudflare.env"
fi

cat > /etc/systemd/system/caddy.service <<EOF
[Unit]
Description=Caddy Reverse Proxy for Smart Greenhouse (${DOMAIN})
After=network-online.target smart-greenhouse-backend.service
Wants=network-online.target

[Service]
Type=notify
User=caddy
Group=caddy
${ENV_LINE}
ExecStart=/usr/local/bin/caddy run --environ --config /etc/caddy/Caddyfile
ExecReload=/usr/local/bin/caddy reload --config /etc/caddy/Caddyfile --force
TimeoutStopSec=5s
AmbientCapabilities=CAP_NET_BIND_SERVICE
Restart=on-failure
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable caddy
systemctl restart caddy

# Jika UFW aktif, buka port lokal & Hotspot (DNS 53, DHCP 67, HTTP 80, HTTPS 443, FastAPI 8000)
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
  ufw allow in on wlan0 to any port 67 proto udp || true
  ufw allow in on wlan0 to any port 53 || true
  ufw allow from 10.42.0.0/24 || true
  ufw allow 53 || true
  ufw allow 80/tcp || true
  ufw allow 443/tcp || true
  ufw allow 8000/tcp || true
fi

echo ""
echo "============================================================"
echo " SELESAI!"
echo " - Online (internet): Cloudflare Tunnel -> https://${DOMAIN}"
echo " - Offline (Wi-Fi lokal): Caddy + dnsmasq -> ${PI_IP} (${DOMAIN})"
echo ""
echo " LANGKAH TERAKHIR DI ROUTER WI-FI GREENHOUSE:"
echo " 1. Kunci IP Raspberry Pi 5 (DHCP Reservation) ke: ${PI_IP}"
echo " 2. Pada menu DHCP/LAN Router, isi Primary DNS = ${PI_IP}"
echo "    (kosongkan Secondary DNS agar HP selalu memakai DNS Pi 5 saat offline)."
echo "============================================================"
