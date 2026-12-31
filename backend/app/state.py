"""In-memory live system state and WebSocket broadcast manager."""

from __future__ import annotations

import asyncio
import threading
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from fastapi import WebSocket

from .config import ALLOWED_PUMPS


class LiveState:
    def __init__(self) -> None:
        self.mqtt_connected: bool = False
        self.simulation_enabled: bool = False
        self.simulation_scenario: str = "normal"

        self.latest_quality: Optional[Dict[str, Any]] = None
        self.latest_flow: Optional[Dict[str, Any]] = None
        self.latest_pzem: Optional[Dict[str, Any]] = None

        self.last_quality_monotonic: Optional[float] = None
        self.last_flow_monotonic: Optional[float] = None
        self.last_pzem_monotonic: Optional[float] = None

        self.pump_states: Dict[str, Dict[str, Any]] = {
            pid: {
                "pump_id": pid,
                "state": "idle",
                "duration_ms": 0,
                "request_id": None,
                "message": "Siap",
                "updated_at": None,
                "started_mono": None,
            }
            for pid in ALLOWED_PUMPS
        }

        self._ack_lock = threading.Lock()
        self._dosing_waiters: Dict[str, Tuple[threading.Event, Dict[str, Any]]] = {}

        self.ws_clients: Set[WebSocket] = set()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def register_dosing_waiter(self, request_id: str) -> threading.Event:
        evt = threading.Event()
        with self._ack_lock:
            self._dosing_waiters[request_id] = (evt, {})
        return evt

    def resolve_dosing_waiter(self, request_id: str, payload: Dict[str, Any]) -> None:
        if not request_id:
            return
        with self._ack_lock:
            entry = self._dosing_waiters.get(request_id)
            if entry is not None:
                evt, holder = entry
                holder.clear()
                holder.update(payload)
                evt.set()

    def wait_for_dosing_ack(
        self, request_id: str, evt: threading.Event, timeout_s: float
    ) -> Optional[Dict[str, Any]]:
        if not evt.wait(timeout_s):
            return None
        with self._ack_lock:
            entry = self._dosing_waiters.get(request_id)
            if entry is None:
                return None
            return dict(entry[1])

    def pop_dosing_waiter(self, request_id: str) -> None:
        with self._ack_lock:
            self._dosing_waiters.pop(request_id, None)

    def quality_age_s(self) -> Optional[float]:
        if self.last_quality_monotonic is None:
            return None
        return round(time.monotonic() - self.last_quality_monotonic, 1)

    def flow_age_s(self) -> Optional[float]:
        if self.last_flow_monotonic is None:
            return None
        return round(time.monotonic() - self.last_flow_monotonic, 1)

    def pzem_age_s(self) -> Optional[float]:
        if self.last_pzem_monotonic is None:
            return None
        return round(time.monotonic() - self.last_pzem_monotonic, 1)

    def any_pump_running(self) -> Optional[str]:
        now_mono = time.monotonic()
        for pid, info in self.pump_states.items():
            if info.get("state") == "running":
                started = info.get("started_mono")
                dur_ms = int(info.get("duration_ms") or 0)
                # Auto-expire stuck "running" state if "done" packet was missed (local timer + 3s grace)
                if started is not None and (now_mono - float(started)) > (max(dur_ms, 1000) / 1000.0 + 3.0):
                    info["state"] = "done"
                    info["message"] = "Selesai (timer lokal)"
                    info["started_mono"] = None
                    continue
                return pid
        return None

    def is_simulation_active(self) -> bool:
        return bool(self.simulation_enabled)

    def clear_live_data(self) -> None:
        self.latest_quality = None
        self.last_quality_monotonic = None
        self.latest_flow = None
        self.last_flow_monotonic = None
        self.latest_pzem = None
        self.last_pzem_monotonic = None
        for pid in ALLOWED_PUMPS:
            self.pump_states[pid] = {
                "pump_id": pid,
                "state": "idle",
                "duration_ms": 0,
                "request_id": None,
                "message": "Siap",
                "updated_at": None,
                "started_mono": None,
            }

    def clear_simulated_live_data(self) -> None:
        if self.latest_quality and self.latest_quality.get("is_simulation"):
            self.latest_quality = None
            self.last_quality_monotonic = None
        if self.latest_flow and self.latest_flow.get("is_simulation"):
            self.latest_flow = None
            self.last_flow_monotonic = None
        if self.latest_pzem and self.latest_pzem.get("is_simulation"):
            self.latest_pzem = None
            self.last_pzem_monotonic = None
        for pid in ALLOWED_PUMPS:
            self.pump_states[pid] = {
                "pump_id": pid,
                "state": "idle",
                "duration_ms": 0,
                "request_id": None,
                "message": "Siap",
                "updated_at": None,
                "started_mono": None,
            }

    async def broadcast(self, event_type: str, data: Dict[str, Any]) -> None:
        if not self.ws_clients:
            return
        payload = {"type": event_type, "data": data}
        stale: List[WebSocket] = []
        for ws in list(self.ws_clients):
            try:
                await ws.send_json(payload)
            except Exception:
                stale.append(ws)
        for ws in stale:
            self.ws_clients.discard(ws)

    def broadcast_threadsafe(self, event_type: str, data: Dict[str, Any]) -> None:
        if self._loop and self._loop.is_running():
            asyncio.run_coroutine_threadsafe(self.broadcast(event_type, data), self._loop)
