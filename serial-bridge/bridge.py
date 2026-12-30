"""
USB Serial-to-MQTT Bridge for ESP32 #1 (Water/Flow/Dosing) & ESP32 #2 (PZEM).

Features:
- Auto-discovers USB serial ports on Windows (COM*) and Raspberry Pi (/dev/ttyUSB*, /dev/ttyACM*).
- Identifies nodes dynamically by `node_id` inside NDJSON frames (`esp32_1`, `esp32_2`),
  so swapping USB ports never swaps devices.
- Bridges ESP32 Serial -> MQTT telemetry and MQTT dosing commands -> ESP32 #1 Serial.
- Publishes offline status to `water/<node_id>/status` immediately on USB disconnect.
"""

from __future__ import annotations

import json
import logging
import os
import signal
import sys
import threading
import time
from typing import Dict, Optional

import paho.mqtt.client as mqtt
import serial
from serial.tools import list_ports

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s [SERIAL-BRIDGE] %(levelname)s: %(message)s",
)
logger = logging.getLogger("serial_bridge")

MQTT_HOST = os.getenv("MQTT_HOST", "127.0.0.1")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
BAUD_RATE = int(os.getenv("SERIAL_BAUD", "115200"))
SCAN_INTERVAL_S = float(os.getenv("SERIAL_SCAN_INTERVAL", "3.0"))
EXPLICIT_PORTS = [
    p.strip() for p in os.getenv("SERIAL_PORTS", "").split(",") if p.strip()
]

# Known USB-UART chip keywords used by ESP32 boards
ESP_USB_KEYWORDS = (
    "cp210",
    "ch340",
    "ch341",
    "ch9102",
    "ftdi",
    "silicon labs",
    "usb serial",
    "usb-serial",
    "uart",
    "esp32",
    "jtag",
)

ALLOWED_COMMAND_TOPICS = {
    "water/esp32_1/dosing/command": "esp32_1",
}


class SerialNodeConnection:
    """Manages one open USB serial connection and its reader thread."""

    def __init__(
        self,
        port_name: str,
        bridge: "SerialMqttBridge",
    ) -> None:
        self.port_name = port_name
        self.bridge = bridge
        self.node_id: Optional[str] = None
        self.ser: Optional[serial.Serial] = None
        self._write_lock = threading.Lock()
        self._stop_event = threading.Event()
        self._thread = threading.Thread(
            target=self._run, name=f"serial-{port_name}", daemon=True
        )

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        if self.ser and self.ser.is_open:
            try:
                self.ser.close()
            except Exception:
                pass

    def send_json(self, topic: str, payload: dict) -> bool:
        if not self.ser or not self.ser.is_open:
            return False
        frame = json.dumps({"topic": topic, "payload": payload}, separators=(",", ":"))
        raw = (frame + "\n").encode("utf-8")
        with self._write_lock:
            try:
                self.ser.write(raw)
                self.ser.flush()
                logger.info("Sent command over USB (%s -> %s): %s", self.port_name, self.node_id, frame)
                return True
            except Exception as exc:
                logger.error("Failed writing to %s: %s", self.port_name, exc)
                return False

    def _run(self) -> None:
        try:
            self.ser = serial.Serial(
                port=self.port_name,
                baudrate=BAUD_RATE,
                timeout=1.0,
                write_timeout=1.0,
            )
            logger.info("Opened USB serial port %s @ %d bps", self.port_name, BAUD_RATE)
        except Exception as exc:
            logger.warning("Cannot open %s: %s", self.port_name, exc)
            self.bridge.on_port_closed(self.port_name, self.node_id)
            return

        try:
            while not self._stop_event.is_set():
                raw_line = self.ser.readline()
                if not raw_line:
                    continue
                line = raw_line.decode("utf-8", errors="ignore").strip()
                if not line or not line.startswith("{"):
                    continue
                self._handle_line(line)
        except serial.SerialException as exc:
            logger.warning("USB port %s disconnected: %s", self.port_name, exc)
        except Exception as exc:
            logger.exception("Unexpected error reading %s: %s", self.port_name, exc)
        finally:
            if self.ser and self.ser.is_open:
                try:
                    self.ser.close()
                except Exception:
                    pass
            self.bridge.on_port_closed(self.port_name, self.node_id)

    def _handle_line(self, line: str) -> None:
        try:
            msg = json.loads(line)
        except json.JSONDecodeError:
            logger.debug("Ignoring non-JSON line on %s: %s", self.port_name, line[:120])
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
            self.bridge.register_node_port(self.node_id, self.port_name)

        if topic.endswith("/status"):
            payload.setdefault("node_id", self.node_id or "unknown")
            payload["transport"] = "usb"
            payload.setdefault("online", True)

        self.bridge.publish_mqtt(topic, payload)


class SerialMqttBridge:
    """Coordinates MQTT client and auto-discovered USB serial connections."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._connections: Dict[str, SerialNodeConnection] = {}
        self._node_to_port: Dict[str, str] = {}
        self._stop_event = threading.Event()

        self.mqtt_client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id="smart-greenhouse-serial-bridge",
        )
        self.mqtt_client.on_connect = self._on_mqtt_connect
        self.mqtt_client.on_message = self._on_mqtt_message
        self.mqtt_client.on_disconnect = self._on_mqtt_disconnect

    def _on_mqtt_connect(self, client, userdata, flags, reason_code, properties=None):
        logger.info("Connected to MQTT broker %s:%d (rc=%s)", MQTT_HOST, MQTT_PORT, reason_code)
        for topic in ALLOWED_COMMAND_TOPICS:
            client.subscribe(topic, qos=1)
            logger.info("Subscribed to %s", topic)

    def _on_mqtt_disconnect(self, client, userdata, disconnect_flags, reason_code, properties=None):
        logger.warning("Disconnected from MQTT broker (rc=%s)", reason_code)

    def _on_mqtt_message(self, client, userdata, msg):
        target_node = ALLOWED_COMMAND_TOPICS.get(msg.topic)
        if not target_node:
            return
        try:
            payload = json.loads(msg.payload.decode("utf-8"))
        except Exception as exc:
            logger.warning("Invalid JSON command on %s: %s", msg.topic, exc)
            return

        with self._lock:
            port_name = self._node_to_port.get(target_node)
            conn = self._connections.get(port_name) if port_name else None

        if conn:
            conn.send_json(msg.topic, payload)
        else:
            logger.debug(
                "No USB connection for %s; assuming Wi-Fi or simulator handles %s",
                target_node,
                msg.topic,
            )

    def register_node_port(self, node_id: str, port_name: str) -> None:
        with self._lock:
            self._node_to_port[node_id] = port_name
        logger.info("Mapped USB node '%s' -> %s", node_id, port_name)

    def on_port_closed(self, port_name: str, node_id: Optional[str]) -> None:
        with self._lock:
            self._connections.pop(port_name, None)
            if node_id and self._node_to_port.get(node_id) == port_name:
                self._node_to_port.pop(node_id, None)

        if node_id:
            self.publish_mqtt(
                f"water/{node_id}/status",
                {
                    "node_id": node_id,
                    "online": False,
                    "transport": "usb",
                    "reason": "usb_disconnected",
                    "is_simulation": False,
                },
            )
            logger.warning("Published offline status for %s (port %s closed)", node_id, port_name)

    def publish_mqtt(self, topic: str, payload: dict) -> None:
        try:
            self.mqtt_client.publish(topic, json.dumps(payload), qos=0)
        except Exception as exc:
            logger.error("Failed to publish %s: %s", topic, exc)

    def _discover_candidate_ports(self) -> list[str]:
        if EXPLICIT_PORTS:
            return EXPLICIT_PORTS

        candidates = []
        for port in list_ports.comports():
            desc = f"{port.description or ''} {port.manufacturer or ''} {port.hwid or ''}".lower()
            dev = port.device
            if sys.platform.startswith("linux") and (
                dev.startswith("/dev/ttyUSB") or dev.startswith("/dev/ttyACM")
            ):
                candidates.append(dev)
            elif any(kw in desc for kw in ESP_USB_KEYWORDS):
                candidates.append(dev)
        return candidates

    def run(self) -> None:
        self.mqtt_client.reconnect_delay_set(min_delay=1, max_delay=15)
        while not self._stop_event.is_set():
            try:
                self.mqtt_client.connect(MQTT_HOST, MQTT_PORT, keepalive=30)
                break
            except Exception as exc:
                logger.warning("Waiting for MQTT broker %s:%d (%s)...", MQTT_HOST, MQTT_PORT, exc)
                self._stop_event.wait(2.0)

        if self._stop_event.is_set():
            return

        self.mqtt_client.loop_start()
        logger.info("USB Serial-to-MQTT bridge running (scan every %.1fs)", SCAN_INTERVAL_S)

        try:
            while not self._stop_event.is_set():
                for port_name in self._discover_candidate_ports():
                    with self._lock:
                        already_open = port_name in self._connections
                    if not already_open:
                        conn = SerialNodeConnection(port_name, self)
                        with self._lock:
                            self._connections[port_name] = conn
                        conn.start()
                self._stop_event.wait(SCAN_INTERVAL_S)
        finally:
            self.stop()

    def stop(self) -> None:
        self._stop_event.set()
        with self._lock:
            conns = list(self._connections.values())
        for conn in conns:
            conn.stop()
        try:
            self.mqtt_client.loop_stop()
            self.mqtt_client.disconnect()
        except Exception:
            pass


def main() -> None:
    bridge = SerialMqttBridge()

    def _handle_sig(signum, frame):
        logger.info("Received signal %s, stopping...", signum)
        bridge.stop()

    signal.signal(signal.SIGINT, _handle_sig)
    signal.signal(signal.SIGTERM, _handle_sig)
    bridge.run()


if __name__ == "__main__":
    main()
