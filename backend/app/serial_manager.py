"""Built-in USB Serial Connection Manager & ESP32 Wi-Fi/Mode Config Pusher.

Allows connecting/disconnecting ESP32 #1 & #2 COM/ttyUSB ports directly from the web UI
and auto-discovering connected ESP32 nodes without resetting/freezing CH340/CP2102 boards.
"""

from __future__ import annotations

import json
import logging
import socket
import sys
import threading
import time
from typing import Any, Dict, List, Optional

import serial

try:
    import termios  # type: ignore
except ImportError:
    termios = None  # Windows

from .firmware_flasher import list_serial_ports
from .mqtt_service import MqttService

logger = logging.getLogger("serial_manager")


def get_local_lan_ips() -> List[str]:
    """Detect local LAN IPv4 addresses so ESP32 Wi-Fi knows where MQTT broker lives."""
    ips: List[str] = []
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.settimeout(0.5)
        s.connect(("8.8.8.8", 80))
        primary = s.getsockname()[0]
        s.close()
        if primary and not primary.startswith("127."):
            ips.append(primary)
    except Exception:
        pass

    try:
        host = socket.gethostname()
        for info in socket.getaddrinfo(host, None, socket.AF_INET):
            ip = str(info[4][0])
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return ips


def _open_serial_no_reset(port: str, baud: int = 115200, timeout: float = 0.4) -> serial.Serial:
    """Open ESP32 USB-UART port without EVER hitting (DTR=0, RTS=1) which pulls EN LOW (hard reset).

    On ESP32 DevKit V1 dual-transistor auto-reset circuit:
      EN = 0 (RESET!) ONLY when DTR=0 and RTS=1.
    On Linux, pyserial.Serial.open() asserts DTR=1,RTS=1 in os.open(), then updates DTR BEFORE RTS.
    If we pass dtr=False,rts=False on Linux, pyserial briefly enters (DTR=0,RTS=1) -> HARD RESET!
    Fix on Linux: open with (dtr=True, rts=False) -> transitions (1,1)->(1,0) [EN stays HIGH],
    disable HUPCL so close() never toggles DTR/RTS, then set dtr=False -> (0,0) [EN stays HIGH].
    On Windows, SetCommState applies DTR=0 & RTS=0 simultaneously in a single DCB call.
    """
    ser = serial.Serial()
    ser.port = port
    ser.baudrate = baud
    ser.timeout = timeout
    ser.write_timeout = 1.0

    is_posix_linux = sys.platform.startswith("linux")
    if is_posix_linux:
        ser.dtr = True
        ser.rts = False
    else:
        ser.dtr = False
        ser.rts = False

    ser.open()

    if is_posix_linux:
        if termios is not None:
            try:
                fd = ser.fileno()
                attrs = termios.tcgetattr(fd)
                attrs[2] &= ~termios.HUPCL
                termios.tcsetattr(fd, termios.TCSANOW, attrs)
            except Exception:
                pass
        # Now RTS is already 0, so dropping DTR transitions (1,0) -> (0,0) with EN continuously HIGH
        try:
            ser.rts = False
            ser.dtr = False
        except Exception:
            pass
    else:
        # On Windows, clear RTS first then DTR just in case
        for fn in (lambda: ser.setRTS(False), lambda: ser.setDTR(False)):
            try:
                fn()
            except Exception:
                pass

    try:
        ser.reset_input_buffer()
    except Exception:
        pass
    return ser


class _PortWorker:
    def __init__(
        self,
        port: str,
        baud: int,
        manager: "SerialConnectionManager",
    ) -> None:
        self.port = port
        self.baud = baud
        self.manager = manager
        self.node_id: Optional[str] = None
        self.rx_count: int = 0
        self.last_rx_at: Optional[float] = None
        self.opened_mono: float = time.monotonic()
        self.last_ack: Optional[Dict[str, Any]] = None
        self.last_pins_ack: Optional[Dict[str, Any]] = None
        self.error: Optional[str] = None
        self.ser: Optional[serial.Serial] = None
        self._write_lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = threading.Thread(
            target=self._run, name=f"usb-{port}", daemon=True
        )

    def start(self) -> None:
        # Open synchronously first so API returns an immediate error if port is busy/invalid
        self.ser = _open_serial_no_reset(port=self.port, baud=self.baud, timeout=0.4)
        self.opened_mono = time.monotonic()
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self.ser and self.ser.is_open:
            try:
                self.ser.close()
            except Exception:
                pass
        if self._thread.is_alive() and threading.current_thread() != self._thread:
            self._thread.join(timeout=1.5)

    def send_frame(self, topic: str, payload: Dict[str, Any]) -> bool:
        if not self.ser or not self.ser.is_open:
            return False
        raw = (
            json.dumps({"topic": topic, "payload": payload}, separators=(",", ":")) + "\n"
        ).encode("utf-8")
        with self._write_lock:
            try:
                self.ser.write(raw)
                self.ser.flush()
                return True
            except Exception as exc:
                logger.warning("USB write failed on %s: %s", self.port, exc)
                return False

    def _run(self) -> None:
        last_ping_mono = 0.0
        try:
            time.sleep(0.08)
            if not self._stop.is_set():
                self.send_frame("water/ping", {})
                last_ping_mono = time.monotonic()

            while not self._stop.is_set() and self.ser and self.ser.is_open:
                raw_line = self.ser.readline()
                if raw_line:
                    decoded = raw_line.decode("utf-8", errors="ignore").strip()
                    brace_idx = decoded.find("{")
                    if brace_idx >= 0:
                        self._handle_line(decoded[brace_idx:])

                now_m = time.monotonic()
                # Fast discovery pings during the first 8s (handles ESP32 boot melody window)
                if self.node_id is None and (now_m - self.opened_mono) <= 8.0:
                    if (now_m - last_ping_mono) >= 0.9:
                        last_ping_mono = now_m
                        self.send_frame("water/ping", {})
                elif (
                    self.node_id is None
                    or (self.last_rx_at is not None and (time.time() - self.last_rx_at) > 8.0)
                ) and (now_m - last_ping_mono) >= 5.0:
                    last_ping_mono = now_m
                    self.send_frame("water/ping", {})
        except serial.SerialException as exc:
            self.error = str(exc)
            logger.warning("USB serial port %s closed: %s", self.port, exc)
        except Exception as exc:
            self.error = str(exc)
            logger.exception("Unexpected error reading %s: %s", self.port, exc)
        finally:
            if self.ser and self.ser.is_open:
                try:
                    self.ser.close()
                except Exception:
                    pass
            self.manager._on_worker_stopped(self.port, self)

    def _handle_line(self, line: str) -> None:
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            return
        if not isinstance(msg, dict):
            return

        topic = msg.get("topic")
        payload = msg.get("payload")
        node_id = msg.get("node_id")
        if not isinstance(topic, str) or not isinstance(payload, dict):
            return

        if not node_id:
            if topic.startswith("water/esp32_1/"):
                node_id = "esp32_1"
            elif topic.startswith("water/esp32_2/"):
                node_id = "esp32_2"

        if node_id and self.node_id != node_id:
            self.node_id = str(node_id)
            self.manager._register_node(self.node_id, self.port)

        self.rx_count += 1
        self.last_rx_at = time.time()

        if topic.endswith("/config/ack"):
            self.last_ack = payload
            return

        if topic.endswith("/pins/ack"):
            self.last_pins_ack = payload
            return

        if topic.endswith("/status"):
            payload.setdefault("node_id", self.node_id or "unknown")
            payload.setdefault("transport", "usb")
            payload.setdefault("online", True)

        self.manager._dispatch_telemetry(topic, payload)


class SerialConnectionManager:
    def __init__(self, mqtt_svc: MqttService) -> None:
        self.mqtt = mqtt_svc
        self._lock = threading.RLock()
        self._workers: Dict[str, _PortWorker] = {}
        self._node_to_port: Dict[str, str] = {}
        self._paused_ports: set[str] = set()
        self._auto_stop = threading.Event()
        self._auto_thread: Optional[threading.Thread] = None
        self.mqtt.add_dosing_command_listener(self.forward_dosing_command)

    def start_auto_connect(self, interval_s: float = 4.0) -> None:
        """Auto-connect & self-heal ESP32 USB ports on Raspberry Pi 5 / Windows."""
        if self._auto_thread and self._auto_thread.is_alive():
            return
        self._auto_stop.clear()

        def _scan_loop() -> None:
            while not self._auto_stop.is_set():
                try:
                    ports = list_serial_ports()
                    present_devs = {p["device"] for p in ports}

                    with self._lock:
                        # Unpause ports that were physically unplugged so replugging auto-connects
                        for paused in list(self._paused_ports):
                            if paused not in present_devs:
                                self._paused_ports.discard(paused)

                        # Detect dead or silent stuck workers (> 18s with 0 packets) for recovery
                        stale_ports: List[str] = []
                        now_m = time.monotonic()
                        for dev, w in list(self._workers.items()):
                            if dev in self._paused_ports:
                                continue
                            is_open = bool(w.ser and w.ser.is_open)
                            stuck_zero_rx = w.rx_count == 0 and (now_m - w.opened_mono) > 18.0
                            if not is_open or (dev in present_devs and stuck_zero_rx):
                                stale_ports.append(dev)

                    for dev in stale_ports:
                        try:
                            logger.info("Auto-recovering unresponsive USB port %s", dev)
                            self.connect_port(dev, 115200, force=True, wait_identify=False)
                        except Exception:
                            pass

                    for p in ports:
                        if not p.get("is_likely_esp32"):
                            continue
                        dev = p["device"]
                        with self._lock:
                            if dev in self._workers or dev in self._paused_ports:
                                continue
                        try:
                            self.connect_port(dev, 115200, force=False, wait_identify=False)
                        except Exception:
                            pass
                except Exception:
                    pass
                self._auto_stop.wait(interval_s)

        self._auto_thread = threading.Thread(target=_scan_loop, name="usb-autoconnect", daemon=True)
        self._auto_thread.start()
        logger.info("USB auto-connect scanner started")

    def stop_auto_connect(self) -> None:
        self._auto_stop.set()
        if self._auto_thread and self._auto_thread.is_alive():
            self._auto_thread.join(timeout=1.5)

    def pause_port_auto_connect(self, port: str) -> None:
        with self._lock:
            self._paused_ports.add(port)

    def resume_port_auto_connect(self, port: str) -> None:
        with self._lock:
            self._paused_ports.discard(port)

    def connect_port(
        self,
        port: str,
        baud: int = 115200,
        force: bool = False,
        wait_identify: bool = True,
    ) -> Dict[str, Any]:
        old_worker: Optional[_PortWorker] = None
        with self._lock:
            self._paused_ports.discard(port)
            existing = self._workers.get(port)
            if existing is not None:
                is_open = bool(existing.ser and existing.ser.is_open)
                not_stuck = existing.rx_count > 0 or (time.monotonic() - existing.opened_mono) < 4.0
                if not force and is_open and not_stuck:
                    return self._format_worker(existing)
                old_worker = self._workers.pop(port, None)
                if old_worker and old_worker.node_id and self._node_to_port.get(old_worker.node_id) == port:
                    self._node_to_port.pop(old_worker.node_id, None)

        if old_worker is not None:
            old_worker.stop()
            time.sleep(0.08)

        worker = _PortWorker(port=port, baud=baud, manager=self)
        try:
            worker.start()
        except Exception as exc:
            raise RuntimeError(
                f"Gagal membuka {port}: {exc}. Pastikan kabel data mendukung transfer data & tidak dipakai aplikasi lain."
            ) from exc

        with self._lock:
            self._workers[port] = worker

        logger.info("Connected USB port %s @ %d bps (force=%s)", port, baud, force)

        if wait_identify:
            deadline = time.monotonic() + 0.65
            while time.monotonic() < deadline:
                if worker.node_id is not None or not (worker.ser and worker.ser.is_open):
                    break
                time.sleep(0.05)

        return self._format_worker(worker)

    def disconnect_port(self, port: str) -> bool:
        with self._lock:
            worker = self._workers.pop(port, None)
            if not worker:
                return False
            node_id = worker.node_id
            if node_id and self._node_to_port.get(node_id) == port:
                self._node_to_port.pop(node_id, None)
        worker.stop()
        if node_id:
            self._dispatch_telemetry(
                f"water/{node_id}/status",
                {"node_id": node_id, "online": False, "transport": "usb", "is_simulation": False},
            )
        logger.info("Disconnected USB port %s", port)
        return True

    def disconnect_all(self) -> None:
        with self._lock:
            ports = list(self._workers.keys())
        for p in ports:
            self.disconnect_port(p)

    def _register_node(self, node_id: str, port: str) -> None:
        with self._lock:
            self._node_to_port[node_id] = port
        logger.info("Identified %s on USB %s", node_id, port)

    def _on_worker_stopped(self, port: str, worker: _PortWorker) -> None:
        removed_active = False
        node_id = worker.node_id
        with self._lock:
            if self._workers.get(port) is worker:
                self._workers.pop(port, None)
                removed_active = True
                if node_id and self._node_to_port.get(node_id) == port:
                    self._node_to_port.pop(node_id, None)
        if removed_active and node_id:
            self._dispatch_telemetry(
                f"water/{node_id}/status",
                {"node_id": node_id, "online": False, "transport": "usb", "is_simulation": False},
            )

    def _dispatch_telemetry(self, topic: str, payload: Dict[str, Any]) -> None:
        # Publish via MQTT broker when online; otherwise feed directly into backend handler
        sent = self.mqtt.publish(topic, payload, qos=0)
        if not sent:
            self.mqtt.handle_message(topic, payload)

    def has_esp1_or_candidate_usb(self) -> bool:
        with self._lock:
            for w in self._workers.values():
                if w.ser and w.ser.is_open and w.node_id in ("esp32_1", None):
                    return True
        return False

    def forward_dosing_command(self, payload: Dict[str, Any]) -> bool:
        targets: List[_PortWorker] = []
        with self._lock:
            port = self._node_to_port.get("esp32_1")
            primary = self._workers.get(port) if port else None
            if primary and primary.ser and primary.ser.is_open:
                targets.append(primary)
            else:
                # Fallback: send to any connected USB port not identified as esp32_2
                for w in self._workers.values():
                    if w.ser and w.ser.is_open and w.node_id in (None, "esp32_1"):
                        targets.append(w)

        sent_any = False
        for w in targets:
            if w.send_frame("water/esp32_1/dosing/command", payload):
                sent_any = True
        return sent_any

    def push_esp1_pins(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Push GPIO pin mapping or lamp test command to ESP32 #1 over USB Serial and/or MQTT."""
        targets: List[_PortWorker] = []
        with self._lock:
            port = self._node_to_port.get("esp32_1")
            primary = self._workers.get(port) if port else None
            if primary and primary.ser and primary.ser.is_open:
                targets.append(primary)
            else:
                for w in self._workers.values():
                    if w.ser and w.ser.is_open and w.node_id in (None, "esp32_1"):
                        targets.append(w)

        usb_sent = False
        for w in targets:
            w.last_pins_ack = None
            if w.send_frame("water/esp32_1/pins", payload):
                usb_sent = True

        mqtt_sent = self.mqtt.publish("water/esp32_1/pins", payload, qos=1)

        if usb_sent:
            deadline = time.monotonic() + 1.2
            while time.monotonic() < deadline:
                for w in targets:
                    if w.last_pins_ack is not None:
                        return {
                            "sent": True,
                            "via": f"usb:{w.port}",
                            "ack": w.last_pins_ack,
                        }
                time.sleep(0.05)
            return {
                "sent": True,
                "via": f"usb:{targets[0].port}",
                "ack": None,
                "note": "Perintah dikirim via USB, tetapi ESP32 #1 belum membalas. Pastikan firmware v1.4.3 sudah di-install di tab Install Firmware (.bin).",
            }

        if mqtt_sent:
            return {
                "sent": True,
                "via": "mqtt:water/esp32_1/pins",
                "ack": None,
                "note": "Pengaturan pin dikirim via Wi-Fi MQTT ke ESP32 #1.",
            }

        return {
            "sent": False,
            "via": "saved_db_only",
            "ack": None,
            "note": "Tersimpan di server, tetapi ESP32 #1 sedang tidak terhubung. Sambungkan ESP32 #1 lalu klik Simpan & Terapkan lagi.",
        }

    def push_esp1_buzzer(self, pattern_or_payload: Any = "hotspot_on") -> Dict[str, Any]:
        """Trigger a buzzer melody/preview/config on ESP32 #1 over USB Serial and/or MQTT."""
        payload: Dict[str, Any] = (
            dict(pattern_or_payload)
            if isinstance(pattern_or_payload, dict)
            else {"pattern": str(pattern_or_payload)}
        )
        targets: List[_PortWorker] = []
        with self._lock:
            port = self._node_to_port.get("esp32_1")
            primary = self._workers.get(port) if port else None
            if primary and primary.ser and primary.ser.is_open:
                targets.append(primary)
            else:
                for w in self._workers.values():
                    if w.ser and w.ser.is_open and w.node_id in (None, "esp32_1"):
                        targets.append(w)

        usb_sent = False
        via = "none"
        for w in targets:
            if w.send_frame("water/esp32_1/buzzer", payload):
                usb_sent = True
                via = f"usb:{w.port}"

        mqtt_sent = self.mqtt.publish("water/esp32_1/buzzer", payload, qos=1)
        if not usb_sent and mqtt_sent:
            via = "mqtt:water/esp32_1/buzzer"

        return {"sent": usb_sent or mqtt_sent, "via": via, "payload": payload}

    def push_esp_config(
        self,
        mode: str,
        wifi_ssid: str,
        wifi_pass: str,
        mqtt_host: str,
        mqtt_port: int = 1883,
        port: Optional[str] = None,
        target_node: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Send Wi-Fi/USB/MQTT configuration to ESP32 over USB Serial (or MQTT fallback)."""
        cfg_payload = {
            "mode": mode,
            "wifi_ssid": wifi_ssid,
            "wifi_pass": wifi_pass,
            "mqtt_host": mqtt_host,
            "mqtt_port": int(mqtt_port),
        }

        if port:
            with self._lock:
                worker = self._workers.get(port)

            if worker and worker.ser and worker.ser.is_open:
                worker.last_ack = None
                ok = worker.send_frame("water/config", cfg_payload)
                if not ok:
                    raise RuntimeError(f"Gagal mengirim konfigurasi ke {port}.")
                for _ in range(15):
                    if worker.last_ack is not None:
                        return {
                            "sent": True,
                            "via": f"usb:{port}",
                            "ack": worker.last_ack,
                        }
                    time.sleep(0.1)
                return {
                    "sent": True,
                    "via": f"usb:{port}",
                    "ack": None,
                    "note": "Konfigurasi dikirim via USB. Pastikan ESP32 sudah memakai firmware terbaru.",
                }

            # Temporarily open port without DTR/RTS reset, send config frame, read ACK, then close
            try:
                ser = _open_serial_no_reset(port=port, baud=115200, timeout=0.4)
                try:
                    time.sleep(0.15)
                    frame = (
                        json.dumps({"topic": "water/config", "payload": cfg_payload}, separators=(",", ":"))
                        + "\n"
                    ).encode("utf-8")
                    ser.write(frame)
                    ser.flush()
                    ack = None
                    deadline = time.time() + 1.8
                    while time.time() < deadline:
                        raw = ser.readline().decode("utf-8", errors="ignore").strip()
                        idx = raw.find("{")
                        if idx >= 0 and "config/ack" in raw:
                            try:
                                ack = json.loads(raw[idx:]).get("payload")
                                break
                            except Exception:
                                pass
                    return {
                        "sent": True,
                        "via": f"usb:{port}",
                        "ack": ack,
                        "note": "Konfigurasi disimpan ke memori ESP32." if ack else "Konfigurasi dikirim ke port USB.",
                    }
                finally:
                    ser.close()
            except Exception as exc:
                raise RuntimeError(f"Gagal membuka {port}: {exc}") from exc

        # Fallback: push over MQTT to online Wi-Fi node
        if target_node in ("esp32_1", "esp32_2"):
            sent = self.mqtt.publish(f"water/{target_node}/config", cfg_payload, qos=1)
            if not sent:
                raise RuntimeError("MQTT broker sedang offline dan tidak ada port USB yang dipilih.")
            return {
                "sent": True,
                "via": f"mqtt:water/{target_node}/config",
                "ack": None,
                "note": f"Konfigurasi dikirim lewat MQTT ke {target_node}.",
            }

        raise ValueError("Pilih Port COM USB atau Node target terlebih dahulu.")

    def _format_worker(self, w: _PortWorker) -> Dict[str, Any]:
        return {
            "port": w.port,
            "baud": w.baud,
            "node_id": w.node_id,
            "rx_count": w.rx_count,
            "connected": bool(w.ser and w.ser.is_open),
            "error": w.error,
        }

    def get_status(self) -> Dict[str, Any]:
        available = list_serial_ports()
        with self._lock:
            active_map = {p: self._format_worker(w) for p, w in self._workers.items()}
        enriched = []
        for p in available:
            act = active_map.get(p["device"])
            enriched.append(
                {
                    **p,
                    "connected": bool(act and act["connected"]),
                    "node_id": act["node_id"] if act else None,
                    "rx_count": act["rx_count"] if act else 0,
                }
            )
        return {
            "lan_ips": get_local_lan_ips(),
            "ports": enriched,
            "connected_ports": list(active_map.values()),
        }
