"""Built-in USB Serial Connection Manager & ESP32 Wi-Fi/Mode Config Pusher.

Allows connecting/disconnecting ESP32 #1 & #2 COM ports directly from the web UI
(no separate CLI script needed on Windows/Pi) and pushing Wi-Fi/USB/MQTT settings
to ESP32 NVS (Preferences) without recompiling firmware.
"""

from __future__ import annotations

import json
import logging
import socket
import threading
import time
from typing import Any, Callable, Dict, List, Optional

import serial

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
        self.last_ack: Optional[Dict[str, Any]] = None
        self.error: Optional[str] = None
        self.ser: Optional[serial.Serial] = None
        self._write_lock = threading.Lock()
        self._stop = threading.Event()
        self._thread = threading.Thread(
            target=self._run, name=f"usb-{port}", daemon=True
        )

    def start(self) -> None:
        # Open synchronously first so API returns an immediate error if port is busy/invalid
        self.ser = serial.Serial(
            port=self.port,
            baudrate=self.baud,
            timeout=0.6,
            write_timeout=1.0,
        )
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
        raw = (json.dumps({"topic": topic, "payload": payload}, separators=(",", ":")) + "\n").encode("utf-8")
        with self._write_lock:
            try:
                self.ser.write(raw)
                self.ser.flush()
                return True
            except Exception as exc:
                logger.warning("USB write failed on %s: %s", self.port, exc)
                return False

    def _run(self) -> None:
        try:
            while not self._stop.is_set() and self.ser and self.ser.is_open:
                raw_line = self.ser.readline()
                if not raw_line:
                    continue
                line = raw_line.decode("utf-8", errors="ignore").strip()
                if not line.startswith("{"):
                    continue
                self._handle_line(line)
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
            self.manager._on_worker_stopped(self.port, self.node_id)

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

    def start_auto_connect(self, interval_s: float = 5.0) -> None:
        """Auto-connect detected ESP32 USB ports (ideal for headless Raspberry Pi 5 production)."""
        if self._auto_thread and self._auto_thread.is_alive():
            return
        self._auto_stop.clear()

        def _scan_loop() -> None:
            while not self._auto_stop.is_set():
                try:
                    for p in list_serial_ports():
                        if not p.get("is_likely_esp32"):
                            continue
                        dev = p["device"]
                        with self._lock:
                            if dev in self._workers or dev in self._paused_ports:
                                continue
                        try:
                            self.connect_port(dev, 115200)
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

    def connect_port(self, port: str, baud: int = 115200) -> Dict[str, Any]:
        with self._lock:
            self._paused_ports.discard(port)
            if port in self._workers:
                return self._format_worker(self._workers[port])
            worker = _PortWorker(port=port, baud=baud, manager=self)
            try:
                worker.start()
            except Exception as exc:
                raise RuntimeError(
                    f"Gagal membuka {port}: {exc}. Pastikan tidak dipakai Arduino Serial Monitor."
                ) from exc
            self._workers[port] = worker
            logger.info("Connected USB port %s @ %d bps", port, baud)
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

    def _on_worker_stopped(self, port: str, node_id: Optional[str]) -> None:
        with self._lock:
            self._workers.pop(port, None)
            if node_id and self._node_to_port.get(node_id) == port:
                self._node_to_port.pop(node_id, None)
        if node_id:
            self._dispatch_telemetry(
                f"water/{node_id}/status",
                {"node_id": node_id, "online": False, "transport": "usb", "is_simulation": False},
            )

    def _dispatch_telemetry(self, topic: str, payload: Dict[str, Any]) -> None:
        # Publish via MQTT broker when online; otherwise feed directly into backend handler
        sent = self.mqtt.publish(topic, payload, qos=0)
        if not sent:
            self.mqtt.handle_message(topic, payload)

    def forward_dosing_command(self, payload: Dict[str, Any]) -> None:
        with self._lock:
            port = self._node_to_port.get("esp32_1")
            worker = self._workers.get(port) if port else None
        if worker:
            worker.send_frame("water/esp32_1/dosing/command", payload)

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

            if worker:
                worker.last_ack = None
                ok = worker.send_frame("water/config", cfg_payload)
                if not ok:
                    raise RuntimeError(f"Gagal mengirim konfigurasi ke {port}.")
                # Wait briefly for ESP32 NVS save confirmation
                for _ in range(12):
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
                    "note": "Konfigurasi dikirim via USB. Pastikan ESP32 sudah memakai firmware terbaru (v1.2+).",
                }

            # Temporarily open port, send config frame, read short response, then close
            try:
                with serial.Serial(port=port, baudrate=115200, timeout=0.4, write_timeout=1.0) as ser:
                    time.sleep(0.4)
                    frame = (
                        json.dumps({"topic": "water/config", "payload": cfg_payload}, separators=(",", ":"))
                        + "\n"
                    ).encode("utf-8")
                    ser.write(frame)
                    ser.flush()
                    ack = None
                    deadline = time.time() + 1.5
                    while time.time() < deadline:
                        raw = ser.readline().decode("utf-8", errors="ignore").strip()
                        if raw.startswith("{") and "config/ack" in raw:
                            try:
                                ack = json.loads(raw).get("payload")
                                break
                            except Exception:
                                pass
                    return {
                        "sent": True,
                        "via": f"usb:{port}",
                        "ack": ack,
                        "note": "Konfigurasi disimpan ke memori ESP32." if ack else "Konfigurasi dikirim ke port USB.",
                    }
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
