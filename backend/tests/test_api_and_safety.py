"""Automated tests for Production vs Simulasi separation, Plant Profile Management, Safety Interlocks, LCA/EEI, and CSV export."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app


from contextlib import contextmanager


@contextmanager
def _make_client(tmp_path: Path):
    app = create_app(db_path=tmp_path / "test_gh.db", start_mqtt=False)
    with TestClient(app) as client:
        res = client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"})
        assert res.status_code == 200
        yield client


def test_auth_login_logout_and_api_protection(tmp_path: Path):
    app = create_app(db_path=tmp_path / "auth.db", start_mqtt=False)
    with TestClient(app) as client:
        # Public health check still works
        assert client.get("/api/health").status_code == 200
        assert client.get("/api/auth/me").json()["authenticated"] is False

        # Protected endpoints reject unauthenticated requests
        assert client.get("/api/snapshot").status_code == 401
        assert (
            client.post("/api/dosing/manual", json={"pump_id": "nutrient_a", "duration_ms": 1000}).status_code
            == 401
        )

        # Wrong password rejected
        bad = client.post("/api/auth/login", json={"username": "admin", "password": "wrong"})
        assert bad.status_code == 401

        # Valid login unlocks API and /api/auth/me slides/returns a fresh token
        ok = client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"})
        assert ok.status_code == 200
        assert ok.json()["authenticated"] is True
        valid_token = ok.json()["token"]
        me = client.get("/api/auth/me")
        assert me.json()["authenticated"] is True
        assert me.json()["token"]
        assert client.get("/api/snapshot").status_code == 200

        # A stale/invalid cookie MUST NOT shadow a valid Authorization Bearer token
        client.cookies.set("smartgh_session", "stale.invalidsig")
        r_bearer = client.get("/api/auth/me", headers={"Authorization": f"Bearer {valid_token}"})
        assert r_bearer.status_code == 200
        assert r_bearer.json()["authenticated"] is True

        # Logout revokes session cookie
        assert client.post("/api/auth/logout").status_code == 200
        assert client.get("/api/snapshot").status_code == 401

        # Re-login and test reset-db wipes data while keeping login session valid
        assert client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"}).status_code == 200
        assert (
            client.post(
                "/api/profiles",
                json={
                    "profile_id": "temp_plant",
                    "plant_name": "Temp",
                    "method": "DFT",
                    "stage": "semai",
                    "ph_min": 5.5,
                    "ph_max": 6.5,
                    "tds_min": 500,
                    "tds_max": 700,
                },
            ).status_code
            == 201
        )
        r_reset = client.post("/api/system/reset-db")
        assert r_reset.status_code == 200
        assert r_reset.json()["cleared"] is True
        # Session still valid after reset, and Production profiles are empty again
        assert client.get("/api/auth/me").json()["authenticated"] is True
        assert client.get("/api/profiles").json()["items"] == []


def test_production_starts_clean_and_simulasi_has_two_demo_plants(tmp_path: Path):
    with _make_client(tmp_path) as client:
        # 1. Production mode (default) must have ZERO hardcoded plants & ZERO dummy cycles
        snap_prod = client.get("/api/snapshot").json()
        assert snap_prod["simulation_enabled"] is False
        assert snap_prod["is_simulation"] is False
        assert snap_prod["active_profile"] is None
        assert len(snap_prod["pumps"]) == 3
        assert [p["pump_id"] for p in snap_prod["pumps"]] == ["nutrient_a", "nutrient_b", "ph_down"]

        prod_profiles = client.get("/api/profiles").json()["items"]
        assert prod_profiles == []

        prod_lca = client.get("/api/lca/summary").json()
        assert prod_lca["active_cycle"] is None
        assert prod_lca["cycles"] == []

        # 2. Switch to Simulasi -> must expose 2 demo plants (Pakcoy & Selada) + 2 demo LCA cycles
        assert client.post("/api/simulation", json={"enabled": True, "scenario": "normal"}).status_code == 200
        sim_profiles = client.get("/api/profiles").json()["items"]
        assert len(sim_profiles) == 2
        sim_names = {p["plant_name"] for p in sim_profiles}
        assert "Pakcoy" in sim_names and "Selada" in sim_names

        snap_sim = client.get("/api/snapshot").json()
        assert snap_sim["active_profile"]["profile_id"] == "sim_pakcoy"

        # 3. Switch back to Production -> Production stays completely clean (0 plants, 0 cycles)
        assert client.post("/api/simulation", json={"enabled": False, "scenario": "normal"}).status_code == 200
        assert client.get("/api/profiles").json()["items"] == []
        assert client.get("/api/lca/summary").json()["cycles"] == []


def test_plant_profile_crud_switch_stage_reset_and_delete(tmp_path: Path):
    with _make_client(tmp_path) as client:
        # Create first Production plant (Pakcoy) -> auto-activated!
        r_pakcoy = client.post(
            "/api/profiles",
            json={
                "profile_id": "pakcoy_prod",
                "plant_name": "Pakcoy",
                "variety": "Pakcoy Hijau",
                "method": "DFT",
                "stage": "vegetatif",
                "ph_min": 5.5,
                "ph_max": 6.5,
                "tds_min": 600,
                "tds_max": 850,
                "tds_scale": 500,
            },
        )
        assert r_pakcoy.status_code == 201
        assert r_pakcoy.json()["is_active"] is True

        # Create second Production plant (Selada) -> inactive until chosen
        r_selada = client.post(
            "/api/profiles",
            json={
                "profile_id": "selada_01",
                "plant_name": "Selada Hijau",
                "variety": "Grand Rapids",
                "method": "NFT",
                "stage": "semai",
                "ph_min": 5.6,
                "ph_max": 6.4,
                "tds_min": 500,
                "tds_max": 750,
                "tds_scale": 500,
            },
        )
        assert r_selada.status_code == 201
        assert r_selada.json()["is_active"] is False

        # Activate Selada -> must force monitoring_only & switch active settings
        act_res = client.post("/api/profiles/selada_01/activate")
        assert act_res.status_code == 200
        assert act_res.json()["is_active"] is True
        assert act_res.json()["dosing_mode"] == "monitoring_only"

        # Switch to manual mode, then change stage -> forces monitoring_only back!
        assert client.put("/api/dosing/mode", json={"mode": "manual"}).status_code == 200
        stage_res = client.put("/api/profiles/selada_01", json={"stage": "vegetatif"})
        assert stage_res.status_code == 200
        assert stage_res.json()["stage"] == "vegetatif"
        assert stage_res.json()["dosing_mode"] == "monitoring_only"

        # Switch back to Pakcoy & delete Selada
        assert client.post("/api/profiles/pakcoy_prod/activate").status_code == 200
        assert client.delete("/api/profiles/selada_01").status_code == 200
        remaining = client.get("/api/profiles").json()["items"]
        assert [p["profile_id"] for p in remaining] == ["pakcoy_prod"]

        # Create a plant with Automatic Growth Cycle (HST) planted 15 days ago -> auto-selects vegetatif & 700-900 ppm!
        from datetime import date, timedelta

        planted_15_ago = (date.today() - timedelta(days=15)).isoformat()
        sched = [
            {"stage": "semai", "days": 7, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 300, "tds_max": 450},
            {"stage": "adaptasi", "days": 7, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 500, "tds_max": 650},
            {"stage": "vegetatif", "days": 10, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 700, "tds_max": 900},
            {"stage": "pembesaran", "days": 6, "ph_min": 5.5, "ph_max": 6.5, "tds_min": 900, "tds_max": 1100},
        ]
        r_auto = client.post(
            "/api/profiles",
            json={
                "profile_id": "pakcoy_auto_hst",
                "plant_name": "Pakcoy Auto",
                "method": "DFT",
                "stage": "semai",
                "ph_min": 5.5,
                "ph_max": 6.5,
                "tds_min": 300,
                "tds_max": 450,
                "auto_cycle_enabled": True,
                "planted_at": planted_15_ago,
                "stage_schedule": sched,
            },
        )
        assert r_auto.status_code == 201
        body_auto = r_auto.json()
        assert body_auto["auto_cycle_enabled"] is True
        assert body_auto["stage"] == "vegetatif"
        assert body_auto["tds_min"] == 700.0 and body_auto["tds_max"] == 900.0
        assert body_auto["growth_cycle"]["current_day"] == 16
        assert body_auto["growth_cycle"]["total_days"] == 30
        assert body_auto["growth_cycle"]["ready_to_harvest"] is False

        # Shift planted_at to 29 days ago -> auto-advances to pembesaran & ready_to_harvest=True!
        planted_29_ago = (date.today() - timedelta(days=29)).isoformat()
        r_harvest = client.put(
            "/api/profiles/pakcoy_auto_hst",
            json={"planted_at": planted_29_ago},
        )
        assert r_harvest.status_code == 200
        h_body = r_harvest.json()
        assert h_body["stage"] == "pembesaran"
        assert h_body["tds_min"] == 900.0 and h_body["tds_max"] == 1100.0
        assert h_body["growth_cycle"]["ready_to_harvest"] is True

        # Clicking a manual stage on a scheduled profile auto-applies that stage's TDS targets
        r_jump = client.put("/api/profiles/pakcoy_auto_hst", json={"stage": "adaptasi"})
        assert r_jump.status_code == 200
        assert r_jump.json()["stage"] == "adaptasi"
        assert r_jump.json()["tds_min"] == 500.0 and r_jump.json()["tds_max"] == 650.0

        hist = client.get("/api/profiles/history").json()["items"]
        assert len(hist) >= 5


def test_dosing_safety_interlocks_and_ph_down_guard(tmp_path: Path):
    app = create_app(db_path=tmp_path / "safety.db", start_mqtt=False)
    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"}).status_code == 200
        # 0. In Production with 0 plants, normal dosing is rejected, but 1-click motor test bypass works!
        r0 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 1000},
        )
        assert r0.status_code == 400
        assert "tanaman" in r0.json()["detail"].lower()

        assert client.put("/api/settings", json={"bypass_all_interlocks": True}).status_code == 200
        r_bypass_no_plant = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 1000},
        )
        assert r_bypass_no_plant.status_code == 200
        assert client.put("/api/settings", json={"bypass_all_interlocks": False}).status_code == 200

        # Create a real Production plant profile (Pakcoy)
        assert (
            client.post(
                "/api/profiles",
                json={
                    "profile_id": "pakcoy_real",
                    "plant_name": "Pakcoy",
                    "variety": "Pakcoy Hijau",
                    "method": "DFT",
                    "stage": "vegetatif",
                    "ph_min": 5.5,
                    "ph_max": 6.5,
                    "tds_min": 600,
                    "tds_max": 850,
                    "tds_scale": 500,
                },
            ).status_code
            == 201
        )

        # 1. Blocked in monitoring_only mode
        r1 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 1000},
        )
        assert r1.status_code == 400
        assert "Monitoring Only" in r1.json()["detail"]

        # Switch to manual mode
        assert client.put("/api/dosing/mode", json={"mode": "manual"}).status_code == 200

        # 2. Blocked when ESP32 #1 offline
        r2 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 1000},
        )
        assert r2.status_code == 400
        assert "offline" in r2.json()["detail"].lower()

        # Feed fresh online status + low pH + valid flow (real hardware packets)
        mqtt = app.state.mqtt
        mqtt.handle_message(
            "water/esp32_1/status",
            {"node_id": "esp32_1", "online": True, "transport": "usb", "uptime_s": 20},
        )
        mqtt.handle_message(
            "water/esp32_1/quality",
            {
                "ph": 5.1,
                "tds_1_ppm": 650,
                "tds_2_ppm": 660,
                "air_temp_c": 27.0,
                "air_humidity_rh": 65.0,
                "ph_sensor_ok": True,
                "tds_1_sensor_ok": True,
                "tds_2_sensor_ok": True,
                "am2301_sensor_ok": True,
            },
        )
        mqtt.handle_message(
            "water/esp32_1/flow",
            {"flow_l_min": 2.1, "volume_l": 5.0, "flow_sensor_ok": True},
        )

        # 3. Critical Bab 8 rule: pH is 5.1 (< 5.5), so ph_down MUST be rejected!
        # Wait cooldown from step 0? Disable cooldown briefly to test pH guard cleanly:
        assert client.put("/api/settings", json={"require_cooldown": False}).status_code == 200
        r3 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "ph_down", "duration_ms": 1000},
        )
        assert r3.status_code == 400
        assert "pH Down" in r3.json()["detail"]

        # Alarm PH_LOW must have been generated automatically
        alarms = client.get("/api/alarms").json()["items"]
        assert any(a["code"] == "PH_LOW" for a in alarms)

        # 4. Duration < 300ms rejected by schema validation
        r4 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 150},
        )
        assert r4.status_code == 422

        # 5. Valid nutrient_a manual dose succeeds!
        r5 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 1500, "reason": "Uji dosis A"},
        )
        assert r5.status_code == 200
        assert r5.json()["accepted"] is True

        # 6. Re-enable cooldown -> immediate second dose blocked!
        assert client.put("/api/settings", json={"require_cooldown": True}).status_code == 200
        r6 = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_b", "duration_ms": 1500},
        )
        assert r6.status_code == 400
        assert "jeda" in r6.json()["detail"].lower()

        # 6b. Enabling 1-click motor test bypass allows dosing despite cooldown / pH guard
        r_bypass = client.put("/api/settings", json={"bypass_all_interlocks": True})
        assert r_bypass.status_code == 200
        assert r_bypass.json()["bypass_all_interlocks"] is True
        r_motor_test = client.post(
            "/api/dosing/manual",
            json={"pump_id": "ph_down", "duration_ms": 1000},
        )
        assert r_motor_test.status_code == 200
        assert r_motor_test.json()["accepted"] is True

        # 6c. Configurable max_duration_ms up to 60s (60000 ms) enforced cleanly
        r_max_set = client.put("/api/settings", json={"max_duration_ms": 30000})
        assert r_max_set.status_code == 200
        assert r_max_set.json()["max_duration_ms"] == 30000
        r_over_max = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 35000},
        )
        assert r_over_max.status_code == 400
        r_within_max = client.post(
            "/api/dosing/manual",
            json={"pump_id": "nutrient_a", "duration_ms": 25000},
        )
        assert r_within_max.status_code == 200
        assert client.put("/api/settings", json={"max_duration_ms": 60000}).status_code == 200
        assert client.put("/api/settings", json={"max_duration_ms": 65000}).status_code == 422
        client.put("/api/settings", json={"bypass_all_interlocks": False, "max_duration_ms": 10000})

        # 7. Emergency STOP ALL always works
        r7 = client.post("/api/dosing/stop-all")
        assert r7.status_code == 200
        assert r7.json()["stopped"] is True

        # 8. Research CSV export contains real Production data row
        csv_res = client.get("/api/export/research.csv")
        assert csv_res.status_code == 200
        assert "TDS_1_ppm" in csv_res.text
        assert "pakcoy_real" in csv_res.text


def test_lca_eei_before_after_and_dss_endpoints(tmp_path: Path):
    with _make_client(tmp_path) as client:
        # Switch to Simulasi to verify pre-seeded Before/After demo cycles & EEI
        assert client.post("/api/simulation", json={"enabled": True, "scenario": "normal"}).status_code == 200
        res = client.get("/api/lca/summary")
        assert res.status_code == 200
        data = res.json()
        assert "Life Cycle Assessment" in data["research_title"]
        active = data["active_cycle"]
        assert active["harvest_yield_kg"] > 0
        assert active["total_cost_idr"] > 0
        assert active["total_nutrient_ml"] > 0
        assert active["eei_score"] > 0
        # 4 Indikator Inti Proposal Bab E.1 (FU1) + FU2 + Target + Sensitivitas + Proyeksi + Validasi
        assert active["gwp_fu"] > 0
        assert active["energy_intensity_kwh_per_kg"] > 0
        assert active["water_intensity_m3_per_kg"] > 0
        assert active["energy_cost_idr_per_kg"] > 0
        assert active["fu2"]["gwp_kg_co2e_m2_year"] > 0
        assert active["targets"]["gwp_target"] == 6.0
        assert active["targets"]["overall_status"] == "memenuhi"
        assert active["sensitivity"]["gwp_change_if_elec_minus_10pct"] < 0
        assert active["projection"]["projected_gwp_fu"] >= active["gwp_fu"]
        assert active["validation"]["deviation_pct"] is not None
        assert active["validation"]["within_tolerance"] is True

        assert data["before_after"] is not None
        assert len(data["before_after"]["metrics"]) == 9
        ba_keys = {m["key"] for m in data["before_after"]["metrics"]}
        assert {"gwp_fu", "energy_intensity_kwh_per_kg", "water_intensity_m3_per_kg", "energy_cost_idr_per_kg"} <= ba_keys
        assert len(data["recommendations"]) >= 1

        # Test What-If simulation endpoint (Proposal Bab E.2 & E.3)
        wif = client.post(
            "/api/lca/what-if",
            json={
                "cycle_id": "sim_cycle_after_01",
                "energy_change_pct": -20,
                "nutrient_change_pct": -10,
                "water_change_pct": 0,
                "yield_change_pct": 15,
            },
        )
        assert wif.status_code == 200
        wif_body = wif.json()
        assert wif_body["scenario"]["gwp_fu"] < wif_body["baseline"]["gwp_fu"]
        assert wif_body["scenario"]["energy_intensity_kwh_per_kg"] < wif_body["baseline"]["energy_intensity_kwh_per_kg"]
        assert wif_body["scenario"]["eei_score"] > wif_body["baseline"]["eei_score"]

        # Update harvest yield & verify EEI recalculates
        upd = client.put(
            "/api/lca/cycles/sim_cycle_after_01",
            json={"harvest_yield_kg": 3.0, "unit_name": "Greenhouse Unit 2", "greenhouse_area_m2": 18.0},
        )
        assert upd.status_code == 200
        res2 = client.get("/api/lca/summary").json()
        assert res2["active_cycle"]["harvest_yield_kg"] == 3.0
        assert res2["active_cycle"]["unit_name"] == "Greenhouse Unit 2"
        assert res2["active_cycle"]["fu2"]["area_m2"] == 18.0
        assert res2["active_cycle"]["eei_score"] > active["eei_score"]

        # Update LCA emission factor & target thresholds
        f_res = client.put(
            "/api/lca/factors",
            json={"electricity_ef_kg_co2e_kwh": 0.90, "gwp_target_kg_co2e_per_kg": 5.5, "energy_target_kwh_per_kg": 6.0},
        )
        assert f_res.status_code == 200
        assert f_res.json()["electricity_ef_kg_co2e_kwh"] == 0.90
        assert f_res.json()["gwp_target_kg_co2e_per_kg"] == 5.5

        # Export LCA CSV in Simulasi
        csv_res = client.get("/api/export/lca_summary.csv")
        assert csv_res.status_code == 200
        assert "eei_score" in csv_res.text
        assert "gwp_fu_kg_co2e_per_kg" in csv_res.text
        assert "energy_intensity_kwh_per_kg" in csv_res.text
        assert "water_intensity_m3_per_kg" in csv_res.text
        assert "energy_cost_idr_per_kg" in csv_res.text
        assert "fu2_gwp_kg_co2e_m2_year" in csv_res.text
        assert "validation_deviation_pct" in csv_res.text
        assert "sim_cycle_before_01" in csv_res.text
        assert "sim_cycle_after_01" in csv_res.text

        # Switch to Production -> create a real cycle and verify Production isolation
        assert client.post("/api/simulation", json={"enabled": False, "scenario": "normal"}).status_code == 200
        assert client.get("/api/lca/summary").json()["cycles"] == []
        c_real = client.post(
            "/api/lca/cycles",
            json={
                "cycle_id": "prod_cycle_01",
                "name": "Siklus Real 01",
                "phase_type": "after",
                "harvest_yield_kg": 2.5,
                "harvest_price_per_kg": 28000,
                "fixed_cost_idr": 12000,
                "fixed_emission_kg_co2e": 0.35,
            },
        )
        assert c_real.status_code == 201
        assert c_real.json()["is_active"] is True
        prod_summary = client.get("/api/lca/summary").json()
        assert len(prod_summary["cycles"]) == 1
        assert prod_summary["active_cycle"]["cycle_id"] == "prod_cycle_01"


def test_simulation_toggle_off_clears_dummy_banner_and_state(tmp_path: Path):
    app = create_app(db_path=tmp_path / "sim_off.db", start_mqtt=False)
    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"}).status_code == 200
        # Turn simulation ON and inject simulated packets + verify high_power scenario & alarm
        assert client.post("/api/simulation", json={"enabled": True, "scenario": "high_power"}).status_code == 200
        app.state.mqtt.handle_message(
            "water/esp32_2/pzem",
            {"voltage_v": 221.0, "current_a": 1.65, "power_w": 340.0, "energy_kwh": 0.4, "frequency_hz": 50.0, "power_factor": 0.93, "pzem_ok": True, "is_simulation": True},
        )
        sim_alarms = client.get("/api/alarms").json()["items"]
        assert any(a["code"] == "HIGH_POWER_LOAD" for a in sim_alarms)
        assert client.post("/api/simulation", json={"enabled": True, "scenario": "normal"}).status_code == 200
        app.state.mqtt.handle_message(
            "water/esp32_1/quality",
            {"ph": 6.1, "tds_1_ppm": 700, "tds_2_ppm": 705, "is_simulation": True},
        )
        app.state.mqtt.handle_message(
            "water/esp32_1/status",
            {"node_id": "esp32_1", "online": True, "transport": "sim", "is_simulation": True},
        )
        snap_on = client.get("/api/snapshot").json()
        assert snap_on["is_simulation"] is True
        assert snap_on["simulation_enabled"] is True
        assert snap_on["quality"] is not None

        # Turn simulation OFF -> banner & simulated live readings MUST clear immediately
        assert client.post("/api/simulation", json={"enabled": False, "scenario": "normal"}).status_code == 200
        snap_off = client.get("/api/snapshot").json()
        assert snap_off["simulation_enabled"] is False
        assert snap_off["is_simulation"] is False
        assert snap_off["quality"] is None
        assert snap_off["devices"] == []


def test_firmware_flasher_status_ports_and_validation(tmp_path: Path):
    with _make_client(tmp_path) as client:
        st = client.get("/api/firmware/status")
        assert st.status_code == 200
        body = st.json()
        assert len(body["targets"]) == 2
        assert isinstance(body["ports"], list)
        assert body["job"]["status"] == "idle"

        bad = client.post(
            "/api/firmware/upload/esp32_1_water_dosing?filename=notes.txt",
            content=b"0" * 2048,
        )
        assert bad.status_code == 400

        bad_t = client.post(
            "/api/firmware/upload/unknown_node?filename=fw.bin",
            content=b"0" * 2048,
        )
        assert bad_t.status_code == 400

        conn = client.get("/api/connections/status")
        assert conn.status_code == 200
        assert "lan_ips" in conn.json()
        assert "ports" in conn.json()

        bad_cfg = client.post(
            "/api/connections/esp-config",
            json={"mode": "wifi", "wifi_ssid": "", "mqtt_host": ""},
        )
        assert bad_cfg.status_code == 400


def test_auto_dosing_and_semi_auto_recommendation_engine(tmp_path: Path):
    app = create_app(db_path=tmp_path / "auto_dose.db", start_mqtt=False)
    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"}).status_code == 200
        # Create Production plant (Pakcoy: pH 5.5-6.5, TDS 600-850)
        assert (
            client.post(
                "/api/profiles",
                json={
                    "profile_id": "pakcoy_auto",
                    "plant_name": "Pakcoy",
                    "method": "DFT",
                    "stage": "vegetatif",
                    "ph_min": 5.5,
                    "ph_max": 6.5,
                    "tds_min": 600,
                    "tds_max": 850,
                    "tds_scale": 500,
                },
            ).status_code
            == 201
        )

        # Feed valid online ESP32 #1 + high pH (7.1) + valid flow
        mqtt = app.state.mqtt
        mqtt.handle_message(
            "water/esp32_1/status",
            {"node_id": "esp32_1", "online": True, "transport": "usb", "uptime_s": 50},
        )
        mqtt.handle_message(
            "water/esp32_1/flow",
            {"flow_l_min": 2.2, "volume_l": 10.0, "flow_sensor_ok": True},
        )
        mqtt.handle_message(
            "water/esp32_1/quality",
            {
                "ph": 7.1,
                "tds_1_ppm": 700,
                "tds_2_ppm": 705,
                "air_temp_c": 27.0,
                "air_humidity_rh": 65.0,
                "ph_sensor_ok": True,
                "tds_1_sensor_ok": True,
                "tds_2_sensor_ok": True,
                "am2301_sensor_ok": True,
            },
        )

        # 1. Semi-Auto recommends ph_down and executes when operator approves
        assert client.put("/api/dosing/mode", json={"mode": "semi_auto"}).status_code == 200
        snap = client.get("/api/snapshot").json()
        assert snap["dosing_recommendation"]["pump_id"] == "ph_down"
        assert snap["dosing_recommendation"]["can_execute"] is True

        r_approve = client.post("/api/dosing/approve-recommendation")
        assert r_approve.status_code == 200
        assert r_approve.json()["pump_id"] == "ph_down"

        # 2. Switch to Auto mode -> blocked until auto_dosing_permitted is granted
        assert client.put("/api/dosing/mode", json={"mode": "auto"}).status_code == 400
        assert client.put("/api/dosing/auto-permission", json={"permitted": True}).status_code == 200
        assert client.put("/api/dosing/mode", json={"mode": "auto"}).status_code == 200

        # Auto-dosing must NEVER fire while bypass_all_interlocks (Mode Uji Motor) is enabled
        assert client.put("/api/settings", json={"bypass_all_interlocks": True, "require_cooldown": False}).status_code == 200
        assert app.state.auto_dosing.run_once() is None
        assert client.put("/api/settings", json={"bypass_all_interlocks": False}).status_code == 200

        # 3. TDS low -> auto-dosing alternates Nutrisi A then Nutrisi B
        mqtt.handle_message(
            "water/esp32_1/quality",
            {
                "ph": 6.1,
                "tds_1_ppm": 500,
                "tds_2_ppm": 510,
                "ph_sensor_ok": True,
                "tds_1_sensor_ok": True,
                "tds_2_sensor_ok": True,
                "am2301_sensor_ok": True,
            },
        )
        res_a = app.state.auto_dosing.run_once()
        assert res_a is not None
        assert res_a["pump_id"] == "nutrient_a"

        res_b = app.state.auto_dosing.run_once()
        assert res_b is not None
        assert res_b["pump_id"] == "nutrient_b"

        # 4. Critical guard: low pH (5.0) must NEVER trigger ph_down automatically
        mqtt.handle_message(
            "water/esp32_1/quality",
            {
                "ph": 5.0,
                "tds_1_ppm": 700,
                "tds_2_ppm": 705,
                "ph_sensor_ok": True,
                "tds_1_sensor_ok": True,
                "tds_2_sensor_ok": True,
                "am2301_sensor_ok": True,
            },
        )
        assert app.state.auto_dosing.run_once() is None
        snap_low = client.get("/api/snapshot").json()
        assert snap_low["dosing_recommendation"]["action"] == "manual_ph_up"


def test_hardware_dosing_ack_verification_usb_fallback_and_stuck_pump_expiry(tmp_path: Path):
    import time

    app = create_app(db_path=tmp_path / "hw_ack.db", start_mqtt=False)
    with TestClient(app) as client:
        assert client.post("/api/auth/login", json={"username": "admin", "password": "smartgh423"}).status_code == 200
        assert client.put("/api/settings", json={"bypass_all_interlocks": True}).status_code == 200

        mqtt = app.state.mqtt
        live = app.state.live
        serial_mgr = app.state.serial_mgr
        live.mqtt_connected = True

        # 1. Simulate ESP32 #1 acknowledging "running" immediately -> confirmed_by_device == True
        def _ack_running(cmd: dict) -> None:
            mqtt.handle_message(
                "water/esp32_1/dosing/status",
                {
                    "pump_id": cmd["pump_id"],
                    "state": "running",
                    "duration_ms": cmd["duration_ms"],
                    "request_id": cmd["request_id"],
                    "message": "Relay ON (local timeout armed)",
                },
            )

        mqtt.add_dosing_command_listener(_ack_running)
        r_ok = client.post("/api/dosing/manual", json={"pump_id": "nutrient_a", "duration_ms": 1200})
        assert r_ok.status_code == 200
        assert r_ok.json()["confirmed_by_device"] is True
        assert r_ok.json()["device_state"] == "running"

        # 2. Verify stuck "running" state auto-expires if "done" packet was dropped
        assert live.any_pump_running() == "nutrient_a"
        live.pump_states["nutrient_a"]["started_mono"] = time.monotonic() - 10.0
        assert live.any_pump_running() is None
        assert live.pump_states["nutrient_a"]["state"] == "done"

        # 3. Simulate older ESP32 #1 firmware rejecting locally ("Local sensor check failed") -> 400 error!
        mqtt._dosing_command_hooks.remove(_ack_running)

        def _ack_rejected(cmd: dict) -> None:
            mqtt.handle_message(
                "water/esp32_1/dosing/status",
                {
                    "pump_id": cmd["pump_id"],
                    "state": "rejected",
                    "duration_ms": cmd["duration_ms"],
                    "request_id": cmd["request_id"],
                    "message": "Local sensor check failed",
                },
            )

        mqtt.add_dosing_command_listener(_ack_rejected)
        r_rej = client.post("/api/dosing/manual", json={"pump_id": "nutrient_b", "duration_ms": 1000})
        assert r_rej.status_code == 400
        assert "Install Firmware" in r_rej.json()["detail"]

        # 4. Simulate unresponsive ESP32 #1 (no ACK) -> returns confirmed_by_device == False instead of fake OK
        mqtt._dosing_command_hooks.remove(_ack_rejected)
        r_unconf = client.post("/api/dosing/manual", json={"pump_id": "ph_down", "duration_ms": 800})
        assert r_unconf.status_code == 200
        assert r_unconf.json()["confirmed_by_device"] is False

        # 5. Verify SerialConnectionManager routes to unidentified USB candidate but NEVER to esp32_2
        sent_to: list[str] = []

        class _FakeSer:
            is_open = True

        class _FakeWorker:
            def __init__(self, port: str, node_id: str | None):
                self.port = port
                self.node_id = node_id
                self.ser = _FakeSer()

            def send_frame(self, topic: str, payload: dict) -> bool:
                sent_to.append(self.port)
                return True

        serial_mgr._workers["COM_ESP2"] = _FakeWorker("COM_ESP2", "esp32_2")
        serial_mgr._workers["COM_NEW"] = _FakeWorker("COM_NEW", None)
        assert serial_mgr.forward_dosing_command({"pump_id": "nutrient_a", "action": "dose", "duration_ms": 500, "request_id": "t1"}) is True
        assert sent_to == ["COM_NEW"]
        serial_mgr._workers.clear()

        # 6. Verify GitHub OTA system update status endpoint reports current git commit
        upd_st = client.get("/api/system/update/status")
        assert upd_st.status_code == 200
        upd_body = upd_st.json()
        assert upd_body["job"]["status"] == "idle"
        assert "git_available" in upd_body["version"]

        # 7. Verify Linux serial open never transitions through (DTR=0, RTS=1) which resets ESP32 EN
        from app import serial_manager as sm

        events: list[tuple[str, object]] = []

        class _MockSerial:
            def __init__(self):
                self._dtr = True
                self._rts = True

            @property
            def dtr(self):
                return self._dtr

            @dtr.setter
            def dtr(self, val):
                self._dtr = val
                events.append(("dtr", val))

            @property
            def rts(self):
                return self._rts

            @rts.setter
            def rts(self, val):
                self._rts = val
                events.append(("rts", val))

            def open(self):
                # Emulate Linux pyserial.open(): updates DTR before RTS!
                events.append(("open_dtr", self._dtr))
                events.append(("open_rts", self._rts))
                assert not (self._dtr is False and self._rts is True)

            def reset_input_buffer(self):
                pass

            def fileno(self):
                return -1

        orig_platform = sm.sys.platform
        orig_serial = sm.serial.Serial
        try:
            sm.sys.platform = "linux"
            sm.serial.Serial = _MockSerial
            sm._open_serial_no_reset("/dev/ttyUSB0", 115200)
            # During open(), DTR must stay True while RTS is lowered to False, then DTR lowered last
            open_idx = events.index(("open_dtr", True))
            assert events[open_idx + 1] == ("open_rts", False)
            assert events[-1] == ("dtr", False)
        finally:
            sm.sys.platform = orig_platform
            sm.serial.Serial = orig_serial

        # 8. Verify ESP32 #1 GPIO pin swap endpoints (validation, save, persist across reset-db)
        g_pins = client.get("/api/connections/esp1-pins")
        assert g_pins.status_code == 200
        assert g_pins.json()["pin_map"]["lamp_red"] == 13

        # Duplicate lamp pin must be rejected (422)
        bad_pins = client.put(
            "/api/connections/esp1-pins",
            json={
                "pump_nutrient_a": 25,
                "pump_nutrient_b": 26,
                "pump_ph_down": 33,
                "lamp_red": 23,
                "lamp_yellow": 23,
                "lamp_green": 19,
            },
        )
        assert bad_pins.status_code == 422

        # Valid swapped pin map saves cleanly & survives reset-db
        ok_pins = client.put(
            "/api/connections/esp1-pins",
            json={
                "pump_nutrient_a": 26,
                "pump_nutrient_b": 33,
                "pump_ph_down": 25,
                "lamp_red": 23,
                "lamp_yellow": 13,
                "lamp_green": 19,
            },
        )
        assert ok_pins.status_code == 200
        assert ok_pins.json()["pin_map"]["lamp_red"] == 23
        assert ok_pins.json()["pin_map"]["pump_nutrient_a"] == 26
        assert client.post("/api/system/reset-db").status_code == 200
        assert client.get("/api/connections/esp1-pins").json()["pin_map"]["lamp_red"] == 23
        assert client.post("/api/connections/esp1-pins/test-lamps").status_code == 200

        # 9. Verify built-in authenticated web terminal endpoints
        t_info = client.get("/api/system/terminal/info")
        assert t_info.status_code == 200
        assert "default_cwd" in t_info.json()

        t_exec = client.post("/api/system/terminal/exec", json={"command": "echo SMARTGH_OK"})
        assert t_exec.status_code == 200
        assert t_exec.json()["returncode"] == 0
        assert "SMARTGH_OK" in t_exec.json()["stdout"]

        t_cd = client.post("/api/system/terminal/exec", json={"command": "cd backend"})
        assert t_cd.status_code == 200
        assert t_cd.json()["returncode"] == 0
        assert t_cd.json()["cwd"].endswith("backend")

        # 10. Verify Raspberry Pi Wi-Fi & Auto-Hotspot status + local-only hotspot buzzer notify hook
        w_st = client.get("/api/system/wifi/status")
        assert w_st.status_code == 200
        assert w_st.json()["hotspot_ssid"] == "SmartGreenhouse"
        assert w_st.json()["hotspot_ip"] == "10.42.0.1"

        # Local daemon call succeeds without auth; proxied Cloudflare call is rejected (403)
        r_local = client.post("/api/system/hotspot-notify")
        assert r_local.status_code == 200
        assert r_local.json()["notified"] is True
        r_cf = client.post("/api/system/hotspot-notify", headers={"cf-connecting-ip": "1.2.3.4"})
        assert r_cf.status_code == 403

        # 11. Verify ESP32 #1 Buzzer startup melody settings, preview, and persistence across reset-db
        gb = client.get("/api/connections/esp1-buzzer")
        assert gb.status_code == 200
        assert gb.json()["config"]["startup_melody"] == "nokia"
        assert len(gb.json()["melodies"]) == 4

        tb = client.post("/api/connections/esp1-buzzer/test", json={"startup_melody": "mario"})
        assert tb.status_code == 200
        assert tb.json()["payload"]["action"] == "preview"

        sb = client.put(
            "/api/connections/esp1-buzzer",
            json={"startup_melody": "chime", "alarm_buzzer_enabled": False, "dosing_done_beep": True},
        )
        assert sb.status_code == 200
        assert sb.json()["config"]["startup_melody"] == "chime"
        assert client.post("/api/system/reset-db").status_code == 200
        assert client.get("/api/connections/esp1-buzzer").json()["config"]["startup_melody"] == "chime"

