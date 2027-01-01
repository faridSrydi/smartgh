#!/usr/bin/env bash
set -euo pipefail

# Smart Greenhouse — Auto-Hotspot Fallback Daemon untuk Raspberry Pi 5 (NetworkManager)
# Jika tidak ada Wi-Fi dikenal selama ~25 detik, otomatis memancarkan Hotspot:
#   SSID     : SmartGreenhouse
#   Password : smartgh423
#   Alamat   : https://smartgh.web.id (atau http://10.42.0.1:8000)

AP_CON_NAME="${AP_CON_NAME:-SmartGreenhouse-AP}"
AP_SSID="${AP_SSID:-SmartGreenhouse}"
AP_PASS="${AP_PASS:-smartgh423}"
AP_IP="${AP_IP:-10.42.0.1}"
DOMAIN="${DOMAIN:-smartgh.web.id}"
IFACE="${IFACE:-wlan0}"

ensure_ap_dns_config() {
  mkdir -p /etc/NetworkManager/dnsmasq-shared.d
  cat > /etc/NetworkManager/dnsmasq-shared.d/smartgh-hotspot.conf <<EOF
# Arahkan domain Smart Greenhouse ke IP Hotspot Pi saat mode offline tanpa Wi-Fi
address=/${DOMAIN}/${AP_IP}
address=/www.${DOMAIN}/${AP_IP}
EOF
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

start_hotspot() {
  echo "[wifi-fallback] Tidak ada Wi-Fi tersambung — mengaktifkan Hotspot '${AP_SSID}' (${AP_IP})..."
  ensure_ap_dns_config
  ensure_ap_profile
  # Hentikan dnsmasq sistem sementara agar dnsmasq internal NetworkManager bisa bind port 53 di 10.42.0.1
  systemctl stop dnsmasq 2>/dev/null || true
  nmcli connection up "$AP_CON_NAME" >/dev/null 2>&1 || true
}

sync_client_dnsmasq() {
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
      # Sedang dalam mode Hotspot; biarkan tetap aktif agar operator bisa mengakses dashboard & memilih Wi-Fi
      sleep 20
      continue
    else
      # Terhubung ke Wi-Fi normal! Pastikan dnsmasq lokal sinkron dengan IP terbaru
      sync_client_dnsmasq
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
    start_hotspot
  fi

  sleep 20
done
