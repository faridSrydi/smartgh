"""Raspberry Pi 5 Wi-Fi & Auto-Hotspot Manager (powered by NetworkManager `nmcli`).

Allows scanning nearby Wi-Fi networks, connecting Raspberry Pi to any new Wi-Fi
directly from the web dashboard, and toggling the offline `SmartGreenhouse` Hotspot
so the dashboard (`https://smartgh.web.id`) works anywhere even with zero Wi-Fi.
"""

from __future__ import annotations

import asyncio
import logging
import shutil
import subprocess
import sys
from typing import Any, Dict, List, Optional

logger = logging.getLogger("wifi_manager")

AP_CON_NAME = "SmartGreenhouse-AP"
AP_SSID = "SmartGreenhouse"
AP_PASS = "smartgh423"
AP_IP = "10.42.0.1"
WIFI_IFACE = "wlan0"


def _find_nmcli() -> Optional[str]:
    found = shutil.which("nmcli")
    if found:
        return found
    for candidate in ("/usr/bin/nmcli", "/bin/nmcli"):
        if shutil.which(candidate):
            return candidate
    return None


def _nmcli_available() -> bool:
    return sys.platform.startswith("linux") and _find_nmcli() is not None


def _run_nmcli(args: List[str], use_sudo: bool = False, timeout: float = 20.0) -> subprocess.CompletedProcess[str]:
    nmcli_bin = _find_nmcli() or "nmcli"
    cmd = (["sudo", "-n", nmcli_bin] if use_sudo else [nmcli_bin]) + args
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout)


def _split_nmcli_escaped(line: str) -> List[str]:
    """Split nmcli `-t` colon-delimited line while respecting `\\:` escapes."""
    parts: List[str] = []
    buf: List[str] = []
    escaped = False
    for ch in line:
        if escaped:
            buf.append(ch)
            escaped = False
        elif ch == "\\":
            escaped = True
        elif ch == ":":
            parts.append("".join(buf))
            buf = []
        else:
            buf.append(ch)
    parts.append("".join(buf))
    return parts


def get_wifi_status_sync() -> Dict[str, Any]:
    base: Dict[str, Any] = {
        "available": False,
        "mode": "unsupported",
        "current_ssid": None,
        "ip_address": None,
        "saved_networks": [],
        "hotspot_ssid": AP_SSID,
        "hotspot_pass": AP_PASS,
        "hotspot_ip": AP_IP,
        "note": "Pengaturan Wi-Fi hanya aktif pada perangkat utama.",
    }
    if not _nmcli_available():
        return base

    base["available"] = True
    base["note"] = ""

    # 1. Check wlan0 state and active connection name
    mode = "disconnected"
    current_ssid: Optional[str] = None
    try:
        dev = _run_nmcli(["-t", "-f", "DEVICE,STATE,CONNECTION", "dev", "status"], timeout=6.0)
        for line in dev.stdout.splitlines():
            cols = _split_nmcli_escaped(line)
            if len(cols) >= 3 and cols[0] == WIFI_IFACE:
                st, con = cols[1], cols[2]
                if st == "connected":
                    if con == AP_CON_NAME:
                        mode = "hotspot"
                        current_ssid = AP_SSID
                    else:
                        mode = "wifi"
                        current_ssid = con or None
                elif st.startswith("connecting"):
                    mode = "connecting"
                    current_ssid = con or None
                break
    except Exception as exc:
        logger.warning("nmcli dev status failed: %s", exc)

    # 2. Get current wlan0 IPv4 address
    ip_address: Optional[str] = None
    try:
        ip_res = _run_nmcli(["-t", "-f", "IP4.ADDRESS", "dev", "show", WIFI_IFACE], timeout=6.0)
        for line in ip_res.stdout.splitlines():
            if "IP4.ADDRESS" in line and ":" in line:
                val = line.split(":", 1)[1].strip()
                if val:
                    ip_address = val.split("/")[0]
                    break
    except Exception:
        pass

    # 3. List saved Wi-Fi connections (excluding SmartGreenhouse-AP)
    saved: List[Dict[str, Any]] = []
    try:
        con_res = _run_nmcli(["-t", "-f", "NAME,TYPE,ACTIVE", "connection", "show"], timeout=6.0)
        for line in con_res.stdout.splitlines():
            cols = _split_nmcli_escaped(line)
            if len(cols) >= 3 and cols[1] == "802-11-wireless":
                name, active = cols[0], cols[2] == "yes"
                if name == AP_CON_NAME:
                    continue
                saved.append({"name": name, "active": active})
    except Exception:
        pass

    base["mode"] = mode
    base["current_ssid"] = current_ssid
    base["ip_address"] = ip_address or (AP_IP if mode == "hotspot" else None)
    base["saved_networks"] = saved
    return base


def scan_wifi_networks_sync() -> List[Dict[str, Any]]:
    if not _nmcli_available():
        return []

    # Trigger rescan (ignore error if currently in AP mode where scan may return cached list)
    try:
        _run_nmcli(["device", "wifi", "rescan", "ifname", WIFI_IFACE], use_sudo=True, timeout=10.0)
    except Exception:
        pass

    res = _run_nmcli(
        ["-t", "-f", "IN-USE,SSID,SIGNAL,SECURITY", "device", "wifi", "list", "ifname", WIFI_IFACE],
        timeout=10.0,
    )
    by_ssid: Dict[str, Dict[str, Any]] = {}
    for line in res.stdout.splitlines():
        cols = _split_nmcli_escaped(line)
        if len(cols) < 4:
            continue
        in_use = cols[0].strip() == "*"
        ssid = cols[1].strip()
        if not ssid or ssid == AP_SSID:
            continue
        try:
            signal = int(cols[2].strip())
        except ValueError:
            signal = 0
        security = cols[3].strip() or "OPEN"

        existing = by_ssid.get(ssid)
        if existing is None or signal > existing["signal"] or in_use:
            by_ssid[ssid] = {
                "ssid": ssid,
                "signal": signal,
                "security": security,
                "in_use": in_use or (existing["in_use"] if existing else False),
            }

    return sorted(by_ssid.values(), key=lambda x: (not x["in_use"], -x["signal"], x["ssid"].lower()))


def connect_wifi_sync(ssid: str, password: str = "") -> Dict[str, Any]:
    if not _nmcli_available():
        raise RuntimeError("Pengaturan Wi-Fi hanya tersedia di Raspberry Pi 5 (Linux NetworkManager).")

    clean_ssid = ssid.strip()
    if not clean_ssid:
        raise ValueError("Nama Wi-Fi (SSID) wajib diisi.")

    # Save profile first so even if switching from Hotspot drops client briefly, Pi connects cleanly
    con_name = clean_ssid
    existing_cons = _run_nmcli(["-t", "-f", "NAME", "connection", "show"], timeout=6.0).stdout.splitlines()
    if con_name in existing_cons:
        if password:
            _run_nmcli(
                [
                    "connection",
                    "modify",
                    con_name,
                    "802-11-wireless-security.key-mgmt",
                    "wpa-psk",
                    "802-11-wireless-security.psk",
                    password,
                    "connection.autoconnect",
                    "yes",
                ],
                use_sudo=True,
                timeout=10.0,
            )
        else:
            _run_nmcli(
                ["connection", "modify", con_name, "connection.autoconnect", "yes"],
                use_sudo=True,
                timeout=10.0,
            )
    else:
        add_args = [
            "connection",
            "add",
            "type",
            "wifi",
            "con-name",
            con_name,
            "ifname",
            WIFI_IFACE,
            "ssid",
            clean_ssid,
            "connection.autoconnect",
            "yes",
        ]
        if password:
            add_args += ["wifi-sec.key-mgmt", "wpa-psk", "wifi-sec.psk", password]
        add_res = _run_nmcli(add_args, use_sudo=True, timeout=10.0)
        if add_res.returncode != 0:
            raise RuntimeError(f"Gagal menyimpan profil Wi-Fi: {(add_res.stderr or add_res.stdout).strip()}")

    # Bring down Hotspot AP & any fallback dnsmasq if currently active, then connect to target Wi-Fi
    subprocess.run(
        [
            "sudo",
            "-n",
            "bash",
            "-c",
            "if [ -f /run/smartgh-hotspot-dnsmasq.pid ]; then kill $(cat /run/smartgh-hotspot-dnsmasq.pid) 2>/dev/null || true; rm -f /run/smartgh-hotspot-dnsmasq.pid; fi",
        ],
        capture_output=True,
        timeout=5.0,
    )
    _run_nmcli(["connection", "down", AP_CON_NAME], use_sudo=True, timeout=8.0)
    up_res = _run_nmcli(["connection", "up", con_name], use_sudo=True, timeout=25.0)
    if up_res.returncode != 0:
        # Restore hotspot immediately so operator isn't stranded on wrong password!
        _run_nmcli(["connection", "up", AP_CON_NAME], use_sudo=True, timeout=10.0)
        err = (up_res.stderr or up_res.stdout or "Gagal tersambung ke Wi-Fi.").strip()
        raise RuntimeError(f"Gagal menyambung ke '{clean_ssid}': {err}. Hotspot '{AP_SSID}' tetap aktif.")

    status = get_wifi_status_sync()
    # Sync local dnsmasq IP for offline smartgh.web.id on the new Wi-Fi
    new_ip = status.get("ip_address")
    if new_ip and new_ip != AP_IP:
        try:
            subprocess.run(
                [
                    "sudo",
                    "-n",
                    "bash",
                    "-c",
                    f"if [ -f /etc/dnsmasq.d/smartgh.conf ]; then "
                    f"sed -i 's|address=/smartgh.web.id/.*|address=/smartgh.web.id/{new_ip}|g' /etc/dnsmasq.d/smartgh.conf; "
                    f"sed -i 's|address=/www.smartgh.web.id/.*|address=/www.smartgh.web.id/{new_ip}|g' /etc/dnsmasq.d/smartgh.conf; "
                    f"systemctl restart dnsmasq; fi",
                ],
                capture_output=True,
                timeout=8.0,
            )
        except Exception:
            pass

    return {
        "connected": True,
        "ssid": clean_ssid,
        "status": status,
    }


def toggle_hotspot_sync(enable: bool) -> Dict[str, Any]:
    if not _nmcli_available():
        raise RuntimeError("Mode Hotspot hanya tersedia di Raspberry Pi 5 (Linux NetworkManager).")

    if enable:
        # Ensure hotspot DNS mapping (including DoH opt-out) & profile exist, and free port 53/67
        hotspot_dns_conf = (
            f"address=/smartgh.web.id/{AP_IP}\\n"
            f"address=/www.smartgh.web.id/{AP_IP}\\n"
            f"address=/smartgh.local/{AP_IP}\\n"
            f"address=/smartgh/{AP_IP}\\n"
            "address=/use-application-dns.net/\\n"
            "address=/mask.icloud.com/\\n"
            "address=/mask-h2.icloud.com/\\n"
            "local-ttl=5\\n"
        )
        subprocess.run(
            [
                "sudo",
                "-n",
                "bash",
                "-c",
                "mkdir -p /etc/NetworkManager/dnsmasq-shared.d && "
                f"printf '{hotspot_dns_conf}' "
                "> /etc/NetworkManager/dnsmasq-shared.d/smartgh-hotspot.conf && "
                "if [ -f /run/smartgh-hotspot-dnsmasq.pid ]; then kill $(cat /run/smartgh-hotspot-dnsmasq.pid) 2>/dev/null || true; rm -f /run/smartgh-hotspot-dnsmasq.pid; fi; "
                "systemctl stop dnsmasq 2>/dev/null || true; sleep 1",
            ],
            capture_output=True,
            timeout=10.0,
        )
        existing = _run_nmcli(["-t", "-f", "NAME", "connection", "show"], timeout=6.0).stdout.splitlines()
        if AP_CON_NAME not in existing:
            _run_nmcli(
                ["connection", "add", "type", "wifi", "ifname", WIFI_IFACE, "con-name", AP_CON_NAME, "autoconnect", "no", "ssid", AP_SSID],
                use_sudo=True,
                timeout=8.0,
            )
        _run_nmcli(
            [
                "connection", "modify", AP_CON_NAME,
                "802-11-wireless.mode", "ap",
                "802-11-wireless.band", "bg",
                "802-11-wireless.ssid", AP_SSID,
                "802-11-wireless-security.key-mgmt", "wpa-psk",
                "802-11-wireless-security.psk", AP_PASS,
                "ipv4.method", "shared",
                "ipv4.addresses", f"{AP_IP}/24",
                "ipv6.method", "ignore",
                "connection.autoconnect", "no",
            ],
            use_sudo=True,
            timeout=8.0,
        )
        res = _run_nmcli(["connection", "up", AP_CON_NAME], use_sudo=True, timeout=15.0)
        if res.returncode != 0:
            raise RuntimeError(f"Gagal menyalakan Hotspot: {(res.stderr or res.stdout).strip()}")

        # Verify wlan0 has 10.42.0.1 and DHCP (UDP 67) is alive; start fallback dnsmasq if NM didn't
        subprocess.run(
            [
                "sudo",
                "-n",
                "bash",
                "-c",
                f"sleep 1; "
                f"ip -4 addr show dev {WIFI_IFACE} | grep -q '{AP_IP}/' || ip addr replace {AP_IP}/24 dev {WIFI_IFACE}; "
                f"if ! ss -uln | grep -qE '[:.]67\\s'; then "
                f"systemctl stop dnsmasq 2>/dev/null || true; sleep 1; "
                f"dnsmasq --interface={WIFI_IFACE} --bind-interfaces --listen-address={AP_IP} --except-interface=lo "
                f"--dhcp-range=10.42.0.10,10.42.0.200,255.255.255.0,12h "
                f"--dhcp-option=option:router,{AP_IP} --dhcp-option=option:dns-server,{AP_IP} "
                f"--address=/smartgh.web.id/{AP_IP} --address=/www.smartgh.web.id/{AP_IP} "
                f"--address=/smartgh.local/{AP_IP} --address=/smartgh/{AP_IP} "
                f"--address=/use-application-dns.net/ --address=/mask.icloud.com/ --address=/mask-h2.icloud.com/ "
                f"--local-ttl=5 --no-resolv --pid-file=/run/smartgh-hotspot-dnsmasq.pid --dhcp-leasefile=/tmp/smartgh-hotspot.leases || true; "
                f"fi",
            ],
            capture_output=True,
            timeout=12.0,
        )
    else:
        subprocess.run(
            [
                "sudo",
                "-n",
                "bash",
                "-c",
                "if [ -f /run/smartgh-hotspot-dnsmasq.pid ]; then kill $(cat /run/smartgh-hotspot-dnsmasq.pid) 2>/dev/null || true; rm -f /run/smartgh-hotspot-dnsmasq.pid; fi",
            ],
            capture_output=True,
            timeout=5.0,
        )
        _run_nmcli(["connection", "down", AP_CON_NAME], use_sudo=True, timeout=10.0)
        _run_nmcli(["device", "connect", WIFI_IFACE], use_sudo=True, timeout=15.0)

    return {"hotspot_enabled": enable, "status": get_wifi_status_sync()}


def forget_wifi_sync(name: str) -> Dict[str, Any]:
    if not _nmcli_available():
        raise RuntimeError("Hanya tersedia di Raspberry Pi 5.")
    clean = name.strip()
    if not clean or clean == AP_CON_NAME:
        raise ValueError("Profil Hotspot bawaan tidak boleh dihapus.")
    res = _run_nmcli(["connection", "delete", clean], use_sudo=True, timeout=10.0)
    if res.returncode != 0:
        raise RuntimeError(f"Gagal menghapus '{clean}': {(res.stderr or res.stdout).strip()}")
    return {"deleted": True, "name": clean, "status": get_wifi_status_sync()}


async def get_wifi_status() -> Dict[str, Any]:
    return await asyncio.to_thread(get_wifi_status_sync)


async def scan_wifi_networks() -> List[Dict[str, Any]]:
    return await asyncio.to_thread(scan_wifi_networks_sync)


async def connect_wifi(ssid: str, password: str = "") -> Dict[str, Any]:
    return await asyncio.to_thread(connect_wifi_sync, ssid, password)


async def toggle_hotspot(enable: bool) -> Dict[str, Any]:
    return await asyncio.to_thread(toggle_hotspot_sync, enable)


async def forget_wifi(name: str) -> Dict[str, Any]:
    return await asyncio.to_thread(forget_wifi_sync, name)
