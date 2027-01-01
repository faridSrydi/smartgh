#!/usr/bin/env bash
set -euo pipefail

# Smart Greenhouse — Auto-Hotspot Fallback Daemon untuk Raspberry Pi 5 (NetworkManager)
# Jika:
#   1. Tidak ada Wi-Fi dikenal / di luar jangkauan, ATAU
#   2. Wi-Fi terhubung tapi internet/router macet selama ~80 detik (4x cek gagal berturut-turut)
# maka Raspberry Pi otomatis menyalakan Hotspot Offline:
#   SSID     : SmartGreenhouse
#   Password : smartgh423
#   Alamat   : https://smartgh.web.id (atau http://10.42.0.1:8000)
# sekaligus membunyikan buzzer ESP32 #1 sebagai tanda suara Hotspot aktif!

AP_CON_NAME="${AP_CON_NAME:-SmartGreenhouse-AP}"
AP_SSID="${AP_SSID:-SmartGreenhouse}"
AP_PASS="${AP_PASS:-smartgh423}"
AP_IP="${AP_IP:-10.42.0.1}"
DOMAIN="${DOMAIN:-smartgh.web.id}"
IFACE="${IFACE:-wlan0}"
MAX_NET_FAILS="${MAX_NET_FAILS:-4}"

NET_FAIL_COUNT=0

ensure_ap_dns_config() {
  mkdir -p /etc/NetworkManager/dnsmasq-shared.d
  cat > /etc/NetworkManager/dnsmasq-shared.d/smartgh-hotspot.conf <<EOF
# Arahkan domain Smart Greenhouse ke IP Hotspot Pi saat mode offline tanpa Wi-Fi
address=/${DOMAIN}/${AP_IP}
address=/www.${DOMAIN}/${AP_IP}
address=/smartgh.local/${AP_IP}
address=/smartgh/${AP_IP}

# Matikan DNS-over-HTTPS (DoH) & Private Relay agar browser langsung memakai DNS lokal Pi
address=/use-application-dns.net/
address=/mask.icloud.com/
address=/mask-h2.icloud.com/
local-ttl=5
EOF
}

stop_fallback_ap_dnsmasq() {
  if [[ -f /run/smartgh-hotspot-dnsmasq.pid ]]; then
    local pid
    pid="$(cat /run/smartgh-hotspot-dnsmasq.pid 2>/dev/null || true)"
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
    fi
    rm -f /run/smartgh-hotspot-dnsmasq.pid
  fi
}

ensure_hotspot_dhcp_alive() {
  # Pastikan wlan0 benar-benar memiliki IP 10.42.0.1/24
  if ! ip -4 addr show dev "$IFACE" 2>/dev/null | grep -q "${AP_IP}/"; then
    echo "[wifi-fallback] IP ${AP_IP} belum terpasang di ${IFACE} — memasang manual..."
    ip addr replace "${AP_IP}/24" dev "$IFACE" 2>/dev/null || true
  fi

  # Cek apakah server DHCP (UDP port 67) sudah aktif melayani klien Hotspot
  if ss -uln 2>/dev/null | grep -qE '[:.]67\s'; then
    return 0
  fi

  echo "[wifi-fallback] PERINGATAN: DHCP internal NetworkManager (port 67) tidak aktif! Menyalakan dnsmasq cadangan di ${IFACE}..."
  systemctl stop dnsmasq 2>/dev/null || true
  stop_fallback_ap_dnsmasq
  sleep 1
  if command -v dnsmasq >/dev/null 2>&1; then
    dnsmasq \
      --interface="$IFACE" \
      --bind-interfaces \
      --listen-address="$AP_IP" \
      --except-interface=lo \
      --dhcp-range=10.42.0.10,10.42.0.200,255.255.255.0,12h \
      --dhcp-option=option:router,"$AP_IP" \
      --dhcp-option=option:dns-server,"$AP_IP" \
      --address="/${DOMAIN}/${AP_IP}" \
      --address="/www.${DOMAIN}/${AP_IP}" \
      --address="/smartgh.local/${AP_IP}" \
      --address="/smartgh/${AP_IP}" \
      --address="/use-application-dns.net/" \
      --address="/mask.icloud.com/" \
      --address="/mask-h2.icloud.com/" \
      --local-ttl=5 \
      --no-resolv \
      --pid-file=/run/smartgh-hotspot-dnsmasq.pid \
      --dhcp-leasefile=/tmp/smartgh-hotspot.leases || true
  fi
}

ensure_ap_profile() {
  if ! nmcli -t -f NAME connection show | grep -Fxq "$AP_CON_NAME"; then
    nmcli connection add type wifi ifname "$IFACE" con-name "$AP_CON_NAME" autoconnect no ssid "$AP_SSID" >/dev/null
  fi
  nmcli connection modify "$AP_CON_NAME" \
    802-11-wireless.mode ap \
    802-11-wireless.band bg \
    802-11-wireless.ssid "$AP_SSID" \
    802-11-wireless-security.key-mgmt wpa-psk \
    802-11-wireless-security.psk "$AP_PASS" \
    ipv4.method shared \
    ipv4.addresses "${AP_IP}/24" \
    ipv6.method ignore \
    connection.autoconnect no >/dev/null
}

notify_hotspot_buzzer() {
  # Panggil hook lokal FastAPI agar ESP32 #1 membunyikan nada Hotspot Aktif & menampilkan info di LCD
  for _ in 1 2 3; do
    if curl -fsS -m 4 -X POST "http://127.0.0.1:8000/api/system/hotspot-notify" >/dev/null 2>&1; then
      echo "[wifi-fallback] Notifikasi buzzer Hotspot terkirim ke ESP32 #1."
      return 0
    fi
    sleep 2
  done
  return 0
}

check_internet_alive() {
  # Cek cepat ke Cloudflare edge (1.1.1.1) — ringan & tidak tergantung DNS lokal
  if curl -fsS -m 4 "https://1.1.1.1/cdn-cgi/trace" >/dev/null 2>&1; then
    return 0
  fi
  if ping -c 1 -W 3 1.1.1.1 >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

start_hotspot() {
  echo "[wifi-fallback] Mengaktifkan Hotspot Offline '${AP_SSID}' (${AP_IP})..."
  ensure_ap_dns_config
  ensure_ap_profile
  # Hentikan dnsmasq sistem & cadangan agar port 53/67 benar-benar bebas sebelum AP menyala
  systemctl stop dnsmasq 2>/dev/null || true
  stop_fallback_ap_dnsmasq
  sleep 1
  nmcli connection down "$AP_CON_NAME" >/dev/null 2>&1 || true
  nmcli connection up "$AP_CON_NAME" >/dev/null 2>&1 || true
  sleep 2
  # Pastikan IP 10.42.0.1 dan server DHCP (port 67) benar-benar hidup agar laptop/HP selalu dapat IP!
  ensure_hotspot_dhcp_alive
  # Pastikan backend & Caddy aktif melayani 10.42.0.1 (port 80/443/8000)
  systemctl start smart-greenhouse-backend.service 2>/dev/null || true
  systemctl start caddy.service 2>/dev/null || true
  notify_hotspot_buzzer
}

sync_client_dnsmasq() {
  stop_fallback_ap_dnsmasq
  local current_ip
  current_ip="$(hostname -I | awk '{print $1}')"
  if [[ -n "$current_ip" && "$current_ip" != "$AP_IP" && -f /etc/dnsmasq.d/smartgh.conf ]]; then
    if ! grep -q "address=/${DOMAIN}/${current_ip}" /etc/dnsmasq.d/smartgh.conf; then
      sed -i "s|address=/${DOMAIN}/.*|address=/${DOMAIN}/${current_ip}|g" /etc/dnsmasq.d/smartgh.conf || true
      sed -i "s|address=/www.${DOMAIN}/.*|address=/www.${DOMAIN}/${current_ip}|g" /etc/dnsmasq.d/smartgh.conf || true
      systemctl restart dnsmasq 2>/dev/null || true
    elif ! systemctl is-active --quiet dnsmasq; then
      systemctl start dnsmasq 2>/dev/null || true
    fi
  fi
}

ensure_ap_dns_config
ensure_ap_profile || true

# Beri jeda awal saat boot agar Raspberry Pi sempat menyambung ke Wi-Fi tersimpan terlebih dahulu
sleep 22

while true; do
  if ! command -v nmcli >/dev/null 2>&1; then
    sleep 30
    continue
  fi

  # Cek status wlan0 saat ini
  WLAN_LINE="$(nmcli -t -f DEVICE,STATE,CONNECTION dev status 2>/dev/null | grep "^${IFACE}:" || true)"
  WLAN_STATE="$(echo "$WLAN_LINE" | cut -d: -f2)"
  WLAN_CON="$(echo "$WLAN_LINE" | cut -d: -f3)"

  if [[ "$WLAN_STATE" == "connected" ]]; then
    if [[ "$WLAN_CON" == "$AP_CON_NAME" ]]; then
      # Sedang dalam mode Hotspot; pastikan DHCP & IP 10.42.0.1 selalu sehat
      ensure_hotspot_dhcp_alive
      NET_FAIL_COUNT=0
      sleep 20
      continue
    else
      # Terhubung ke Wi-Fi normal — pastikan dnsmasq lokal sinkron, lalu cek internet
      sync_client_dnsmasq
      if check_internet_alive; then
        NET_FAIL_COUNT=0
      else
        NET_FAIL_COUNT=$((NET_FAIL_COUNT + 1))
        echo "[wifi-fallback] Wi-Fi '${WLAN_CON}' tersambung tetapi internet gagal (${NET_FAIL_COUNT}/${MAX_NET_FAILS})."
        if [[ "$NET_FAIL_COUNT" -ge "$MAX_NET_FAILS" ]]; then
          echo "[wifi-fallback] Internet macet terlalu lama — beralih ke Hotspot Offline '${AP_SSID}'."
          NET_FAIL_COUNT=0
          start_hotspot
        fi
      fi
      sleep 20
      continue
    fi
  fi

  # Jika sedang mencoba menyambung (connecting), beri waktu tambahan
  if [[ "$WLAN_STATE" == connecting* ]]; then
    sleep 10
    continue
  fi

  # Jika ada kabel LAN Ethernet aktif, tidak perlu memaksa hotspot
  ETH_STATE="$(nmcli -t -f DEVICE,STATE dev status 2>/dev/null | grep '^eth0:' | cut -d: -f2 || true)"
  if [[ "$ETH_STATE" == "connected" ]]; then
    NET_FAIL_COUNT=0
    sync_client_dnsmasq
    sleep 20
    continue
  fi

  # Tidak ada Wi-Fi & tidak ada Ethernet -> coba rescan/autoconnect sebentar, jika tetap kosong nyalakan Hotspot!
  nmcli device wifi rescan ifname "$IFACE" >/dev/null 2>&1 || true
  sleep 8

  WLAN_LINE_AFTER="$(nmcli -t -f DEVICE,STATE,CONNECTION dev status 2>/dev/null | grep "^${IFACE}:" || true)"
  WLAN_STATE_AFTER="$(echo "$WLAN_LINE_AFTER" | cut -d: -f2)"
  if [[ "$WLAN_STATE_AFTER" != "connected" && "$WLAN_STATE_AFTER" != connecting* ]]; then
    NET_FAIL_COUNT=0
    start_hotspot
  fi

  sleep 20
done
