#!/usr/bin/env bash
set -euo pipefail

# Pastikan /usr/sbin dan /sbin selalu ada di PATH (systemd & sudo -n)
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:${PATH:-}"

# Smart Greenhouse — Auto-Hotspot Fallback Daemon untuk Raspberry Pi 5 (NetworkManager + dedicated dnsmasq)
# Mode penggunaan:
#   wifi-hotspot-fallback.sh                  -> jalankan daemon pemantau Wi-Fi / internet
#   wifi-hotspot-fallback.sh --start-hotspot  -> aktifkan Hotspot Offline + DHCP/DNS 10.42.0.1 sekarang
#   wifi-hotspot-fallback.sh --stop-hotspot   -> matikan Hotspot Offline & dnsmasq cadangan
#   wifi-hotspot-fallback.sh --ensure-dhcp    -> pastikan IP 10.42.0.1 & DHCP aktif jika sedang mode Hotspot

AP_CON_NAME="${AP_CON_NAME:-SmartGreenhouse-AP}"
AP_SSID="${AP_SSID:-SmartGreenhouse}"
AP_PASS="${AP_PASS:-smartgh423}"
AP_IP="${AP_IP:-10.42.0.1}"
DOMAIN="${DOMAIN:-smartgh.web.id}"
IFACE="${IFACE:-wlan0}"
MAX_NET_FAILS="${MAX_NET_FAILS:-4}"

PID_FILE="/run/smartgh-hotspot-dnsmasq.pid"
LEASE_FILE="/tmp/smartgh-hotspot.leases"
LOG_FILE="/tmp/smartgh-hotspot-dnsmasq.log"

NET_FAIL_COUNT=0

find_dnsmasq() {
  if [[ -x /usr/sbin/dnsmasq ]]; then
    echo "/usr/sbin/dnsmasq"
  elif command -v dnsmasq >/dev/null 2>&1; then
    command -v dnsmasq
  else
    echo ""
  fi
}

ensure_ap_profile() {
  if ! nmcli -t -f NAME connection show | grep -Fxq "$AP_CON_NAME"; then
    nmcli connection add type wifi ifname "$IFACE" con-name "$AP_CON_NAME" autoconnect no ssid "$AP_SSID" >/dev/null
  fi
  # Gunakan ipv4.method manual + dnsmasq khusus wlan0 agar DHCP tidak pernah gagal karena bug NM shared/nftables
  nmcli connection modify "$AP_CON_NAME" \
    802-11-wireless.mode ap \
    802-11-wireless.band bg \
    802-11-wireless.ssid "$AP_SSID" \
    802-11-wireless-security.key-mgmt wpa-psk \
    802-11-wireless-security.psk "$AP_PASS" \
    ipv4.method manual \
    ipv4.addresses "${AP_IP}/24" \
    ipv4.gateway "" \
    ipv4.dns "" \
    ipv6.method ignore \
    connection.autoconnect no >/dev/null
}

stop_hotspot_dnsmasq() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]]; then
      kill "$pid" 2>/dev/null || true
      sleep 0.3
      kill -9 "$pid" 2>/dev/null || true
    fi
    rm -f "$PID_FILE"
  fi
  pkill -f "smartgh-hotspot-dnsmasq.pid" 2>/dev/null || true
}

is_hotspot_dhcp_running() {
  if [[ -f "$PID_FILE" ]]; then
    local pid
    pid="$(cat "$PID_FILE" 2>/dev/null || true)"
    if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  if ss -uln 2>/dev/null | grep -qE '[:.]67[[:space:]]'; then
    return 0
  fi
  return 1
}

ensure_hotspot_firewall() {
  # Jika firewall UFW aktif (policy DROP), izinkan DHCP (67/udp), DNS (53), HTTP/HTTPS/8000, & subnet Hotspot 10.42.0.0/24
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi "Status: active"; then
    ufw allow in on "$IFACE" to any port 67 proto udp >/dev/null 2>&1 || true
    ufw allow in on "$IFACE" to any port 53 >/dev/null 2>&1 || true
    ufw allow from 10.42.0.0/24 >/dev/null 2>&1 || true
    ufw allow 80/tcp >/dev/null 2>&1 || true
    ufw allow 443/tcp >/dev/null 2>&1 || true
    ufw allow 8000/tcp >/dev/null 2>&1 || true
  fi
}

ensure_hotspot_dhcp_alive() {
  ensure_hotspot_firewall
  # 1. Pastikan wlan0 benar-benar memiliki IP 10.42.0.1/24
  if ! ip -4 addr show dev "$IFACE" 2>/dev/null | grep -q "${AP_IP}/"; then
    echo "[wifi-fallback] Memasang IP ${AP_IP}/24 pada ${IFACE}..."
    ip addr replace "${AP_IP}/24" dev "$IFACE" 2>/dev/null || true
  fi

  # 2. Jika DHCP sudah hidup, tidak perlu restart
  if is_hotspot_dhcp_running; then
    return 0
  fi

  local dnsmasq_bin
  dnsmasq_bin="$(find_dnsmasq)"
  if [[ -z "$dnsmasq_bin" ]]; then
    echo "[wifi-fallback] ERROR: binary dnsmasq tidak ditemukan di sistem!"
    return 1
  fi

  # Hentikan dnsmasq sistem agar port 53 & 67 bebas untuk Hotspot
  systemctl stop dnsmasq 2>/dev/null || true
  stop_hotspot_dnsmasq
  sleep 0.5

  echo "[wifi-fallback] Menyalakan dedicated dnsmasq (DHCP 10.42.0.10-200 + DNS lokal) di ${IFACE}..."
  if "$dnsmasq_bin" \
    --user=root \
    --conf-file=/dev/null \
    --no-hosts \
    --no-resolv \
    --interface="$IFACE" \
    --bind-interfaces \
    --except-interface=lo \
    --dhcp-authoritative \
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
    --pid-file="$PID_FILE" \
    --dhcp-leasefile="$LEASE_FILE" \
    --log-facility="$LOG_FILE"; then
    echo "[wifi-fallback] DHCP + DNS Hotspot aktif di ${IFACE} (${AP_IP})."
    return 0
  fi

  # Fallback darurat: jika port 53 dipakai proses lain, tetap nyalakan DHCP-only (--port=0) agar laptop pasti dapat IP 10.42.0.x!
  echo "[wifi-fallback] Port 53 sedang terpakai — menyalakan dnsmasq mode DHCP-only (--port=0) di ${IFACE}..."
  "$dnsmasq_bin" \
    --user=root \
    --conf-file=/dev/null \
    --no-hosts \
    --port=0 \
    --interface="$IFACE" \
    --bind-interfaces \
    --except-interface=lo \
    --dhcp-authoritative \
    --dhcp-range=10.42.0.10,10.42.0.200,255.255.255.0,12h \
    --dhcp-option=option:router,"$AP_IP" \
    --pid-file="$PID_FILE" \
    --dhcp-leasefile="$LEASE_FILE" \
    --log-facility="$LOG_FILE" || true
}

notify_hotspot_buzzer() {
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
  if curl -fsS -m 4 "https://1.1.1.1/cdn-cgi/trace" >/dev/null 2>&1; then
    return 0
  fi
  if ping -c 1 -W 3 1.1.1.1 >/dev/null 2>&1; then
    return 0
  fi
  return 1
}

start_hotspot() {
  local send_buzzer="${1:-1}"
  echo "[wifi-fallback] Mengaktifkan Hotspot Offline '${AP_SSID}' (${AP_IP})..."
  ensure_ap_profile
  systemctl stop dnsmasq 2>/dev/null || true
  stop_hotspot_dnsmasq
  nmcli connection down "$AP_CON_NAME" >/dev/null 2>&1 || true
  nmcli connection up "$AP_CON_NAME" >/dev/null 2>&1 || true
  sleep 1
  ensure_hotspot_dhcp_alive
  # Pastikan backend & Caddy aktif melayani 10.42.0.1 (port 80/443/8000)
  systemctl start smart-greenhouse-backend.service 2>/dev/null || true
  systemctl start caddy.service 2>/dev/null || true
  if [[ "$send_buzzer" == "1" ]]; then
    notify_hotspot_buzzer
  fi
}

stop_hotspot() {
  stop_hotspot_dnsmasq
  nmcli connection down "$AP_CON_NAME" >/dev/null 2>&1 || true
}

sync_client_dnsmasq() {
  stop_hotspot_dnsmasq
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

# Mode CLI sekali jalan (dipanggil dari backend wifi_manager.py)
case "${1:-}" in
  --start-hotspot)
    start_hotspot 0
    exit 0
    ;;
  --stop-hotspot)
    stop_hotspot
    exit 0
    ;;
  --ensure-dhcp)
    ensure_hotspot_dhcp_alive
    exit 0
    ;;
esac

# Mode Daemon Pemantau Berkelanjutan
ensure_ap_profile || true

# Jika saat daemon start/restart Pi sudah berada di mode Hotspot, langsung pastikan DHCP sehat tanpa tunggu 22 detik!
INIT_LINE="$(nmcli -t -f DEVICE,STATE,CONNECTION dev status 2>/dev/null | grep "^${IFACE}:" || true)"
if [[ "$(echo "$INIT_LINE" | cut -d: -f3)" == "$AP_CON_NAME" ]]; then
  ensure_hotspot_dhcp_alive || true
else
  # Beri jeda awal saat boot agar Raspberry Pi sempat menyambung ke Wi-Fi tersimpan terlebih dahulu
  sleep 22
fi

while true; do
  if ! command -v nmcli >/dev/null 2>&1; then
    sleep 30
    continue
  fi

  WLAN_LINE="$(nmcli -t -f DEVICE,STATE,CONNECTION dev status 2>/dev/null | grep "^${IFACE}:" || true)"
  WLAN_STATE="$(echo "$WLAN_LINE" | cut -d: -f2)"
  WLAN_CON="$(echo "$WLAN_LINE" | cut -d: -f3)"

  if [[ "$WLAN_STATE" == "connected" ]]; then
    if [[ "$WLAN_CON" == "$AP_CON_NAME" ]]; then
      ensure_hotspot_dhcp_alive || true
      NET_FAIL_COUNT=0
      sleep 15
      continue
    else
      sync_client_dnsmasq
      if check_internet_alive; then
        NET_FAIL_COUNT=0
      else
        NET_FAIL_COUNT=$((NET_FAIL_COUNT + 1))
        echo "[wifi-fallback] Wi-Fi '${WLAN_CON}' tersambung tetapi internet gagal (${NET_FAIL_COUNT}/${MAX_NET_FAILS})."
        if [[ "$NET_FAIL_COUNT" -ge "$MAX_NET_FAILS" ]]; then
          echo "[wifi-fallback] Internet macet terlalu lama — beralih ke Hotspot Offline '${AP_SSID}'."
          NET_FAIL_COUNT=0
          start_hotspot 1
        fi
      fi
      sleep 20
      continue
    fi
  fi

  if [[ "$WLAN_STATE" == connecting* ]]; then
    sleep 10
    continue
  fi

  ETH_STATE="$(nmcli -t -f DEVICE,STATE dev status 2>/dev/null | grep '^eth0:' | cut -d: -f2 || true)"
  if [[ "$ETH_STATE" == "connected" ]]; then
    NET_FAIL_COUNT=0
    sync_client_dnsmasq
    sleep 20
    continue
  fi

  nmcli device wifi rescan ifname "$IFACE" >/dev/null 2>&1 || true
  sleep 8

  WLAN_LINE_AFTER="$(nmcli -t -f DEVICE,STATE,CONNECTION dev status 2>/dev/null | grep "^${IFACE}:" || true)"
  WLAN_STATE_AFTER="$(echo "$WLAN_LINE_AFTER" | cut -d: -f2)"
  if [[ "$WLAN_STATE_AFTER" != "connected" && "$WLAN_STATE_AFTER" != connecting* ]]; then
    NET_FAIL_COUNT=0
    start_hotspot 1
  fi

  sleep 20
done
