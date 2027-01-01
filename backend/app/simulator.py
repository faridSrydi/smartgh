"""Built-in dummy data & scenario simulator (Bab 10.2 & Bab 15.5).

Publishes synthetic ESP32 #1 & #2 telemetry through MQTT with `is_simulation: true`
so dashboard, alarms, and dosing flows can be tested end-to-end before physical wiring.
"""

from __future__ import annotations

import asyncio
import logging
import random
from typing import Any, Dict, Optional

from .mqtt_service import MqttService
from .state import LiveState

logger = logging.getLogger("simulator")


class DummySimulator:
    def __init__(self, mqtt_service: MqttService, state: LiveState) -> None:
        self.mqtt = mqtt_service
        self.state = state
        self._task: Optional[asyncio.Task] = None
        self._pump_task: Optional[asyncio.Task] = None
        self._uptime_s: int = 0
        self._volume_l: float = 12.4
        self._energy_kwh: float = 0.28
        self._ph_offset: float = 0.0
        self._tds_offset: float = 0.0
        self.mqtt.set_dosing_command_hook(self.on_dosing_command)

    def _schedule_on_loop(self, fn) -> None:
        loop = self.state._loop
        if loop and loop.is_running():
            loop.call_soon_threadsafe(fn)
            return
        try:
            running = asyncio.get_running_loop()
            running.call_soon(fn)
        except RuntimeError:
            logger.warning("No active event loop available for simulator task")

    def configure(self, enabled: bool, scenario: str = "normal") -> None:
        was_enabled = self.state.simulation_enabled
        self.state.simulation_enabled = enabled
        self.state.simulation_scenario = scenario
        if scenario == "normal":
            self._ph_offset = 0.0
            self._tds_offset = 0.0

        if not enabled:
            self.state.clear_simulated_live_data()
            self.mqtt.db.clear_simulated_devices()
        elif not was_enabled:
            # Switching Production -> Simulasi: clear real live readings so Simulasi screen is clean
            self.state.clear_live_data()

        def _apply() -> None:
            if enabled and (self._task is None or self._task.done()):
                self._task = asyncio.create_task(self._loop())
                logger.info("Dummy simulator started (scenario=%s)", scenario)
            elif not enabled:
                if self._task and not self._task.done():
                    self._task.cancel()
                self._task = None
                if self._pump_task and not self._pump_task.done():
                    self._pump_task.cancel()
                self._pump_task = None
                logger.info("Dummy simulator stopped and simulated state cleared")

        self._schedule_on_loop(_apply)

    def _emit(self, topic: str, payload: Dict[str, Any]) -> None:
        """Publish via MQTT broker; fallback directly into handler if broker is offline."""
        sent = self.mqtt.publish(topic, payload, qos=0)
        if not sent:
            self.mqtt.handle_message(topic, payload)

    async def _loop(self) -> None:
        try:
            while self.state.simulation_enabled:
                sc = self.state.simulation_scenario
                self._uptime_s += 3

                # Base realistic Pakcoy hydroponic values
                ph = 6.05 + self._ph_offset + random.uniform(-0.04, 0.04)
                tds1 = 710.0 + self._tds_offset + random.uniform(-6, 6)
                tds2 = tds1 + random.uniform(-8, 8)
                temp = 27.2 + random.uniform(-0.2, 0.2)
                hum = 68.5 + random.uniform(-1.0, 1.0)
                flow = 2.4 + random.uniform(-0.12, 0.12)
                pzem_ok = True

                if sc == "ph_low":
                    ph = 5.15 + random.uniform(-0.04, 0.04)
                elif sc == "ph_high":
                    ph = 7.15 + random.uniform(-0.04, 0.04)
                elif sc == "tds_low":
                    tds1 = 420.0 + random.uniform(-5, 5)
                    tds2 = 428.0 + random.uniform(-5, 5)
                elif sc == "no_flow":
                    flow = 0.0
                elif sc == "tds_divergence":
                    tds1 = 710.0 + random.uniform(-4, 4)
                    tds2 = 855.0 + random.uniform(-4, 4)
                elif sc == "pzem_offline":
                    pzem_ok = False

                self._volume_l = round(self._volume_l + (flow / 60.0) * 3.0, 3)
                if not pzem_ok:
                    power_w = 0.0
                elif sc == "high_power":
                    power_w = round(340.0 + random.uniform(-10.0, 10.0), 1)
                else:
                    power_w = round(84.0 + random.uniform(-3.0, 3.0), 1)
                self._energy_kwh = round(self._energy_kwh + (power_w / 1000.0) * (3.0 / 3600.0), 4)

                self._emit(
                    "water/esp32_1/status",
                    {
                        "node_id": "esp32_1",
                        "online": True,
                        "transport": "sim",
                        "uptime_s": self._uptime_s,
                        "firmware": "1.0.0-sim",
                        "is_simulation": True,
                    },
                )
                self._emit(
                    "water/esp32_1/quality",
                    {
                        "ph": round(ph, 2),
                        "tds_1_ppm": round(tds1, 1),
                        "tds_2_ppm": round(tds2, 1),
                        "air_temp_c": round(temp, 1),
                        "air_humidity_rh": round(hum, 1),
                        "ph_sensor_ok": True,
                        "tds_1_sensor_ok": True,
                        "tds_2_sensor_ok": True,
                        "am2301_sensor_ok": True,
                        "is_simulation": True,
                    },
                )
                self._emit(
                    "water/esp32_1/flow",
                    {
                        "flow_l_min": round(flow, 2),
                        "volume_l": self._volume_l,
                        "flow_sensor_ok": True,
                        "is_simulation": True,
                    },
                )
                self._emit(
                    "water/esp32_2/status",
                    {
                        "node_id": "esp32_2",
                        "online": pzem_ok,
                        "transport": "sim",
                        "uptime_s": self._uptime_s,
                        "firmware": "1.0.0-sim",
                        "is_simulation": True,
                    },
                )
                self._emit(
                    "water/esp32_2/pzem",
                    {
                        "voltage_v": round(221.5 + random.uniform(-1.2, 1.2), 1) if pzem_ok else 0.0,
                        "current_a": round(power_w / 221.5 / 0.89, 3) if pzem_ok else 0.0,
                        "power_w": power_w,
                        "energy_kwh": self._energy_kwh,
                        "frequency_hz": 50.0 if pzem_ok else 0.0,
                        "power_factor": 0.89 if pzem_ok else 0.0,
                        "pzem_ok": pzem_ok,
                        "is_simulation": True,
                    },
                )

                await asyncio.sleep(3.0)
        except asyncio.CancelledError:
            pass

    def on_dosing_command(self, payload: Dict[str, Any]) -> None:
        if not self.state.simulation_enabled:
            return
        action = payload.get("action")
        pump_id = payload.get("pump_id", "all")
        duration_ms = int(payload.get("duration_ms") or 0)
        request_id = payload.get("request_id", "sim-req")

        if action == "stop_all":
            def _cancel_pump() -> None:
                if self._pump_task and not self._pump_task.done():
                    self._pump_task.cancel()

            self._schedule_on_loop(_cancel_pump)
            self._emit(
                "water/esp32_1/dosing/status",
                {
                    "pump_id": "all",
                    "state": "stopped",
                    "duration_ms": 0,
                    "request_id": request_id,
                    "message": "STOP ALL dieksekusi (simulasi)",
                    "is_simulation": True,
                },
            )
            return

        if action == "dose":
            def _start_pump() -> None:
                self._pump_task = asyncio.create_task(
                    self._simulate_pump_run(pump_id, duration_ms, request_id)
                )

            self._schedule_on_loop(_start_pump)

    async def _simulate_pump_run(self, pump_id: str, duration_ms: int, request_id: str) -> None:
        self._emit(
            "water/esp32_1/dosing/status",
            {
                "pump_id": pump_id,
                "state": "running",
                "duration_ms": duration_ms,
                "request_id": request_id,
                "message": f"Pompa {pump_id} aktif ({duration_ms} ms) [SIMULASI]",
                "is_simulation": True,
            },
        )
        try:
            await asyncio.sleep(duration_ms / 1000.0)
            if pump_id == "ph_down":
                self._ph_offset -= 0.15
            elif pump_id in ("nutrient_a", "nutrient_b"):
                self._tds_offset += 25.0
            self._emit(
                "water/esp32_1/dosing/status",
                {
                    "pump_id": pump_id,
                    "state": "done",
                    "duration_ms": duration_ms,
                    "request_id": request_id,
                    "message": f"Dosis selesai ({duration_ms} ms) [SIMULASI]",
                    "is_simulation": True,
                },
            )
        except asyncio.CancelledError:
            self._emit(
                "water/esp32_1/dosing/status",
                {
                    "pump_id": pump_id,
                    "state": "stopped",
                    "duration_ms": 0,
                    "request_id": request_id,
                    "message": "Dihentikan operator [SIMULASI]",
                    "is_simulation": True,
                },
            )
