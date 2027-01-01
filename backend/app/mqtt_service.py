"""MQTT consumer/publisher service bridging Mosquitto <-> SQLite <-> LiveState <-> WebSockets."""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Callable, Dict, Optional

import paho.mqtt.client as mqtt

from .config import ALLOWED_PUMPS, MQTT_CLIENT_ID, MQTT_HOST, MQTT_PORT
from .database import Database, utc_now_iso
from .safety import evaluate_telemetry_alarms
from .state import LiveState

logger = logging.getLogger("mqtt_service")


class MqttService:
    def __init__(self, db: Database, state: LiveState) -> None:
        self.db = db
        self.state = state
        self._dosing_command_hooks: list[Callable[[Dict[str, Any]], None]] = []
        self._sim_dosing_hook: Optional[Callable[[Dict[str, Any]], None]] = None
        self._alarm_hook: Optional[Callable[[Dict[str, Any]], None]] = None
        self._last_sensor_persist_ts: float = 0.0
        self._last_pzem_persist_ts: float = 0.0
        self._last_esp1_touch_ts: float = 0.0
        self._last_esp2_touch_ts: float = 0.0

        self.client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id=MQTT_CLIENT_ID,
        )
        self.client.on_connect = self._on_connect
        self.client.on_disconnect = self._on_disconnect
        self.client.on_message = self._on_message
        self.client.reconnect_delay_set(min_delay=1, max_delay=15)

    def set_dosing_command_hook(self, hook: Callable[[Dict[str, Any]], None]) -> None:
        """Register simulator-only dosing hook (never sent to real hardware during Simulasi)."""
        self._sim_dosing_hook = hook

    def add_dosing_command_listener(self, hook: Callable[[Dict[str, Any]], None]) -> None:
        if hook not in self._dosing_command_hooks:
            self._dosing_command_hooks.append(hook)

    def start(self) -> None:
        try:
            self.client.connect_async(MQTT_HOST, MQTT_PORT, keepalive=30)
            self.client.loop_start()
            logger.info("MQTT service connecting to %s:%d", MQTT_HOST, MQTT_PORT)
        except Exception as exc:
            logger.warning("Initial MQTT connect failed (will retry): %s", exc)

    def stop(self) -> None:
        try:
            self.client.loop_stop()
            self.client.disconnect()
        except Exception:
            pass

    def _on_connect(self, client, userdata, flags, reason_code, properties=None) -> None:
        self.state.mqtt_connected = True
        logger.info("Connected to MQTT broker %s:%d (rc=%s)", MQTT_HOST, MQTT_PORT, reason_code)
        client.subscribe("water/#", qos=0)
        self.state.broadcast_threadsafe("mqtt_status", {"connected": True})

    def _on_disconnect(self, client, userdata, disconnect_flags, reason_code, properties=None) -> None:
        self.state.mqtt_connected = False
        logger.warning("Disconnected from MQTT broker (rc=%s)", reason_code)
        self.state.broadcast_threadsafe("mqtt_status", {"connected": False})

    def _on_message(self, client, userdata, msg) -> None:
        if msg.topic == "water/system/alarm":
            return
        try:
            payload = json.loads(msg.payload.decode("utf-8"))
        except Exception as exc:
            logger.warning("Invalid JSON on %s: %s", msg.topic, exc)
            return
        if isinstance(payload, dict):
            self.handle_message(msg.topic, payload)

    def publish(self, topic: str, payload: Dict[str, Any], qos: int = 0) -> bool:
        if self.state.mqtt_connected:
            try:
                self.client.publish(topic, json.dumps(payload), qos=qos)
                return True
            except Exception as exc:
                logger.error("MQTT publish error on %s: %s", topic, exc)
        return False

    def publish_dosing_command(self, payload: Dict[str, Any]) -> bool:
        # In Simulasi mode, NEVER dispatch dosing commands to physical ESP32 hardware
        if self.state.simulation_enabled:
            if self._sim_dosing_hook:
                try:
                    self._sim_dosing_hook(payload)
                except Exception as exc:
                    logger.warning("Simulator dosing hook error: %s", exc)
            return True
        sent = self.publish("water/esp32_1/dosing/command", payload, qos=1)
        for hook in self._dosing_command_hooks:
            try:
                hook(payload)
            except Exception as exc:
                logger.warning("Dosing command hook error: %s", exc)
        return sent

    def handle_message(self, topic: str, payload: Dict[str, Any]) -> None:
        msg_is_sim = bool(payload.get("is_simulation", False))
        # Strict Production vs Simulasi isolation:
        # - Ignore simulated packets when in Production mode.
        # - Ignore live display overwrite from real packets when viewing Simulasi mode.
        if msg_is_sim and not self.state.simulation_enabled:
            return
        if not msg_is_sim and self.state.simulation_enabled:
            return

        now_iso = utc_now_iso()
        now_mono = time.monotonic()

        if topic == "water/esp32_1/quality":
            payload_copy = {**payload, "timestamp": now_iso}
            self.state.latest_quality = payload_copy
            self.state.last_quality_monotonic = now_mono
            if now_mono - self._last_esp1_touch_ts >= 4.0:
                self._last_esp1_touch_ts = now_mono
                self.db.touch_device_online("esp32_1", is_simulation=msg_is_sim)
            self._maybe_persist_water_reading(now_mono)
            self._run_alarm_checks()
            self.state.broadcast_threadsafe("quality", payload_copy)

        elif topic == "water/esp32_1/flow":
            payload_copy = {**payload, "timestamp": now_iso}
            self.state.latest_flow = payload_copy
            self.state.last_flow_monotonic = now_mono
            if now_mono - self._last_esp1_touch_ts >= 4.0:
                self._last_esp1_touch_ts = now_mono
                self.db.touch_device_online("esp32_1", is_simulation=msg_is_sim)
            self._maybe_persist_water_reading(now_mono)
            self._run_alarm_checks()
            self.state.broadcast_threadsafe("flow", payload_copy)

        elif topic == "water/esp32_2/pzem":
            payload_copy = {**payload, "timestamp": now_iso}
            self.state.latest_pzem = payload_copy
            self.state.last_pzem_monotonic = now_mono
            if now_mono - self._last_esp2_touch_ts >= 4.0:
                self._last_esp2_touch_ts = now_mono
                self.db.touch_device_online("esp32_2", is_simulation=msg_is_sim)
            if now_mono - self._last_pzem_persist_ts >= 3.0:
                self._last_pzem_persist_ts = now_mono
                self.db.insert_pzem_reading(payload_copy)
            self._run_alarm_checks()
            self.state.broadcast_threadsafe("pzem", payload_copy)

        elif topic in ("water/esp32_1/status", "water/esp32_2/status"):
            node_id = payload.get("node_id") or ("esp32_1" if "esp32_1" in topic else "esp32_2")
            status_record = {
                "node_id": node_id,
                "online": bool(payload.get("online", True)),
                "transport": payload.get("transport", "wifi"),
                "uptime_s": payload.get("uptime_s", 0),
                "rssi_dbm": payload.get("rssi_dbm"),
                "firmware": payload.get("firmware", ""),
                "is_simulation": bool(payload.get("is_simulation", False)),
            }
            self.db.upsert_device_status(status_record)
            if node_id == "esp32_1" and not status_record["is_simulation"] and isinstance(payload.get("pin_map"), dict):
                pm = payload["pin_map"]
                if (
                    {pm.get("pump_nutrient_a"), pm.get("pump_nutrient_b"), pm.get("pump_ph_down")} == {25, 26, 33}
                    and {pm.get("lamp_red"), pm.get("lamp_yellow"), pm.get("lamp_green")} == {13, 19, 23}
                ):
                    self.db.save_esp1_pin_map(pm)
            if not status_record["online"]:
                alarm = self.db.insert_alarm(
                    code=f"{node_id.upper()}_OFFLINE",
                    severity="critical" if node_id == "esp32_1" else "warning",
                    message=f"{node_id} terputus/offline ({status_record['transport']}).",
                    source=node_id,
                    is_simulation=status_record["is_simulation"],
                )
                if alarm:
                    self.publish("water/system/alarm", alarm)
                    self.state.broadcast_threadsafe("alarm", alarm)
            self.state.broadcast_threadsafe(
                "devices", {"devices": self.db.get_devices(is_simulation=self.state.is_simulation_active())}
            )

        elif topic == "water/esp32_1/dosing/status":
            pump_id = payload.get("pump_id")
            pump_state = payload.get("state", "idle")
            request_id = payload.get("request_id")
            if pump_id == "all":
                for pid in ALLOWED_PUMPS:
                    self.state.pump_states[pid] = {
                        "pump_id": pid,
                        "state": pump_state,
                        "duration_ms": 0,
                        "request_id": request_id,
                        "message": payload.get("message", "Dihentikan"),
                        "updated_at": now_iso,
                        "started_mono": None,
                    }
            elif pump_id in self.state.pump_states:
                self.state.pump_states[pump_id] = {
                    "pump_id": pump_id,
                    "state": pump_state,
                    "duration_ms": int(payload.get("duration_ms") or 0),
                    "request_id": request_id,
                    "message": payload.get("message", ""),
                    "updated_at": now_iso,
                    "started_mono": now_mono if pump_state == "running" else None,
                }
            if request_id:
                self.state.resolve_dosing_waiter(str(request_id), payload)
                q = self.state.latest_quality or {}
                self.db.update_dosing_status_by_request(
                    request_id=str(request_id),
                    state=str(pump_state),
                    ph_after=q.get("ph") if pump_state in ("done", "stopped") else None,
                    tds_1_after=q.get("tds_1_ppm") if pump_state in ("done", "stopped") else None,
                    tds_2_after=q.get("tds_2_ppm") if pump_state in ("done", "stopped") else None,
                )
            self.state.broadcast_threadsafe("dosing_status", self.state.pump_states)

    def _maybe_persist_water_reading(self, now_mono: float) -> None:
        if not self.state.latest_quality:
            return
        if now_mono - self._last_sensor_persist_ts < 3.0:
            return
        self._last_sensor_persist_ts = now_mono
        q = self.state.latest_quality
        f = self.state.latest_flow or {}
        combined = {
            **q,
            "flow_l_min": f.get("flow_l_min"),
            "volume_l": f.get("volume_l"),
            "flow_sensor_ok": f.get("flow_sensor_ok", True),
        }
        self.db.insert_sensor_reading(combined)

    def set_alarm_hook(self, hook: Callable[[Dict[str, Any]], None]) -> None:
        self._alarm_hook = hook

    def _run_alarm_checks(self) -> None:
        is_sim = self.state.is_simulation_active()
        profile = self.db.get_active_profile("tank_A", is_simulation=is_sim)
        settings = self.db.get_settings()
        new_alarms = evaluate_telemetry_alarms(self.db, self.state, profile, settings)
        for alarm in new_alarms:
            self.publish("water/system/alarm", alarm)
            self.state.broadcast_threadsafe("alarm", alarm)
            if self._alarm_hook and not is_sim:
                try:
                    self._alarm_hook(alarm)
                except Exception as exc:
                    logger.debug("Alarm hook error: %s", exc)
