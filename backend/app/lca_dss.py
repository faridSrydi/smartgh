"""Life Cycle Assessment (LCA), Eco-Efficiency Index (EEI), and Decision Support System (DSS) engine.

Selaras dengan proposal penelitian BIMA 2026:
"Rancang Bangun Decision Support System Berbasis Life Cycle Assessment untuk Peningkatan Keberlanjutan Smart Greenhouse"

Mencakup:
- LCA Cradle-to-Gate dengan 2 satuan fungsi:
  * FU1 = 1 kg produk segar: GWP_FU (kg CO2e/kg), E_int (kWh/kg), W_int (m3/kg), C_energi (Rp/kg)
  * FU2 = 1 m2 greenhouse per tahun: emisi, energi, air, dan produktivitas tahunan per m2
- Eco-Efficiency Index (EEI) & analisis kontribusi hotspot
- Analisis sensitivitas operasional (S_GWP, S_E) & evaluasi ambang target (GWP_target, E_target, W_target)
- Model prediktif ringan proyeksi akhir siklus (regresi/laju harian + tren daya PZEM)
- Skenario What-If interaktif
- Validasi teknis deviasi DSS vs perhitungan manual (delta <= 5-10%)
- Uji lapangan Before-After dengan persentase perubahan (Delta %)
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

from .database import Database
from .state import LiveState


def _resolve_elapsed_days(cycle: Dict[str, Any], duration_days: int) -> float:
    """Resolve effective elapsed days for end-of-cycle predictive projection."""
    manual_elapsed = float(cycle.get("elapsed_days") or 0.0)
    if manual_elapsed > 0:
        return min(max(manual_elapsed, 0.5), float(duration_days))

    if cycle.get("ended_at") or cycle.get("phase_type") == "before":
        return float(duration_days)

    started_at = cycle.get("started_at")
    if started_at:
        try:
            start_dt = datetime.strptime(started_at, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=timezone.utc)
            days = (datetime.now(timezone.utc) - start_dt).total_seconds() / 86400.0
            return min(max(days, 1.0), float(duration_days))
        except Exception:
            pass
    return float(duration_days)


def _compute_pzem_daily_kwh_trend(pzem_history: Optional[List[Dict[str, Any]]]) -> Optional[float]:
    """Lightweight linear trend on recent PZEM power_w readings -> estimated kWh/day."""
    if not pzem_history:
        return None
    valid_powers = [
        float(r["power_w"])
        for r in pzem_history
        if r.get("power_w") is not None and float(r["power_w"]) > 0.5
    ]
    if len(valid_powers) < 3:
        return None

    # Simple OLS trend (lightweight regression) predicting next-period steady power
    n = len(valid_powers)
    xs = list(range(n))
    mean_x = (n - 1) / 2.0
    mean_y = sum(valid_powers) / n
    denom = sum((x - mean_x) ** 2 for x in xs)
    if denom > 0:
        slope = sum((x - mean_x) * (y - mean_y) for x, y in zip(xs, valid_powers)) / denom
    else:
        slope = 0.0
    # Dampened projection one horizon step ahead, clamped to [0.5*mean, 1.5*mean]
    est_power_w = mean_y + slope * min(n * 0.25, 10.0)
    est_power_w = max(mean_y * 0.5, min(mean_y * 1.5, est_power_w))
    return (est_power_w / 1000.0) * 24.0


def evaluate_cycle_lca(
    cycle: Dict[str, Any],
    factors: Dict[str, Any],
    iot_totals: Optional[Dict[str, float]] = None,
    pzem_history: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """Compute LCI totals, 4 proposal FU1 indicators, FU2 annual metrics, EEI, sensitivity, projection & validation."""
    include_iot = bool(cycle.get("is_active") and iot_totals is not None)
    iot = iot_totals or {}

    energy_kwh = float(cycle["manual_energy_kwh"]) + (
        float(iot.get("iot_energy_kwh", 0.0)) if include_iot else 0.0
    )
    water_l = float(cycle["manual_water_l"]) + (
        float(iot.get("iot_water_l", 0.0)) if include_iot else 0.0
    )
    water_m3 = water_l / 1000.0
    nut_a_ml = float(cycle["manual_nutrient_a_ml"]) + (
        float(iot.get("iot_nutrient_a_ml", 0.0)) if include_iot else 0.0
    )
    nut_b_ml = float(cycle["manual_nutrient_b_ml"]) + (
        float(iot.get("iot_nutrient_b_ml", 0.0)) if include_iot else 0.0
    )
    ph_down_ml = float(cycle["manual_ph_down_ml"]) + (
        float(iot.get("iot_ph_down_ml", 0.0)) if include_iot else 0.0
    )
    total_nutrient_ml = nut_a_ml + nut_b_ml + ph_down_ml

    tariff_idr_kwh = float(factors["electricity_tariff_idr_kwh"])
    ef_elec = float(factors["electricity_ef_kg_co2e_kwh"])
    ef_nut = float(factors["nutrient_ef_kg_co2e_l"])
    ef_ph = float(factors["ph_down_ef_kg_co2e_l"])
    ef_water = float(factors["water_ef_kg_co2e_m3"])

    # --- Biaya Total (IDR) ---
    cost_electricity = energy_kwh * tariff_idr_kwh
    cost_nutrients = (
        nut_a_ml * float(factors["nutrient_a_price_idr_ml"])
        + nut_b_ml * float(factors["nutrient_b_price_idr_ml"])
        + ph_down_ml * float(factors["ph_down_price_idr_ml"])
    )
    cost_water = water_l * float(factors["water_price_idr_l"])
    cost_fixed = float(cycle["fixed_cost_idr"])
    total_cost_idr = cost_electricity + cost_nutrients + cost_water + cost_fixed

    # --- Dampak Lingkungan / LCA Cradle-to-Gate (kg CO2e) ---
    em_electricity = energy_kwh * ef_elec
    em_nutrients = ((nut_a_ml + nut_b_ml) / 1000.0) * ef_nut + (ph_down_ml / 1000.0) * ef_ph
    em_water = water_m3 * ef_water
    em_fixed = float(cycle["fixed_emission_kg_co2e"])
    total_emission_kg_co2e = em_electricity + em_nutrients + em_water + em_fixed

    # --- Hasil Panen & Nilai Ekonomi ---
    harvest_kg = float(cycle["harvest_yield_kg"])
    price_per_kg = float(cycle["harvest_price_per_kg"])
    economic_value_idr = harvest_kg * price_per_kg
    net_value_idr = economic_value_idr - total_cost_idr

    # --- 4 Indikator Inti Proposal Bab E.1 (FU1 = 1 kg produk segar) ---
    # 1. GWP_FU = sum(A_i * EF_i) / Q (kg CO2e / kg)
    gwp_fu = total_emission_kg_co2e / harvest_kg if harvest_kg > 0 else 0.0
    # 2. E_int = E_total / Q (kWh / kg)
    energy_intensity_kwh_per_kg = energy_kwh / harvest_kg if harvest_kg > 0 else 0.0
    # 3. W_int = V_total_m3 / Q (m3 / kg)
    water_intensity_m3_per_kg = water_m3 / harvest_kg if harvest_kg > 0 else 0.0
    # 4. C_energi = (E_total * T_listrik) / Q (Rp / kg)
    energy_cost_idr_per_kg = cost_electricity / harvest_kg if harvest_kg > 0 else 0.0

    # --- Satuan Fungsi 2 (FU2 = 1 m2 greenhouse per tahun) ---
    area_m2 = max(float(cycle.get("greenhouse_area_m2") or 12.0), 0.1)
    duration_days = max(int(cycle.get("cycle_duration_days") or 30), 1)
    cycles_per_year = 365.0 / duration_days
    fu2 = {
        "area_m2": round(area_m2, 2),
        "cycle_duration_days": duration_days,
        "cycles_per_year": round(cycles_per_year, 2),
        "gwp_kg_co2e_m2_year": round((total_emission_kg_co2e / area_m2) * cycles_per_year, 2),
        "energy_kwh_m2_year": round((energy_kwh / area_m2) * cycles_per_year, 2),
        "water_m3_m2_year": round((water_m3 / area_m2) * cycles_per_year, 3),
        "yield_kg_m2_year": round((harvest_kg / area_m2) * cycles_per_year, 2),
    }

    # --- Eco-Efficiency Index (EEI) ---
    if total_emission_kg_co2e > 0:
        eei_idr_per_kg_co2e = economic_value_idr / total_emission_kg_co2e
        eei_score = eei_idr_per_kg_co2e / 1000.0
        eei_yield_per_co2e = harvest_kg / total_emission_kg_co2e
    else:
        eei_idr_per_kg_co2e = 0.0
        eei_score = 0.0
        eei_yield_per_co2e = 0.0

    bc_ratio = economic_value_idr / total_cost_idr if total_cost_idr > 0 else 0.0

    if harvest_kg <= 0:
        eei_category = "Belum Ada Data Panen"
    elif eei_score >= 5.0:
        eei_category = "Sangat Efisien"
    elif eei_score >= 3.0:
        eei_category = "Efisien"
    elif eei_score >= 1.5:
        eei_category = "Cukup Efisien"
    else:
        eei_category = "Perlu Optimasi"

    # --- Evaluasi Ambang Target Proposal Bab E.2 (GWP_target, E_target, W_target) ---
    gwp_target = float(factors.get("gwp_target_kg_co2e_per_kg") or 6.0)
    energy_target = float(factors.get("energy_target_kwh_per_kg") or 6.5)
    water_target = float(factors.get("water_target_m3_per_kg") or 0.025)

    if harvest_kg > 0:
        gwp_ok = gwp_fu <= gwp_target
        energy_ok = energy_intensity_kwh_per_kg <= energy_target
        water_ok = water_intensity_m3_per_kg <= water_target
        gwp_gap_pct = round(((gwp_fu - gwp_target) / gwp_target) * 100.0, 1) if gwp_target > 0 else 0.0
        energy_gap_pct = (
            round(((energy_intensity_kwh_per_kg - energy_target) / energy_target) * 100.0, 1)
            if energy_target > 0
            else 0.0
        )
        water_gap_pct = (
            round(((water_intensity_m3_per_kg - water_target) / water_target) * 100.0, 1)
            if water_target > 0
            else 0.0
        )
        overall_target_status = "memenuhi" if (gwp_ok and energy_ok and water_ok) else "melebihi"
    else:
        gwp_ok = None
        energy_ok = None
        water_ok = None
        gwp_gap_pct = None
        energy_gap_pct = None
        water_gap_pct = None
        overall_target_status = "belum_panen"

    targets = {
        "gwp_target": round(gwp_target, 3),
        "energy_target": round(energy_target, 3),
        "water_target": round(water_target, 4),
        "gwp_ok": gwp_ok,
        "energy_ok": energy_ok,
        "water_ok": water_ok,
        "gwp_gap_pct": gwp_gap_pct,
        "energy_gap_pct": energy_gap_pct,
        "water_gap_pct": water_gap_pct,
        "overall_status": overall_target_status,
    }

    # --- Analisis Sensitivitas Operasional (S_GWP, S_E — Bab E.2) ---
    # Dampak penurunan 10% listrik, 10% nutrisi, atau kenaikan 10% hasil panen terhadap GWP_FU & E_int
    if total_emission_kg_co2e > 0 and harvest_kg > 0:
        s_gwp_elec_10pct = -((0.10 * em_electricity) / total_emission_kg_co2e) * 100.0
        s_gwp_nut_10pct = -((0.10 * em_nutrients) / total_emission_kg_co2e) * 100.0
        s_gwp_yield_10pct = ((1.0 / 1.10) - 1.0) * 100.0  # -9.09%
        s_e_elec_10pct = -10.0
        s_e_yield_10pct = -9.09
        levers = [
            ("Hemat Listrik (-10%)", abs(s_gwp_elec_10pct)),
            ("Tingkatkan Panen (+10%)", abs(s_gwp_yield_10pct)),
            ("Hemat Nutrisi (-10%)", abs(s_gwp_nut_10pct)),
        ]
        top_lever = max(levers, key=lambda x: x[1])[0]
    else:
        s_gwp_elec_10pct = 0.0
        s_gwp_nut_10pct = 0.0
        s_gwp_yield_10pct = 0.0
        s_e_elec_10pct = 0.0
        s_e_yield_10pct = 0.0
        top_lever = "Lengkapi data panen & sensor"

    sensitivity = {
        "gwp_change_if_elec_minus_10pct": round(s_gwp_elec_10pct, 2),
        "gwp_change_if_nut_minus_10pct": round(s_gwp_nut_10pct, 2),
        "gwp_change_if_yield_plus_10pct": round(s_gwp_yield_10pct, 2),
        "energy_change_if_elec_minus_10pct": round(s_e_elec_10pct, 2),
        "energy_change_if_yield_plus_10pct": round(s_e_yield_10pct, 2),
        "top_lever": top_lever,
    }

    # --- Model Prediktif Ringan Proyeksi Akhir Siklus (Bab E.2 & E.3) ---
    elapsed_days = _resolve_elapsed_days(cycle, duration_days)
    remaining_days = max(0.0, float(duration_days) - elapsed_days)
    progress_pct = round(min(100.0, (elapsed_days / duration_days) * 100.0), 1)
    scale_ratio = (float(duration_days) / elapsed_days) if elapsed_days > 0 else 1.0

    pzem_daily_kwh = _compute_pzem_daily_kwh_trend(pzem_history) if include_iot else None
    cycle_daily_kwh = energy_kwh / elapsed_days if elapsed_days > 0 else 0.0
    if remaining_days <= 0.01:
        proj_energy_kwh = energy_kwh
        proj_water_l = water_l
        proj_nut_a_ml = nut_a_ml
        proj_nut_b_ml = nut_b_ml
        proj_ph_down_ml = ph_down_ml
        method_label = "Siklus selesai (nilai aktual final)"
    else:
        if pzem_daily_kwh is not None and pzem_daily_kwh > 0:
            blended_daily_kwh = (
                (0.5 * cycle_daily_kwh + 0.5 * pzem_daily_kwh)
                if cycle_daily_kwh > 0
                else pzem_daily_kwh
            )
            proj_energy_kwh = energy_kwh + blended_daily_kwh * remaining_days
            method_label = "Regresi tren daya listrik + laju harian siklus"
        else:
            proj_energy_kwh = energy_kwh * scale_ratio
            method_label = "Proyeksi linier laju harian siklus"
        proj_water_l = water_l * scale_ratio
        proj_nut_a_ml = nut_a_ml * scale_ratio
        proj_nut_b_ml = nut_b_ml * scale_ratio
        proj_ph_down_ml = ph_down_ml * scale_ratio

    proj_em_elec = proj_energy_kwh * ef_elec
    proj_em_nut = ((proj_nut_a_ml + proj_nut_b_ml) / 1000.0) * ef_nut + (proj_ph_down_ml / 1000.0) * ef_ph
    proj_em_water = (proj_water_l / 1000.0) * ef_water
    proj_total_em = proj_em_elec + proj_em_nut + proj_em_water + em_fixed
    proj_cost_elec = proj_energy_kwh * tariff_idr_kwh

    proj_gwp_fu = proj_total_em / harvest_kg if harvest_kg > 0 else 0.0
    proj_e_int = proj_energy_kwh / harvest_kg if harvest_kg > 0 else 0.0
    proj_c_energi = proj_cost_elec / harvest_kg if harvest_kg > 0 else 0.0
    proj_eei = ((economic_value_idr / proj_total_em) / 1000.0) if proj_total_em > 0 else 0.0

    projection = {
        "elapsed_days": round(elapsed_days, 1),
        "cycle_duration_days": duration_days,
        "remaining_days": round(remaining_days, 1),
        "progress_pct": progress_pct,
        "method_label": method_label,
        "projected_energy_kwh": round(proj_energy_kwh, 3),
        "projected_emission_kg_co2e": round(proj_total_em, 3),
        "projected_gwp_fu": round(proj_gwp_fu, 3),
        "projected_energy_intensity_kwh_per_kg": round(proj_e_int, 3),
        "projected_energy_cost_idr_per_kg": round(proj_c_energi, 0),
        "projected_eei_score": round(proj_eei, 2),
        "will_exceed_gwp_target": bool(harvest_kg > 0 and proj_gwp_fu > gwp_target),
        "will_exceed_energy_target": bool(harvest_kg > 0 and proj_e_int > energy_target),
    }

    # --- Validasi Teknis Deviasi DSS vs Perhitungan Manual (Bab E.3: delta <= 5-10%) ---
    manual_gwp_check = cycle.get("manual_gwp_check")
    if manual_gwp_check is not None and float(manual_gwp_check) > 0 and harvest_kg > 0:
        ref_val = float(manual_gwp_check)
        dev_pct = abs(gwp_fu - ref_val) / ref_val * 100.0
        if dev_pct <= 5.0:
            val_status = "sangat_akurat"
        elif dev_pct <= 10.0:
            val_status = "memenuhi"
        else:
            val_status = "perlu_periksa"
        validation = {
            "manual_gwp_check": round(ref_val, 3),
            "dss_gwp_fu": round(gwp_fu, 3),
            "deviation_pct": round(dev_pct, 2),
            "within_tolerance": dev_pct <= 10.0,
            "strict_pass": dev_pct <= 5.0,
            "status": val_status,
        }
    else:
        validation = {
            "manual_gwp_check": float(manual_gwp_check) if manual_gwp_check is not None else None,
            "dss_gwp_fu": round(gwp_fu, 3),
            "deviation_pct": None,
            "within_tolerance": None,
            "strict_pass": None,
            "status": "belum_diisi",
        }

    return {
        "cycle_id": cycle["cycle_id"],
        "name": cycle["name"],
        "unit_name": cycle.get("unit_name") or "Greenhouse Unit 1",
        "phase_type": cycle["phase_type"],
        "is_active": bool(cycle["is_active"]),
        "includes_live_iot": include_iot,
        "notes": cycle.get("notes", ""),
        "greenhouse_area_m2": round(area_m2, 2),
        "cycle_duration_days": duration_days,
        "elapsed_days": round(elapsed_days, 1),
        # 4 KPI Utama Capaian Kegiatan
        "harvest_yield_kg": round(harvest_kg, 3),
        "harvest_price_per_kg": round(price_per_kg, 0),
        "economic_value_idr": round(economic_value_idr, 0),
        "net_value_idr": round(net_value_idr, 0),
        "total_cost_idr": round(total_cost_idr, 0),
        "total_nutrient_ml": round(total_nutrient_ml, 1),
        "total_nutrient_l": round(total_nutrient_ml / 1000.0, 3),
        "eei_score": round(eei_score, 2),
        "eei_idr_per_kg_co2e": round(eei_idr_per_kg_co2e, 0),
        "eei_yield_per_co2e": round(eei_yield_per_co2e, 3),
        "eei_category": eei_category,
        # 4 Indikator Inti Proposal Bab E.1 (FU1 = per 1 kg produk segar)
        "gwp_fu": round(gwp_fu, 3),
        "carbon_intensity_kg_co2e_per_kg": round(gwp_fu, 3),
        "energy_intensity_kwh_per_kg": round(energy_intensity_kwh_per_kg, 3),
        "water_intensity_m3_per_kg": round(water_intensity_m3_per_kg, 4),
        "energy_cost_idr_per_kg": round(energy_cost_idr_per_kg, 0),
        # FU2, Target, Sensitivitas, Prediksi, Validasi
        "fu2": fu2,
        "targets": targets,
        "sensitivity": sensitivity,
        "projection": projection,
        "validation": validation,
        # LCI & Breakdown
        "lci": {
            "energy_kwh": round(energy_kwh, 3),
            "water_l": round(water_l, 2),
            "water_m3": round(water_m3, 4),
            "nutrient_a_ml": round(nut_a_ml, 1),
            "nutrient_b_ml": round(nut_b_ml, 1),
            "ph_down_ml": round(ph_down_ml, 1),
        },
        "cost_breakdown_idr": {
            "electricity": round(cost_electricity, 0),
            "nutrients": round(cost_nutrients, 0),
            "water": round(cost_water, 0),
            "fixed": round(cost_fixed, 0),
        },
        "emission_breakdown_kg_co2e": {
            "electricity": round(em_electricity, 3),
            "nutrients": round(em_nutrients, 3),
            "water": round(em_water, 3),
            "fixed": round(em_fixed, 3),
            "total": round(total_emission_kg_co2e, 3),
        },
        "bc_ratio": round(bc_ratio, 2),
    }


def _pct_change(before: float, after: float) -> Optional[float]:
    if before == 0:
        return None
    return round(((after - before) / before) * 100.0, 1)


def simulate_what_if(
    cycle: Dict[str, Any],
    factors: Dict[str, Any],
    iot_totals: Optional[Dict[str, float]] = None,
    energy_change_pct: float = 0.0,
    nutrient_change_pct: float = 0.0,
    water_change_pct: float = 0.0,
    yield_change_pct: float = 0.0,
) -> Dict[str, Any]:
    """Run a What-If operational scenario (Proposal Bab E.2 & E.3) without modifying DB."""
    baseline = evaluate_cycle_lca(cycle, factors, iot_totals=iot_totals)
    e_mult = max(0.0, 1.0 + energy_change_pct / 100.0)
    n_mult = max(0.0, 1.0 + nutrient_change_pct / 100.0)
    w_mult = max(0.0, 1.0 + water_change_pct / 100.0)
    y_mult = max(0.05, 1.0 + yield_change_pct / 100.0)

    lci = baseline["lci"]
    sim_cycle = {
        **cycle,
        "is_active": False,  # use already-merged totals directly
        "manual_energy_kwh": lci["energy_kwh"] * e_mult,
        "manual_water_l": lci["water_l"] * w_mult,
        "manual_nutrient_a_ml": lci["nutrient_a_ml"] * n_mult,
        "manual_nutrient_b_ml": lci["nutrient_b_ml"] * n_mult,
        "manual_ph_down_ml": lci["ph_down_ml"] * n_mult,
        "harvest_yield_kg": baseline["harvest_yield_kg"] * y_mult,
    }
    scenario = evaluate_cycle_lca(sim_cycle, factors, iot_totals=None)

    return {
        "cycle_id": cycle["cycle_id"],
        "cycle_name": cycle["name"],
        "adjustments": {
            "energy_change_pct": round(energy_change_pct, 1),
            "nutrient_change_pct": round(nutrient_change_pct, 1),
            "water_change_pct": round(water_change_pct, 1),
            "yield_change_pct": round(yield_change_pct, 1),
        },
        "baseline": {
            "gwp_fu": baseline["gwp_fu"],
            "energy_intensity_kwh_per_kg": baseline["energy_intensity_kwh_per_kg"],
            "water_intensity_m3_per_kg": baseline["water_intensity_m3_per_kg"],
            "energy_cost_idr_per_kg": baseline["energy_cost_idr_per_kg"],
            "total_cost_idr": baseline["total_cost_idr"],
            "total_emission_kg_co2e": baseline["emission_breakdown_kg_co2e"]["total"],
            "eei_score": baseline["eei_score"],
            "targets": baseline["targets"],
        },
        "scenario": {
            "gwp_fu": scenario["gwp_fu"],
            "energy_intensity_kwh_per_kg": scenario["energy_intensity_kwh_per_kg"],
            "water_intensity_m3_per_kg": scenario["water_intensity_m3_per_kg"],
            "energy_cost_idr_per_kg": scenario["energy_cost_idr_per_kg"],
            "total_cost_idr": scenario["total_cost_idr"],
            "total_emission_kg_co2e": scenario["emission_breakdown_kg_co2e"]["total"],
            "eei_score": scenario["eei_score"],
            "targets": scenario["targets"],
        },
        "deltas_pct": {
            "gwp_fu": _pct_change(baseline["gwp_fu"], scenario["gwp_fu"]),
            "energy_intensity_kwh_per_kg": _pct_change(
                baseline["energy_intensity_kwh_per_kg"],
                scenario["energy_intensity_kwh_per_kg"],
            ),
            "water_intensity_m3_per_kg": _pct_change(
                baseline["water_intensity_m3_per_kg"],
                scenario["water_intensity_m3_per_kg"],
            ),
            "energy_cost_idr_per_kg": _pct_change(
                baseline["energy_cost_idr_per_kg"],
                scenario["energy_cost_idr_per_kg"],
            ),
            "total_cost_idr": _pct_change(baseline["total_cost_idr"], scenario["total_cost_idr"]),
            "eei_score": _pct_change(baseline["eei_score"], scenario["eei_score"]),
        },
    }


def build_before_after_comparison(
    evaluated_cycles: List[Dict[str, Any]],
) -> Optional[Dict[str, Any]]:
    before = next((c for c in evaluated_cycles if c["phase_type"] == "before"), None)
    after = next(
        (c for c in evaluated_cycles if c["phase_type"] == "after" and c["is_active"]),
        None,
    ) or next((c for c in evaluated_cycles if c["phase_type"] == "after"), None)

    if not before or not after:
        return None

    return {
        "before_cycle": before["name"],
        "after_cycle": after["name"],
        "metrics": [
            {
                "key": "harvest_yield_kg",
                "label": "Hasil Panen (kg)",
                "before": before["harvest_yield_kg"],
                "after": after["harvest_yield_kg"],
                "delta_pct": _pct_change(before["harvest_yield_kg"], after["harvest_yield_kg"]),
                "better_when": "higher",
            },
            {
                "key": "gwp_fu",
                "label": "GWP per kg (kg CO2e/kg)",
                "before": before["gwp_fu"],
                "after": after["gwp_fu"],
                "delta_pct": _pct_change(before["gwp_fu"], after["gwp_fu"]),
                "better_when": "lower",
            },
            {
                "key": "energy_intensity_kwh_per_kg",
                "label": "Intensitas Energi (kWh/kg)",
                "before": before["energy_intensity_kwh_per_kg"],
                "after": after["energy_intensity_kwh_per_kg"],
                "delta_pct": _pct_change(
                    before["energy_intensity_kwh_per_kg"],
                    after["energy_intensity_kwh_per_kg"],
                ),
                "better_when": "lower",
            },
            {
                "key": "water_intensity_m3_per_kg",
                "label": "Penggunaan Air (m³/kg)",
                "before": before["water_intensity_m3_per_kg"],
                "after": after["water_intensity_m3_per_kg"],
                "delta_pct": _pct_change(
                    before["water_intensity_m3_per_kg"],
                    after["water_intensity_m3_per_kg"],
                ),
                "better_when": "lower",
            },
            {
                "key": "energy_cost_idr_per_kg",
                "label": "Biaya Energi per kg (Rp/kg)",
                "before": before["energy_cost_idr_per_kg"],
                "after": after["energy_cost_idr_per_kg"],
                "delta_pct": _pct_change(
                    before["energy_cost_idr_per_kg"],
                    after["energy_cost_idr_per_kg"],
                ),
                "better_when": "lower",
            },
            {
                "key": "total_cost_idr",
                "label": "Biaya Total (Rp)",
                "before": before["total_cost_idr"],
                "after": after["total_cost_idr"],
                "delta_pct": _pct_change(before["total_cost_idr"], after["total_cost_idr"]),
                "better_when": "lower",
            },
            {
                "key": "total_nutrient_ml",
                "label": "Nutrisi Total (mL)",
                "before": before["total_nutrient_ml"],
                "after": after["total_nutrient_ml"],
                "delta_pct": _pct_change(before["total_nutrient_ml"], after["total_nutrient_ml"]),
                "better_when": "lower",
            },
            {
                "key": "total_emission_kg_co2e",
                "label": "Emisi Total LCA (kg CO2e)",
                "before": before["emission_breakdown_kg_co2e"]["total"],
                "after": after["emission_breakdown_kg_co2e"]["total"],
                "delta_pct": _pct_change(
                    before["emission_breakdown_kg_co2e"]["total"],
                    after["emission_breakdown_kg_co2e"]["total"],
                ),
                "better_when": "lower",
            },
            {
                "key": "eei_score",
                "label": "Eco-Efficiency Index (EEI)",
                "before": before["eei_score"],
                "after": after["eei_score"],
                "delta_pct": _pct_change(before["eei_score"], after["eei_score"]),
                "better_when": "higher",
            },
        ],
    }


def generate_dss_recommendations(
    active_eval: Optional[Dict[str, Any]],
    comparison: Optional[Dict[str, Any]],
    state: LiveState,
    profile: Optional[Dict[str, Any]],
    settings: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """Decision Support System: maps real-time IoT, LCA targets, and end-of-cycle predictions to actions."""
    recs: List[Dict[str, Any]] = []

    if active_eval:
        targets = active_eval["targets"]
        proj = active_eval["projection"]
        em = active_eval["emission_breakdown_kg_co2e"]
        total_em = em["total"]

        # 1. Target threshold rules (Proposal Bab E.2: GWP_target & E_target)
        if targets["gwp_ok"] is False:
            recs.append(
                {
                    "id": "dss_gwp_over_target",
                    "priority": "high",
                    "category": "Target LCA — Emisi Karbon",
                    "title": f"GWP saat ini ({active_eval['gwp_fu']:.2f} kg CO₂e/kg) melebihi target ({targets['gwp_target']:.2f})",
                    "action": f"Fokuskan penghematan pada tuas paling sensitif ({active_eval['sensitivity']['top_lever']}) dan uji skenario What-If sebelum mengubah jadwal pompa.",
                    "impact": "Menurunkan emisi per kg panen agar kembali di bawah ambang GWP_target.",
                }
            )
        elif proj["will_exceed_gwp_target"] and proj["remaining_days"] > 0:
            recs.append(
                {
                    "id": "dss_gwp_projected_exceed",
                    "priority": "medium",
                    "category": "Peringatan Dini Prediktif",
                    "title": f"Proyeksi akhir siklus ({proj['projected_gwp_fu']:.2f} kg CO₂e/kg) berisiko melewati target ({targets['gwp_target']:.2f})",
                    "action": f"Sisa {proj['remaining_days']:.0f} hari siklus. Kurangi jam kerja beban listrik non-esensial atau jaga stabilitas pH/TDS agar bobot panen tetap tinggi.",
                    "impact": "Mencegah kelebihan emisi karbon sebelum panen selesai.",
                }
            )

        if targets["energy_ok"] is False:
            recs.append(
                {
                    "id": "dss_energy_over_target",
                    "priority": "high",
                    "category": "Target LCA — Intensitas Energi",
                    "title": f"Intensitas energi ({active_eval['energy_intensity_kwh_per_kg']:.2f} kWh/kg) melebihi target ({targets['energy_target']:.2f})",
                    "action": "Periksa beban daya listrik dan atur jeda pompa sirkulasi pada malam hari jika aman untuk sistem hidroponik.",
                    "impact": f"Menekan biaya energi (saat ini Rp {int(active_eval['energy_cost_idr_per_kg']):,}/kg).",
                }
            )

        # 2. Hotspot rules
        if total_em > 0:
            elec_share = (em["electricity"] / total_em) * 100.0
            nut_share = (em["nutrients"] / total_em) * 100.0
            if elec_share >= 65.0:
                recs.append(
                    {
                        "id": "lca_electricity_hotspot",
                        "priority": "medium",
                        "category": "Hotspot LCA — Listrik",
                        "title": f"Listrik menyumbang {elec_share:.0f}% total emisi siklus",
                        "action": "Evaluasi durasi pompa sirkulasi dan beban listrik AC agar efisiensi energi per kg panen meningkat.",
                        "impact": "Menurunkan biaya listrik & emisi karbon sekaligus.",
                    }
                )
            if nut_share >= 25.0:
                recs.append(
                    {
                        "id": "lca_nutrient_hotspot",
                        "priority": "medium",
                        "category": "Hotspot LCA — Nutrisi",
                        "title": f"Nutrisi menyumbang {nut_share:.0f}% emisi ({active_eval['total_nutrient_ml']:.0f} mL)",
                        "action": "Lakukan dosing bertahap dan tunggu pencampuran penuh sebelum menambah dosis lagi.",
                        "impact": "Mengurangi pemborosan AB Mix dan biaya nutrisi.",
                    }
                )

        if active_eval["harvest_yield_kg"] <= 0:
            recs.append(
                {
                    "id": "missing_harvest",
                    "priority": "medium",
                    "category": "Kelengkapan Data",
                    "title": "Bobot hasil panen belum diisi",
                    "action": "Isi perkiraan atau hasil panen aktual (kg) agar GWP per kg, intensitas energi, dan EEI terhitung.",
                    "impact": "Mengaktifkan seluruh indikator keberlanjutan LCA.",
                }
            )
        elif comparison:
            gwp_metric = next((m for m in comparison["metrics"] if m["key"] == "gwp_fu"), None)
            eei_metric = next((m for m in comparison["metrics"] if m["key"] == "eei_score"), None)
            if gwp_metric and gwp_metric["delta_pct"] is not None and gwp_metric["delta_pct"] < 0:
                recs.append(
                    {
                        "id": "before_after_improved",
                        "priority": "low",
                        "category": "Evaluasi Before–After",
                        "title": f"Emisi per kg turun {abs(gwp_metric['delta_pct']):.1f}% dibanding baseline Before",
                        "action": "Pertahankan pengaturan saat ini dan ekspor CSV sebagai dokumentasi uji lapangan.",
                        "impact": (
                            f"EEI naik +{eei_metric['delta_pct']:.1f}%."
                            if eei_metric and eei_metric["delta_pct"] and eei_metric["delta_pct"] > 0
                            else "Keberlanjutan lingkungan meningkat."
                        ),
                    }
                )

    # 3. Real-time operational sensor -> DSS rules (hanya sensor yang terpasang aktual)
    q = state.latest_quality
    f = state.latest_flow
    if f and float(f.get("flow_l_min") or 0.0) < float(settings["min_flow_l_min"]):
        recs.append(
            {
                "id": "dss_no_flow",
                "priority": "high",
                "category": "Operasi & Aliran Air",
                "title": "Aliran air terhenti — risiko stres tanaman & pompa kering",
                "action": "Cek pompa sirkulasi, filter, dan selang segera. Dosing dikunci otomatis hingga aliran normal.",
                "impact": "Menjaga hasil panen dan mencegah pemborosan listrik pompa.",
            }
        )

    if q and profile:
        ph = q.get("ph")
        if ph is not None and q.get("ph_sensor_ok", True):
            if float(ph) < float(profile["ph_min"]):
                recs.append(
                    {
                        "id": "dss_ph_low",
                        "priority": "high",
                        "category": "Kualitas Air",
                        "title": f"pH terlalu rendah ({float(ph):.2f} < {profile['ph_min']:.1f})",
                        "action": "Jangan jalankan pH Down. Tambahkan air baku atau pH Up secara manual agar penyerapan hara normal.",
                        "impact": "Mencegah penurunan bobot panen.",
                    }
                )
            elif float(ph) > float(profile["ph_max"]):
                recs.append(
                    {
                        "id": "dss_ph_high",
                        "priority": "medium",
                        "category": "Kualitas Air",
                        "title": f"pH di atas target ({float(ph):.2f} > {profile['ph_max']:.1f})",
                        "action": "Berikan dosis kecil pH Down bertahap di halaman Dosing lalu tunggu pencampuran.",
                        "impact": "Menjaga penyerapan unsur hara AB Mix tetap efisien.",
                    }
                )

        tds1 = q.get("tds_1_ppm")
        tds2 = q.get("tds_2_ppm")
        if tds1 is not None and tds2 is not None:
            diff = abs(float(tds1) - float(tds2))
            if diff > float(settings["tds_divergence_tolerance_ppm"]):
                recs.append(
                    {
                        "id": "dss_tds_div",
                        "priority": "medium",
                        "category": "Validitas Sensor",
                        "title": f"Selisih TDS 1 & TDS 2 besar ({diff:.0f} ppm)",
                        "action": "Tunda dosing dan kalibrasi ulang probe TDS agar takaran nutrisi tidak boros.",
                        "impact": "Mencegah pemborosan biaya dan emisi nutrisi.",
                    }
                )

    if not recs:
        recs.append(
            {
                "id": "dss_optimal",
                "priority": "low",
                "category": "Status Optimal",
                "title": "Semua indikator kualitas air, energi, dan target LCA terkendali",
                "action": "Lanjutkan pemantauan rutin dan catat perkembangan panen secara berkala.",
                "impact": "Menjaga efisiensi biaya dan emisi karbon tetap stabil.",
            }
        )

    return recs


def build_lca_dss_payload(db: Database, state: LiveState) -> Dict[str, Any]:
    is_sim = state.is_simulation_active()
    factors = db.get_lca_factors()
    cycles = db.list_cycles(is_simulation=is_sim)
    iot_totals = db.get_iot_lci_totals(is_simulation=is_sim)
    pzem_history = db.get_pzem_history(limit=60, is_simulation=is_sim)
    evaluated = [
        evaluate_cycle_lca(c, factors, iot_totals=iot_totals, pzem_history=pzem_history)
        for c in cycles
    ]
    active_eval = next((c for c in evaluated if c["is_active"]), None) or (
        evaluated[0] if evaluated else None
    )
    comparison = build_before_after_comparison(evaluated)
    profile = db.get_active_profile("tank_A", is_simulation=is_sim)
    settings = db.get_settings()
    recommendations = generate_dss_recommendations(
        active_eval=active_eval,
        comparison=comparison,
        state=state,
        profile=profile,
        settings=settings,
    )
    return {
        "research_title": "Rancang Bangun Decision Support System Berbasis Life Cycle Assessment untuk Peningkatan Keberlanjutan Smart Greenhouse",
        "is_simulation": is_sim,
        "active_cycle": active_eval,
        "cycles": evaluated,
        "raw_cycles": cycles,
        "iot_totals": iot_totals,
        "factors": factors,
        "before_after": comparison,
        "recommendations": recommendations,
    }
