"""FastAPI application entrypoint — REST API, WebSocket realtime hub, CSV export, and React PWA host."""

from __future__ import annotations

import asyncio
import csv
import io
import logging
import os
import sqlite3
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Dict

from fastapi import FastAPI, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles

from .auth import (
    COOKIE_NAME,
    SESSION_TTL_S,
    create_session_token,
    get_or_create_secret,
    verify_credentials,
    verify_request_user,
    verify_websocket_user,
)
from .auto_dosing import AutoDosingController, evaluate_dosing_recommendation
from .config import ALLOWED_PUMPS, DB_PATH, FRONTEND_DIST_DIR, MQTT_PORT, PUMP_GPIO, PUMP_LABELS
from .database import Database
from .firmware_flasher import (
    FirmwareFlashManager,
    detect_tools,
    get_targets_status,
    list_serial_ports,
    save_uploaded_binary,
)
from .lca_dss import build_lca_dss_payload, simulate_what_if
from .mqtt_service import MqttService
from .safety import get_interlock_summary, validate_dosing_request
from .schemas import (
    AutoPermissionRequest,
    BuzzerConfigUpdate,
    BuzzerPreviewRequest,
    CalibrationUpdate,
    CultivationCycleCreate,
    CultivationCycleUpdate,
    DosingModeRequest,
    Esp1PinMapUpdate,
    EspConfigPushRequest,
    FirmwareFlashRequest,
    FirmwareProbeRequest,
    LcaFactorsUpdate,
    LcaWhatIfRequest,
    LoginRequest,
    ManualDoseRequest,
    OperatorNoteCreate,
    PiHotspotToggleRequest,
    PiWifiConnectRequest,
    PlantProfileCreate,
    PlantProfileUpdate,
    SafetySettingsUpdate,
    SimulationControlRequest,
    TerminalExecRequest,
    UsbConnectRequest,
)
from .serial_manager import SerialConnectionManager
from .simulator import DummySimulator
from .state import LiveState
from .system_updater import SystemUpdateManager, get_terminal_info, run_terminal_command
from .wifi_manager import (
    connect_wifi,
    forget_wifi,
    get_wifi_status,
    scan_wifi_networks,
    toggle_hotspot,
)

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s [BACKEND] %(levelname)s: %(message)s",
)


def create_app(db_path: Path = DB_PATH, start_mqtt: bool = True, require_auth: bool = True) -> FastAPI:
    db = Database(db_path=db_path)
    auth_secret = get_or_create_secret(db)
    state = LiveState()
    mqtt_svc = MqttService(db=db, state=state)
    simulator = DummySimulator(mqtt_service=mqtt_svc, state=state)
    auto_dosing = AutoDosingController(db=db, state=state, mqtt_svc=mqtt_svc, interval_s=5.0)
    serial_mgr = SerialConnectionManager(mqtt_svc=mqtt_svc)

    def _on_production_alarm(alarm: Dict[str, Any]) -> None:
        cfg = db.get_buzzer_config()
        if not cfg.get("alarm_buzzer_enabled", True):
            return
        code = alarm.get("code")
        if code == "NO_FLOW":
            serial_mgr.push_esp1_buzzer("alarm_flow")
        elif code in ("PH_LOW", "PH_HIGH"):
            serial_mgr.push_esp1_buzzer("alarm_ph")

    mqtt_svc.set_alarm_hook(_on_production_alarm)
    flasher = FirmwareFlashManager(
        on_job_finished=lambda port: serial_mgr.resume_port_auto_connect(port) if port else None
    )
    updater = SystemUpdateManager()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        state.bind_loop(asyncio.get_running_loop())
        if start_mqtt:
            db.mark_all_devices_offline(is_simulation=False)
            mqtt_svc.start()
        auto_dosing.start()
        if start_mqtt and os.getenv("AUTO_CONNECT_USB", "true").lower() != "false":
            serial_mgr.start_auto_connect()
        settings = db.get_settings()
        if settings.get("simulation_enabled"):
            simulator.configure(True, "normal")
        yield
        auto_dosing.stop()
        serial_mgr.stop_auto_connect()
        serial_mgr.disconnect_all()
        simulator.configure(False)
        if start_mqtt:
            mqtt_svc.stop()

    app = FastAPI(
        title="Smart Greenhouse Local Server",
        version="1.0.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    PUBLIC_API_PATHS = {
        "/api/health",
        "/api/auth/login",
        "/api/auth/logout",
        "/api/auth/me",
        "/api/system/hotspot-notify",
    }

    def _is_https_request(request: Request) -> bool:
        proto = (request.headers.get("x-forwarded-proto") or request.url.scheme or "").lower()
        return proto == "https"

    def _set_session_cookie(response: Response, request: Request, token: str) -> None:
        response.set_cookie(
            key=COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            secure=_is_https_request(request),
            max_age=SESSION_TTL_S,
            path="/",
        )

    @app.middleware("http")
    async def auth_guard(request: Request, call_next):
        path = request.url.path
        if (
            require_auth
            and path.startswith("/api/")
            and path not in PUBLIC_API_PATHS
            and request.method != "OPTIONS"
        ):
            user = verify_request_user(request, auth_secret)
            if not user:
                return JSONResponse(
                    status_code=401,
                    content={"detail": "Silakan login terlebih dahulu."},
                )
        return await call_next(request)

    # ---------- Authentication ----------
    @app.post("/api/auth/login")
    def auth_login(req: LoginRequest, request: Request, response: Response):
        if not verify_credentials(req.username, req.password):
            raise HTTPException(status_code=401, detail="Username atau password salah.")
        username = req.username.strip()
        token = create_session_token(username, auth_secret)
        _set_session_cookie(response, request, token)
        return {"authenticated": True, "username": username, "token": token}

    @app.post("/api/auth/logout")
    def auth_logout(request: Request, response: Response):
        response.delete_cookie(
            key=COOKIE_NAME,
            path="/",
            samesite="lax",
            secure=_is_https_request(request),
        )
        return {"authenticated": False}

    @app.get("/api/auth/me")
    def auth_me(request: Request, response: Response):
        if not require_auth:
            return {"authenticated": True, "username": "admin"}
        user = verify_request_user(request, auth_secret)
        if not user:
            return {"authenticated": False, "username": None}
        # Sliding session refresh: extend cookie & Bearer token lifetime on active visits
        fresh_token = create_session_token(user, auth_secret)
        _set_session_cookie(response, request, fresh_token)
        return {"authenticated": True, "username": user, "token": fresh_token}

    # Expose internal handles for tests
    app.state.db = db
    app.state.live = state
    app.state.mqtt = mqtt_svc
    app.state.simulator = simulator
    app.state.auto_dosing = auto_dosing
    app.state.serial_mgr = serial_mgr

    def _translate_esp_rejection(raw_msg: str, bypass: bool) -> str:
        msg = raw_msg.strip()
        if "Local sensor check failed" in msg:
            if bypass:
                return (
                    "Ditolak oleh ESP32 #1 (cek sensor lokal). Firmware di ESP32 #1 masih versi lama — "
                    "silakan klik Install Firmware (.bin) terbaru di menu Perangkat."
                )
            return "Ditolak oleh ESP32 #1: pembacaan sensor pH/TDS di perangkat belum valid."
        if "Local flow interlock failed" in msg:
            if bypass:
                return (
                    "Ditolak oleh ESP32 #1 (cek aliran lokal). Silakan update firmware ESP32 #1 terbaru di menu Perangkat."
                )
            return "Ditolak oleh ESP32 #1: aliran air sirkulasi terlalu rendah."
        if "Another pump is active" in msg:
            return "Ditolak oleh ESP32 #1: sedang ada pompa lain yang berputar."
        if "Local hourly relay limit reached" in msg:
            return "Ditolak oleh ESP32 #1: batas aktivasi pompa per jam telah tercapai."
        if "Duration out of local relay bounds" in msg:
            return (
                "Ditolak oleh ESP32 #1: durasi pompa di luar batas perangkat "
                "(untuk durasi > 10 detik, silakan install firmware ESP32 #1 v1.4.7+ di menu Perangkat)."
            )
        return f"Ditolak oleh ESP32 #1: {msg or 'Perintah tidak dapat dijalankan.'}"

    def _dispatch_and_confirm_dose(cmd_payload: Dict[str, Any], bypass: bool) -> Dict[str, Any]:
        is_sim = state.is_simulation_active()
        expect_hw_ack = (not is_sim) and (
            state.mqtt_connected or serial_mgr.has_esp1_or_candidate_usb()
        )
        if not expect_hw_ack:
            mqtt_svc.publish_dosing_command(cmd_payload)
            return {
                "confirmed_by_device": is_sim,
                "device_state": "running" if is_sim else "queued",
                "device_message": "",
            }

        req_id = str(cmd_payload["request_id"])
        evt = state.register_dosing_waiter(req_id)
        try:
            mqtt_svc.publish_dosing_command(cmd_payload)
            ack = state.wait_for_dosing_ack(req_id, evt, timeout_s=0.50)
            if ack is None and serial_mgr.has_esp1_or_candidate_usb():
                # Retry once over USB (safe & idempotent by request_id on ESP32 #1 v1.4.2+)
                serial_mgr.forward_dosing_command(cmd_payload)
                ack = state.wait_for_dosing_ack(req_id, evt, timeout_s=0.55)
        finally:
            state.pop_dosing_waiter(req_id)

        if ack is not None:
            ack_state = str(ack.get("state") or "")
            ack_msg = str(ack.get("message") or "")
            if ack_state in ("rejected", "error"):
                raise HTTPException(
                    status_code=400,
                    detail=_translate_esp_rejection(ack_msg, bypass=bypass),
                )
            return {
                "confirmed_by_device": True,
                "device_state": ack_state,
                "device_message": ack_msg,
            }

        return {
            "confirmed_by_device": False,
            "device_state": "unconfirmed",
            "device_message": (
                "Perintah dikirim, tetapi ESP32 #1 belum merespons. "
                "Cek koneksi USB/Wi-Fi ESP32 #1 di menu Perangkat dan pastikan firmware terbaru sudah terpasang."
            ),
        }

    def build_snapshot() -> Dict[str, Any]:
        is_sim = state.is_simulation_active()
        profile = db.get_active_profile("tank_A", is_simulation=is_sim)
        settings = db.get_settings()
        return {
            "mqtt_connected": state.mqtt_connected,
            "is_simulation": is_sim,
            "simulation_enabled": state.simulation_enabled,
            "simulation_scenario": state.simulation_scenario,
            "quality": state.latest_quality,
            "flow": state.latest_flow,
            "pzem": state.latest_pzem,
            "quality_age_s": state.quality_age_s(),
            "flow_age_s": state.flow_age_s(),
            "pzem_age_s": state.pzem_age_s(),
            "devices": db.get_devices(is_simulation=is_sim),
            "pumps": [
                {
                    **state.pump_states[pid],
                    "label": PUMP_LABELS[pid],
                    "gpio": PUMP_GPIO[pid],
                }
                for pid in ALLOWED_PUMPS
            ],
            "active_profile": profile,
            "interlocks": get_interlock_summary(db, state, profile, settings),
            "dosing_recommendation": evaluate_dosing_recommendation(db, state, profile, settings),
            "settings": settings,
            "unacked_alarm_count": len(
                db.get_alarms(limit=50, unacknowledged_only=True, is_simulation=is_sim)
            ),
        }

    # ---------- Health & Live Snapshot ----------
    @app.get("/api/health")
    def health():
        return {"status": "ok", "mqtt_connected": state.mqtt_connected}

    @app.get("/api/system/update/status")
    def system_update_status():
        return updater.get_status()

    @app.post("/api/system/update/check")
    async def system_update_check():
        try:
            check = await updater.check_remote("main")
            return {**updater.get_status(), "last_check": check}
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/system/update/run")
    async def system_update_run():
        try:
            return await updater.start_update("main")
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    # ---------- Built-in Web Terminal Raspberry Pi (Authenticated Admin Only) ----------
    @app.get("/api/system/terminal/info")
    def system_terminal_info():
        return get_terminal_info()

    @app.post("/api/system/terminal/exec")
    async def system_terminal_exec(req: TerminalExecRequest):
        return await run_terminal_command(
            command=req.command,
            cwd=req.cwd,
            timeout_s=req.timeout_s,
        )

    # ---------- Raspberry Pi Wi-Fi & Auto-Hotspot Manager ----------
    @app.get("/api/system/wifi/status")
    async def system_wifi_status():
        return await get_wifi_status()

    @app.post("/api/system/wifi/scan")
    async def system_wifi_scan():
        networks = await scan_wifi_networks()
        return {"networks": networks}

    @app.post("/api/system/wifi/connect")
    async def system_wifi_connect(req: PiWifiConnectRequest):
        try:
            return await connect_wifi(req.ssid, req.password)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/system/wifi/hotspot")
    async def system_wifi_hotspot(req: PiHotspotToggleRequest):
        try:
            res = await toggle_hotspot(req.enabled)
            if req.enabled:
                serial_mgr.push_esp1_buzzer("hotspot_on")
            return res
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/system/hotspot-notify")
    def system_hotspot_notify(request: Request):
        """Local-only hook called by Raspberry Pi auto-hotspot daemon to beep ESP32 #1 buzzer."""
        client_host = request.client.host if request.client else ""
        if (
            client_host not in ("127.0.0.1", "::1", "localhost", "testclient")
            or request.headers.get("cf-connecting-ip")
            or request.headers.get("x-forwarded-for")
        ):
            raise HTTPException(status_code=403, detail="Hanya diizinkan dari perangkat lokal Raspberry Pi.")
        beep_res = serial_mgr.push_esp1_buzzer("hotspot_on")
        db.insert_alarm(
            code="HOTSPOT_ACTIVE",
            severity="info",
            message="Mode Hotspot Offline 'SmartGreenhouse' aktif (Wi-Fi tidak terjangkau / tanpa internet).",
            source="system",
            is_simulation=False,
            dedupe_window_s=120,
        )
        return {"notified": True, "buzzer": beep_res}

    @app.delete("/api/system/wifi/saved/{name}")
    async def system_wifi_forget(name: str):
        try:
            return await forget_wifi(name)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/system/reset-db")
    def reset_database():
        simulator.configure(enabled=False, scenario="normal")
        deleted = db.clear_all_data()
        state.clear_live_data()
        state.broadcast_threadsafe("snapshot", build_snapshot())
        return {"cleared": True, "deleted": deleted}

    @app.get("/api/snapshot")
    def snapshot():
        return build_snapshot()

    @app.get("/api/history/sensors")
    def sensor_history(limit: int = 120):
        return {
            "items": db.get_sensor_history(
                limit=min(max(limit, 1), 1000),
                is_simulation=state.is_simulation_active(),
            )
        }

    @app.get("/api/history/pzem")
    def pzem_history(limit: int = 120):
        return {
            "items": db.get_pzem_history(
                limit=min(max(limit, 1), 1000),
                is_simulation=state.is_simulation_active(),
            )
        }

    # ---------- Dosing Control (Bab 7.5 & Bab 8) ----------
    @app.get("/api/dosing/logs")
    def dosing_logs(limit: int = 50):
        return {
            "items": db.get_dosing_logs(
                limit=min(max(limit, 1), 500),
                is_simulation=state.is_simulation_active(),
            )
        }

    @app.post("/api/dosing/manual")
    def manual_dose(req: ManualDoseRequest):
        is_sim = state.is_simulation_active()
        profile = db.get_active_profile("tank_A", is_simulation=is_sim)
        settings = db.get_settings()
        ok, reason, est_vol = validate_dosing_request(
            db=db,
            state=state,
            profile=profile,
            settings=settings,
            pump_id=req.pump_id,
            duration_ms=req.duration_ms,
            trigger_mode="manual",
        )
        request_id = f"dose-{uuid.uuid4().hex[:8]}"
        q = state.latest_quality or {}

        if not ok:
            db.insert_dosing_log(
                {
                    "request_id": request_id,
                    "pump_id": req.pump_id,
                    "action": "dose",
                    "mode": profile["dosing_mode"] if profile else "monitoring_only",
                    "duration_ms": req.duration_ms,
                    "estimated_volume_ml": est_vol,
                    "state": "rejected",
                    "operator": req.operator,
                    "reason": f"{req.reason} | {reason}",
                    "ph_before": q.get("ph"),
                    "tds_1_before": q.get("tds_1_ppm"),
                    "tds_2_before": q.get("tds_2_ppm"),
                    "is_simulation": is_sim,
                }
            )
            raise HTTPException(status_code=400, detail=reason)

        db.insert_dosing_log(
            {
                "request_id": request_id,
                "pump_id": req.pump_id,
                "action": "dose",
                "mode": profile["dosing_mode"] if profile else "manual",
                "duration_ms": req.duration_ms,
                "estimated_volume_ml": est_vol,
                "state": "requested",
                "operator": req.operator,
                "reason": req.reason,
                "ph_before": q.get("ph"),
                "tds_1_before": q.get("tds_1_ppm"),
                "tds_2_before": q.get("tds_2_ppm"),
                "is_simulation": is_sim,
            }
        )
        bypass = bool(settings.get("bypass_all_interlocks", False))
        ack_info = _dispatch_and_confirm_dose(
            {
                "pump_id": req.pump_id,
                "action": "dose",
                "duration_ms": req.duration_ms,
                "request_id": request_id,
                "ignore_sensors": bypass,
                "ignore_flow": bypass or (not bool(settings["require_flow_interlock"])),
                "ignore_hourly_limit": bypass or (not bool(settings["require_hourly_limit"])),
            },
            bypass=bypass,
        )
        return {
            "accepted": True,
            "request_id": request_id,
            "pump_id": req.pump_id,
            "duration_ms": req.duration_ms,
            "estimated_volume_ml": est_vol,
            **ack_info,
        }

    @app.post("/api/dosing/approve-recommendation")
    def approve_recommendation(operator: str = "operator"):
        is_sim = state.is_simulation_active()
        profile = db.get_active_profile("tank_A", is_simulation=is_sim)
        settings = db.get_settings()
        rec = evaluate_dosing_recommendation(db, state, profile, settings)
        if rec["action"] != "dose" or not rec["pump_id"]:
            raise HTTPException(status_code=400, detail=rec.get("blocked_reason") or rec["reason"])

        ok, reason, est_vol = validate_dosing_request(
            db=db,
            state=state,
            profile=profile,
            settings=settings,
            pump_id=rec["pump_id"],
            duration_ms=int(rec["duration_ms"]),
            trigger_mode="manual",
        )
        if not ok:
            raise HTTPException(status_code=400, detail=reason)

        request_id = f"semi-{uuid.uuid4().hex[:8]}"
        q = state.latest_quality or {}
        db.insert_dosing_log(
            {
                "request_id": request_id,
                "pump_id": rec["pump_id"],
                "action": "dose",
                "mode": profile["dosing_mode"] if profile else "semi_auto",
                "duration_ms": int(rec["duration_ms"]),
                "estimated_volume_ml": est_vol,
                "state": "requested",
                "operator": operator,
                "reason": f"[Semi-Auto] {rec['reason']}",
                "ph_before": q.get("ph"),
                "tds_1_before": q.get("tds_1_ppm"),
                "tds_2_before": q.get("tds_2_ppm"),
                "is_simulation": is_sim,
            }
        )
        bypass = bool(settings.get("bypass_all_interlocks", False))
        ack_info = _dispatch_and_confirm_dose(
            {
                "pump_id": rec["pump_id"],
                "action": "dose",
                "duration_ms": int(rec["duration_ms"]),
                "request_id": request_id,
                "ignore_sensors": bypass,
                "ignore_flow": bypass or (not bool(settings["require_flow_interlock"])),
                "ignore_hourly_limit": bypass or (not bool(settings["require_hourly_limit"])),
            },
            bypass=bypass,
        )
        return {
            "accepted": True,
            "request_id": request_id,
            "pump_id": rec["pump_id"],
            "duration_ms": int(rec["duration_ms"]),
            "estimated_volume_ml": est_vol,
            "reason": rec["reason"],
            **ack_info,
        }

    @app.post("/api/dosing/stop-all")
    def stop_all(operator: str = "operator"):
        request_id = f"stop-{uuid.uuid4().hex[:8]}"
        q = state.latest_quality or {}
        db.insert_dosing_log(
            {
                "request_id": request_id,
                "pump_id": "all",
                "action": "stop_all",
                "mode": "emergency",
                "duration_ms": 0,
                "estimated_volume_ml": 0.0,
                "state": "stopped",
                "operator": operator,
                "reason": "Tombol STOP ALL ditekan",
                "ph_before": q.get("ph"),
                "tds_1_before": q.get("tds_1_ppm"),
                "tds_2_before": q.get("tds_2_ppm"),
                "is_simulation": state.is_simulation_active(),
            }
        )
        mqtt_svc.publish_dosing_command(
            {
                "pump_id": "all",
                "action": "stop_all",
                "duration_ms": 0,
                "request_id": request_id,
            }
        )
        for pid in ALLOWED_PUMPS:
            state.pump_states[pid]["state"] = "stopped"
            state.pump_states[pid]["message"] = "Dihentikan oleh STOP ALL"
        state.broadcast_threadsafe("dosing_status", state.pump_states)
        return {"stopped": True, "request_id": request_id}

    @app.put("/api/dosing/mode")
    def set_dosing_mode(req: DosingModeRequest):
        profile = db.get_active_profile("tank_A", is_simulation=state.is_simulation_active())
        if not profile:
            raise HTTPException(status_code=404, detail="Belum ada profil tanaman aktif — tambahkan tanaman terlebih dahulu di menu Tanaman.")
        if req.mode == "auto" and not profile["auto_dosing_permitted"]:
            raise HTTPException(
                status_code=400,
                detail="Aktifkan Dosing Permission di halaman Plant Profile terlebih dahulu sebelum masuk mode Otomatis.",
            )
        updated = db.update_profile(
            profile["profile_id"],
            {"dosing_mode": req.mode},
            actor=req.actor,
            action="change_dosing_mode",
        )
        state.broadcast_threadsafe("profile_updated", updated or {})
        return updated

    @app.put("/api/dosing/auto-permission")
    def set_auto_permission(req: AutoPermissionRequest):
        profile = db.get_active_profile("tank_A", is_simulation=state.is_simulation_active())
        if not profile:
            raise HTTPException(status_code=404, detail="Profil aktif tidak ditemukan")
        updates: Dict[str, Any] = {"auto_dosing_permitted": req.permitted}
        if not req.permitted and profile["dosing_mode"] == "auto":
            updates["dosing_mode"] = "manual"
        updated = db.update_profile(
            profile["profile_id"],
            updates,
            actor=req.actor,
            action="toggle_auto_permission",
        )
        state.broadcast_threadsafe("profile_updated", updated or {})
        return updated

    # ---------- Plant Profile Management (Bab 7.7) ----------
    @app.get("/api/profiles")
    def list_profiles():
        return {"items": db.list_profiles(is_simulation=state.is_simulation_active())}

    @app.get("/api/profiles/history")
    def profile_history(limit: int = 50):
        return {"items": db.get_profile_history(limit=limit, is_simulation=state.is_simulation_active())}

    @app.post("/api/profiles", status_code=201)
    def create_profile(req: PlantProfileCreate):
        try:
            created = db.create_profile(
                req.model_dump(exclude={"actor"}),
                actor=req.actor,
                is_simulation=state.is_simulation_active(),
            )
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"profile_id '{req.profile_id}' sudah ada.")
        state.broadcast_threadsafe("profile_updated", created)
        return created

    @app.put("/api/profiles/{profile_id}")
    def update_profile(profile_id: str, req: PlantProfileUpdate):
        existing = db.get_profile(profile_id)
        if not existing:
            raise HTTPException(status_code=404, detail="Profil tidak ditemukan")
        updates = req.model_dump(exclude_none=True, exclude={"actor"})
        ph_min = updates.get("ph_min", existing["ph_min"])
        ph_max = updates.get("ph_max", existing["ph_max"])
        tds_min = updates.get("tds_min", existing["tds_min"])
        tds_max = updates.get("tds_max", existing["tds_max"])
        if ph_min >= ph_max:
            raise HTTPException(status_code=400, detail="ph_min harus lebih kecil dari ph_max")
        if tds_min >= tds_max:
            raise HTTPException(status_code=400, detail="tds_min harus lebih kecil dari tds_max")
        next_auto = updates.get("auto_cycle_enabled", existing.get("auto_cycle_enabled", False))
        next_sched = updates.get("stage_schedule", existing.get("stage_schedule", []))
        if next_auto and not any(int(s.get("days", 0)) > 0 for s in next_sched):
            raise HTTPException(
                status_code=400,
                detail="Siklus otomatis memerlukan minimal 1 fase dengan durasi > 0 hari.",
            )
        action = "change_stage" if "stage" in updates and updates["stage"] != existing["stage"] else "update_profile"
        updated = db.update_profile(profile_id, updates, actor=req.actor, action=action)
        state.broadcast_threadsafe("profile_updated", updated or {})
        return updated

    @app.post("/api/profiles/{profile_id}/activate")
    def activate_profile(profile_id: str, actor: str = "operator"):
        updated = db.activate_profile(profile_id, actor=actor)
        if not updated:
            raise HTTPException(status_code=404, detail="Profil tidak ditemukan")
        state.broadcast_threadsafe("profile_updated", updated)
        return updated

    @app.delete("/api/profiles/{profile_id}")
    def delete_profile(profile_id: str, actor: str = "operator"):
        if not db.delete_profile(profile_id, actor=actor):
            raise HTTPException(status_code=404, detail="Profil tidak ditemukan")
        state.broadcast_threadsafe("profile_updated", {"deleted": profile_id})
        return {"deleted": True, "profile_id": profile_id}

    # ---------- Calibrations ----------
    @app.get("/api/calibrations")
    def list_calibrations():
        return {"items": db.get_calibrations()}

    @app.put("/api/calibrations/{sensor_key}")
    def update_calibration(sensor_key: str, req: CalibrationUpdate):
        updated = db.update_calibration(sensor_key, req.model_dump(exclude_none=True))
        if not updated:
            raise HTTPException(status_code=404, detail="Sensor/aktuator tidak ditemukan")
        return updated

    # ---------- Safety Settings ----------
    @app.get("/api/settings")
    def get_settings():
        return db.get_settings()

    @app.put("/api/settings")
    def update_settings(req: SafetySettingsUpdate):
        updates = req.model_dump(exclude_none=True)
        return db.update_settings(updates)

    # ---------- Alarms ----------
    @app.get("/api/alarms")
    def list_alarms(limit: int = 100, unacknowledged_only: bool = False):
        return {
            "items": db.get_alarms(
                limit=limit,
                unacknowledged_only=unacknowledged_only,
                is_simulation=state.is_simulation_active(),
            )
        }

    @app.post("/api/alarms/{alarm_id}/ack")
    def ack_alarm(alarm_id: int):
        if not db.acknowledge_alarm(alarm_id):
            raise HTTPException(status_code=404, detail="Alarm tidak ditemukan")
        return {"acknowledged": True, "id": alarm_id}

    @app.post("/api/alarms/ack-all")
    def ack_all_alarms():
        count = db.acknowledge_all_alarms(is_simulation=state.is_simulation_active())
        return {"acknowledged_count": count}

    # ---------- Simulation Controls (Bab 10.2 & 15.5) ----------
    @app.post("/api/simulation")
    def control_simulation(req: SimulationControlRequest):
        db.update_settings({"simulation_enabled": req.enabled})
        simulator.configure(enabled=req.enabled, scenario=req.scenario)
        state.broadcast_threadsafe("snapshot", build_snapshot())
        return {"enabled": req.enabled, "scenario": req.scenario}

    # ---------- LCA, Eco-Efficiency Index (EEI) & DSS ----------
    @app.get("/api/lca/summary")
    def lca_summary():
        return build_lca_dss_payload(db=db, state=state)

    @app.put("/api/lca/factors")
    def update_lca_factors(req: LcaFactorsUpdate):
        updates = req.model_dump(exclude_none=True)
        return db.update_lca_factors(updates)

    @app.post("/api/lca/cycles", status_code=201)
    def create_cycle(req: CultivationCycleCreate):
        try:
            return db.create_cycle(req.model_dump(), is_simulation=state.is_simulation_active())
        except sqlite3.IntegrityError:
            raise HTTPException(status_code=409, detail=f"cycle_id '{req.cycle_id}' sudah ada.")

    @app.put("/api/lca/cycles/{cycle_id}")
    def update_cycle(cycle_id: str, req: CultivationCycleUpdate):
        updated = db.update_cycle(cycle_id, req.model_dump(exclude_none=True))
        if not updated:
            raise HTTPException(status_code=404, detail="Siklus budidaya tidak ditemukan")
        return updated

    @app.post("/api/lca/cycles/{cycle_id}/activate")
    def activate_cycle(cycle_id: str):
        updated = db.activate_cycle(cycle_id)
        if not updated:
            raise HTTPException(status_code=404, detail="Siklus budidaya tidak ditemukan")
        return updated

    @app.post("/api/lca/what-if")
    def lca_what_if(req: LcaWhatIfRequest):
        is_sim = state.is_simulation_active()
        factors = db.get_lca_factors()
        iot_totals = db.get_iot_lci_totals(is_simulation=is_sim)
        cycle = (
            db.get_cycle(req.cycle_id)
            if req.cycle_id
            else db.get_active_cycle(is_simulation=is_sim)
        )
        if not cycle:
            cycles = db.list_cycles(is_simulation=is_sim)
            cycle = cycles[0] if cycles else None
        if not cycle:
            raise HTTPException(status_code=404, detail="Belum ada siklus budidaya untuk disimulasikan.")
        return simulate_what_if(
            cycle=cycle,
            factors=factors,
            iot_totals=iot_totals,
            energy_change_pct=req.energy_change_pct,
            nutrient_change_pct=req.nutrient_change_pct,
            water_change_pct=req.water_change_pct,
            yield_change_pct=req.yield_change_pct,
        )

    @app.get("/api/export/lca_summary.csv")
    def export_lca_csv():
        payload = build_lca_dss_payload(db=db, state=state)
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "cycle_id",
                "name",
                "unit_name",
                "phase_type",
                "is_active",
                "greenhouse_area_m2",
                "cycle_duration_days",
                "elapsed_days",
                "harvest_yield_kg",
                "economic_value_idr",
                "total_cost_idr",
                "total_nutrient_ml",
                "energy_kwh",
                "water_l",
                "water_m3",
                "emission_electricity_kg_co2e",
                "emission_nutrients_kg_co2e",
                "emission_water_kg_co2e",
                "emission_fixed_kg_co2e",
                "total_emission_kg_co2e",
                "gwp_fu_kg_co2e_per_kg",
                "energy_intensity_kwh_per_kg",
                "water_intensity_m3_per_kg",
                "energy_cost_idr_per_kg",
                "fu2_gwp_kg_co2e_m2_year",
                "fu2_energy_kwh_m2_year",
                "fu2_water_m3_m2_year",
                "projected_gwp_fu",
                "manual_gwp_check",
                "validation_deviation_pct",
                "eei_score",
                "eei_idr_per_kg_co2e",
                "eei_category",
                "bc_ratio",
            ]
        )
        for c in payload["cycles"]:
            em = c["emission_breakdown_kg_co2e"]
            lci = c["lci"]
            fu2 = c["fu2"]
            proj = c["projection"]
            val = c["validation"]
            writer.writerow(
                [
                    c["cycle_id"],
                    c["name"],
                    c["unit_name"],
                    c["phase_type"],
                    c["is_active"],
                    c["greenhouse_area_m2"],
                    c["cycle_duration_days"],
                    c["elapsed_days"],
                    c["harvest_yield_kg"],
                    c["economic_value_idr"],
                    c["total_cost_idr"],
                    c["total_nutrient_ml"],
                    lci["energy_kwh"],
                    lci["water_l"],
                    lci["water_m3"],
                    em["electricity"],
                    em["nutrients"],
                    em["water"],
                    em["fixed"],
                    em["total"],
                    c["gwp_fu"],
                    c["energy_intensity_kwh_per_kg"],
                    c["water_intensity_m3_per_kg"],
                    c["energy_cost_idr_per_kg"],
                    fu2["gwp_kg_co2e_m2_year"],
                    fu2["energy_kwh_m2_year"],
                    fu2["water_m3_m2_year"],
                    proj["projected_gwp_fu"],
                    val["manual_gwp_check"] if val["manual_gwp_check"] is not None else "",
                    val["deviation_pct"] if val["deviation_pct"] is not None else "",
                    c["eei_score"],
                    c["eei_idr_per_kg_co2e"],
                    c["eei_category"],
                    c["bc_ratio"],
                ]
            )
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=smart_greenhouse_lca_eei.csv"},
        )

    # ---------- Operator Notes & Research CSV Export (Bab 15.6) ----------
    @app.get("/api/notes")
    def list_notes(limit: int = 100):
        return {"items": db.get_operator_notes(limit=limit, is_simulation=state.is_simulation_active())}

    @app.post("/api/notes", status_code=201)
    def create_note(req: OperatorNoteCreate):
        is_sim = state.is_simulation_active()
        profile = db.get_active_profile("tank_A", is_simulation=is_sim)
        entry = db.add_operator_note(
            {
                "zone_id": profile["zone_id"] if profile else "tank_A",
                "profile_id": profile["profile_id"] if profile else "",
                "plant_stage": profile["stage"] if profile else "vegetatif",
                "leaf_count": req.leaf_count,
                "plant_height_cm": req.plant_height_cm,
                "note": req.note,
            },
            is_simulation=is_sim,
        )
        return entry

    @app.get("/api/export/research.csv")
    def export_research_csv():
        is_sim = state.is_simulation_active()
        profile = db.get_active_profile("tank_A", is_simulation=is_sim) or {}
        cals = {c["sensor_key"]: c for c in db.get_calibrations()}
        tds1_scale = cals.get("tds_1", {}).get("scale", 500)
        tds2_scale = cals.get("tds_2", {}).get("scale", 500)
        readings = db.get_sensor_history(limit=5000, is_simulation=is_sim)
        devices = {d["node_id"]: d for d in db.get_devices(is_simulation=is_sim)}
        esp1_status = "online" if devices.get("esp32_1", {}).get("online") else "offline"

        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "timestamp",
                "zone_id",
                "profile_id",
                "plant_stage",
                "pH",
                "TDS_1_ppm",
                "TDS_2_ppm",
                "TDS_1_scale",
                "TDS_2_scale",
                "air_temp_c",
                "air_humidity_rh",
                "flow_l_min",
                "dosing_mode",
                "device_status",
                "is_simulation",
            ]
        )
        for r in readings:
            writer.writerow(
                [
                    r["timestamp"],
                    r["zone_id"],
                    profile.get("profile_id", ""),
                    profile.get("stage", ""),
                    r["ph"],
                    r["tds_1_ppm"],
                    r["tds_2_ppm"],
                    tds1_scale,
                    tds2_scale,
                    r["air_temp_c"],
                    r["air_humidity_rh"],
                    r["flow_l_min"],
                    profile.get("dosing_mode", "monitoring_only"),
                    esp1_status,
                    bool(r["is_simulation"]),
                ]
            )
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": "attachment; filename=smart_greenhouse_research.csv"},
        )

    # ---------- Web ESP32 Firmware Flasher (COM Port) ----------
    @app.get("/api/firmware/status")
    def firmware_status():
        return {
            "tools": detect_tools(),
            "targets": get_targets_status(),
            "ports": list_serial_ports(),
            "job": flasher.job,
        }

    @app.get("/api/firmware/ports")
    def firmware_ports():
        return {"ports": list_serial_ports()}

    @app.get("/api/firmware/job")
    def firmware_job():
        return flasher.job

    @app.post("/api/firmware/upload/{target_id}")
    async def firmware_upload(
        target_id: str,
        request: Request,
        filename: str = "firmware.bin",
        flash_offset: str = "0x0",
    ):
        raw = await request.body()
        try:
            saved = save_uploaded_binary(
                target_id=target_id,
                filename=filename,
                raw_bytes=raw,
                flash_offset=flash_offset,
            )
            return {"uploaded": True, "target": target_id, "binary": saved}
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/firmware/probe")
    async def firmware_probe(req: FirmwareProbeRequest):
        # Auto-release USB live monitor on the same COM port so esptool never fails with Port Busy
        serial_mgr.pause_port_auto_connect(req.port)
        serial_mgr.disconnect_port(req.port)
        try:
            return await flasher.start_probe(req.port)
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/firmware/flash")
    async def firmware_flash(req: FirmwareFlashRequest):
        # Auto-release USB live monitor on the same COM port before flashing
        serial_mgr.pause_port_auto_connect(req.port)
        serial_mgr.disconnect_port(req.port)
        try:
            return await flasher.start_flash(
                target_id=req.target,
                port=req.port,
                baud=req.baud,
                mode=req.mode,
                flash_offset=req.flash_offset,
            )
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/firmware/cancel")
    async def firmware_cancel():
        return await flasher.cancel()

    # ---------- Koneksi USB Serial & Wi-Fi MQTT Manager ----------
    @app.get("/api/connections/status")
    def connections_status():
        st = serial_mgr.get_status()
        return {
            **st,
            "mqtt_connected": state.mqtt_connected,
            "mqtt_port": MQTT_PORT,
            "devices": db.get_devices(is_simulation=False),
        }

    @app.post("/api/connections/usb/connect")
    def usb_connect(req: UsbConnectRequest):
        try:
            return serial_mgr.connect_port(req.port, req.baud, force=True, wait_identify=True)
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.post("/api/connections/usb/disconnect")
    def usb_disconnect(req: UsbConnectRequest):
        serial_mgr.pause_port_auto_connect(req.port)
        disconnected = serial_mgr.disconnect_port(req.port)
        return {"disconnected": disconnected, "port": req.port}

    @app.post("/api/connections/esp-config")
    def push_esp_config(req: EspConfigPushRequest):
        if req.mode in ("wifi", "auto") and (not req.wifi_ssid.strip() or not req.mqtt_host.strip()):
            raise HTTPException(
                status_code=400,
                detail="Nama Wi-Fi (SSID) dan IP Server MQTT wajib diisi untuk mode Wi-Fi / Auto.",
            )
        try:
            return serial_mgr.push_esp_config(
                mode=req.mode,
                wifi_ssid=req.wifi_ssid.strip(),
                wifi_pass=req.wifi_pass,
                mqtt_host=req.mqtt_host.strip(),
                mqtt_port=req.mqtt_port,
                port=req.port,
                target_node=req.target_node,
            )
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc))

    @app.get("/api/connections/esp1-pins")
    def get_esp1_pins():
        return {
            "pin_map": db.get_esp1_pin_map(),
            "pump_options": [25, 26, 33],
            "lamp_options": [13, 19, 23],
        }

    @app.put("/api/connections/esp1-pins")
    def update_esp1_pins(req: Esp1PinMapUpdate):
        pin_map = req.model_dump()
        saved = db.save_esp1_pin_map(pin_map)
        push_res = serial_mgr.push_esp1_pins({"action": "set", **saved})
        return {
            "pin_map": saved,
            **push_res,
        }

    @app.post("/api/connections/esp1-pins/test-lamps")
    def test_esp1_lamps():
        return serial_mgr.push_esp1_pins({"action": "test_lamps"})

    BUZZER_MELODY_OPTIONS = [
        {
            "id": "nokia",
            "label": "Nokia Klasik",
            "desc": "Nada dering Nokia (default) + lampu Merah–Kuning–Hijau",
        },
        {
            "id": "mario",
            "label": "Super Mario",
            "desc": "Intro Super Mario ceria + pilot lamp menari mengikuti irama",
        },
        {
            "id": "chime",
            "label": "Smart Chime Modern",
            "desc": "Arpeggio kristal modern + gelombang lampu Hijau–Kuning–Merah",
        },
        {
            "id": "silent",
            "label": "Senyap (Tanpa Suara)",
            "desc": "Hanya cek lampu indikator tanpa bunyi saat boot",
        },
    ]

    @app.get("/api/connections/esp1-buzzer")
    def get_esp1_buzzer():
        return {
            "config": db.get_buzzer_config(),
            "melodies": BUZZER_MELODY_OPTIONS,
        }

    @app.put("/api/connections/esp1-buzzer")
    def update_esp1_buzzer(req: BuzzerConfigUpdate):
        saved = db.save_buzzer_config(req.model_dump())
        push_res = serial_mgr.push_esp1_buzzer(
            {
                "action": "set",
                "startup_melody": saved["startup_melody"],
                "done_beep": saved["dosing_done_beep"],
            }
        )
        return {"config": saved, **push_res}

    @app.post("/api/connections/esp1-buzzer/test")
    def test_esp1_buzzer(req: BuzzerPreviewRequest):
        if req.startup_melody:
            return serial_mgr.push_esp1_buzzer(
                {"action": "preview", "startup_melody": req.startup_melody}
            )
        return serial_mgr.push_esp1_buzzer(req.pattern or "hotspot_on")

    # ---------- WebSocket Realtime Hub ----------
    @app.websocket("/ws")
    async def websocket_endpoint(ws: WebSocket):
        if require_auth:
            if not verify_websocket_user(ws, auth_secret):
                await ws.close(code=1008)
                return
        await ws.accept()
        state.ws_clients.add(ws)
        try:
            await ws.send_json({"type": "snapshot", "data": build_snapshot()})
            while True:
                # Keep connection alive; ignore client pings
                await ws.receive_text()
        except WebSocketDisconnect:
            state.ws_clients.discard(ws)
        except Exception:
            state.ws_clients.discard(ws)

    # ---------- Serve Built React PWA Frontend ----------
    if FRONTEND_DIST_DIR.exists() and (FRONTEND_DIST_DIR / "index.html").exists():
        assets_dir = FRONTEND_DIST_DIR / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}")
        def serve_spa(full_path: str):
            no_cache = {"Cache-Control": "no-cache, no-store, must-revalidate"}
            candidate = FRONTEND_DIST_DIR / full_path
            if full_path and candidate.is_file():
                if full_path in ("sw.js", "registerSW.js", "index.html") or full_path.endswith(".html"):
                    return FileResponse(str(candidate), headers=no_cache)
                return FileResponse(str(candidate))
            return FileResponse(str(FRONTEND_DIST_DIR / "index.html"), headers=no_cache)

    return app


app = create_app()
