"""Life Cycle Assessment (LCA), Eco-Efficiency Index (EEI), and Decision Support System (DSS) engine.

Selaras dengan judul penelitian BIMA 2026:
"Rancang Bangun Decision Support System Berbasis Life Cycle Assessment untuk Peningkatan Keberlanjutan Smart Greenhouse"
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from .database import Database
from .state import LiveState


def evaluate_cycle_lca(
    cycle: Dict[str, Any],
    factors: Dict[str, Any],
    iot_totals: Optional[Dict[str, float]] = None,
) -> Dict[str, Any]:
    """Compute LCI totals, Biaya Total, Nutrisi Total, Dampak Lingkungan (LCA), and EEI."""
    include_iot = bool(cycle.get("is_active") and iot_totals is not None)
    iot = iot_totals or {}

    energy_kwh = float(cycle["manual_energy_kwh"]) + (
        float(iot.get("iot_energy_kwh", 0.0)) if include_iot else 0.0
    )
    water_l = float(cycle["manual_water_l"]) + (
        float(iot.get("iot_water_l", 0.0)) if include_iot else 0.0
    )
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

    # --- Biaya Total (IDR) ---
    cost_electricity = energy_kwh * float(factors["electricity_tariff_idr_kwh"])
    cost_nutrients = (
        nut_a_ml * float(factors["nutrient_a_price_idr_ml"])
        + nut_b_ml * float(factors["nutrient_b_price_idr_ml"])
        + ph_down_ml * float(factors["ph_down_price_idr_ml"])
    )
    cost_water = water_l * float(factors["water_price_idr_l"])
    cost_fixed = float(cycle["fixed_cost_idr"])
    total_cost_idr = cost_electricity + cost_nutrients + cost_water + cost_fixed

    # --- Dampak Lingkungan / LCA (kg CO2e) ---
    em_electricity = energy_kwh * float(factors["electricity_ef_kg_co2e_kwh"])
    em_nutrients = ((nut_a_ml + nut_b_ml) / 1000.0) * float(
        factors["nutrient_ef_kg_co2e_l"]
    ) + (ph_down_ml / 1000.0) * float(factors["ph_down_ef_kg_co2e_l"])
    em_water = (water_l / 1000.0) * float(factors["water_ef_kg_co2e_m3"])
    em_fixed = float(cycle["fixed_emission_kg_co2e"])
    total_emission_kg_co2e = em_electricity + em_nutrients + em_water + em_fixed

    # --- Hasil Panen & Nilai Ekonomi ---
    harvest_kg = float(cycle["harvest_yield_kg"])
    price_per_kg = float(cycle["harvest_price_per_kg"])
    economic_value_idr = harvest_kg * price_per_kg
    net_value_idr = economic_value_idr - total_cost_idr

    # --- Eco-Efficiency Index (EEI) ---
    # Definisi standar WBCSD / ISO 14045:
    #   EEI_ekonomi = Nilai Ekonomi (Rp) / Dampak Lingkungan Total (kg CO2e)
    #   EEI_indeks  = Nilai Ekonomi (ribu Rp) / Dampak Lingkungan Total (kg CO2e)
    #   EEI_panen   = Hasil Panen (kg) / Dampak Lingkungan Total (kg CO2e)
    if total_emission_kg_co2e > 0:
        eei_idr_per_kg_co2e = economic_value_idr / total_emission_kg_co2e
        eei_score = eei_idr_per_kg_co2e / 1000.0  # skala indeks (ribu Rp / kg CO2e)
        eei_yield_per_co2e = harvest_kg / total_emission_kg_co2e
    else:
        eei_idr_per_kg_co2e = 0.0
        eei_score = 0.0
        eei_yield_per_co2e = 0.0

    carbon_intensity = (
        total_emission_kg_co2e / harvest_kg if harvest_kg > 0 else 0.0
    )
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

    return {
        "cycle_id": cycle["cycle_id"],
        "name": cycle["name"],
        "phase_type": cycle["phase_type"],
        "is_active": bool(cycle["is_active"]),
        "includes_live_iot": include_iot,
        "notes": cycle.get("notes", ""),
        # 4 KPI Utama Slide Capaian Kegiatan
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
        # LCI & Breakdown
        "lci": {
            "energy_kwh": round(energy_kwh, 3),
            "water_l": round(water_l, 2),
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
        "carbon_intensity_kg_co2e_per_kg": round(carbon_intensity, 3),
        "bc_ratio": round(bc_ratio, 2),
    }


def _pct_change(before: float, after: float) -> Optional[float]:
    if before == 0:
        return None
    return round(((after - before) / before) * 100.0, 1)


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
                "label": "Emisi LCA (kg CO2e)",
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
    """Decision Support System: maps real-time IoT & LCA indicators to operational actions."""
    recs: List[Dict[str, Any]] = []

    if active_eval:
        em = active_eval["emission_breakdown_kg_co2e"]
        total_em = em["total"]
        if total_em > 0:
            elec_share = (em["electricity"] / total_em) * 100.0
            nut_share = (em["nutrients"] / total_em) * 100.0
            if elec_share >= 65.0:
                recs.append(
                    {
                        "id": "lca_electricity_hotspot",
                        "priority": "high",
                        "category": "Hotspot LCA — Energi Listrik",
                        "title": f"Listrik menyumbang {elec_share:.0f}% total emisi karbon LCA",
                        "action": "Evaluasi jadwal kerja pompa sirkulasi (mis. interval siklik pada malam hari jika aman untuk DFT) dan cek efisiensi beban AC pada PZEM-004T untuk meningkatkan EEI.",
                        "impact": "Menurunkan biaya listrik & kg CO2e secara signifikan.",
                    }
                )
            if nut_share >= 25.0:
                recs.append(
                    {
                        "id": "lca_nutrient_hotspot",
                        "priority": "medium",
                        "category": "Hotspot LCA — Efisiensi Nutrisi",
                        "title": f"Nutrisi menyumbang {nut_share:.0f}% total emisi LCA ({active_eval['total_nutrient_ml']:.0f} mL)",
                        "action": "Pastikan dosing dilakukan bertahap sesuai fase pertumbuhan dan tunggu pencampuran penuh sebelum koreksi ulang agar tidak terjadi pemborosan AB Mix.",
                        "impact": "Mengurangi biaya nutrisi & beban lingkungan.",
                    }
                )

        if active_eval["harvest_yield_kg"] <= 0:
            recs.append(
                {
                    "id": "missing_harvest",
                    "priority": "medium",
                    "category": "Kelengkapan Data LCI",
                    "title": "Data bobot Hasil Panen belum diisi pada siklus aktif",
                    "action": "Masukkan estimasi atau bobot segar panen aktual (kg) pada panel Siklus Budidaya agar Eco-Efficiency Index (EEI) dan intensitas karbon dapat dihitung akurat.",
                    "impact": "Mengaktifkan indikator EEI untuk laporan penelitian.",
                }
            )
        elif comparison:
            eei_metric = next((m for m in comparison["metrics"] if m["key"] == "eei_score"), None)
            if eei_metric and eei_metric["delta_pct"] is not None:
                if eei_metric["delta_pct"] > 0:
                    recs.append(
                        {
                            "id": "eei_improved",
                            "priority": "low",
                            "category": "Keberlanjutan (Before–After)",
                            "title": f"Eco-Efficiency Index meningkat +{eei_metric['delta_pct']:.1f}% dibanding baseline Before",
                            "action": "Pertahankan profil target pH/TDS dan jadwal operasi saat ini, serta ekspor CSV LCI untuk dokumentasi uji lapangan Before–After.",
                            "impact": "Mendukung pencapaian target keberlanjutan Smart Greenhouse.",
                        }
                    )
                else:
                    recs.append(
                        {
                            "id": "eei_below_baseline",
                            "priority": "high",
                            "category": "Keberlanjutan (Before–After)",
                            "title": f"EEI saat ini ({eei_metric['after']}) lebih rendah dari baseline Before ({eei_metric['before']})",
                            "action": "Periksa pemakaian listrik kWh, dosis nutrisi berlebih, atau produktivitas panen pada siklus aktif.",
                            "impact": "Mencegah penurunan efisiensi ekonomi & lingkungan.",
                        }
                    )

    # Real-time operational sensor -> DSS rules
    q = state.latest_quality
    f = state.latest_flow
    if f and float(f.get("flow_l_min") or 0.0) < float(settings["min_flow_l_min"]):
        recs.append(
            {
                "id": "dss_no_flow",
                "priority": "high",
                "category": "Operasi & Risiko Panen",
                "title": "Aliran sirkulasi terhenti — risiko stres tanaman & pemborosan listrik pompa kering",
                "action": "Periksa pompa sirkulasi, filter, dan pipa segera. Dosing dikunci otomatis demi mencegah penumpukan nutrisi pekat.",
                "impact": "Menjaga hasil panen & melindungi peralatan.",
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
                        "category": "Kualitas Air & Penyerapan Hara",
                        "title": f"pH terlalu rendah ({float(ph):.2f} < {profile['ph_min']:.1f})",
                        "action": "Jangan aktifkan pompa pH Down. Lakukan koreksi manual pH Up / penambahan air baku terukur agar penyerapan nutrisi Pakcoy tetap optimal.",
                        "impact": "Mencegah penurunan bobot panen akibat defisiensi hara.",
                    }
                )
            elif float(ph) > float(profile["ph_max"]):
                recs.append(
                    {
                        "id": "dss_ph_high",
                        "priority": "medium",
                        "category": "Kualitas Air & Penyerapan Hara",
                        "title": f"pH di atas target ({float(ph):.2f} > {profile['ph_max']:.1f})",
                        "action": "Berikan dosis kecil pH Down secara bertahap lewat halaman Dosing Control, lalu tunggu waktu pencampuran sebelum evaluasi ulang.",
                        "impact": "Menjaga efisiensi penyerapan unsur hara AB Mix.",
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
                        "category": "Validitas Data & Efisiensi Nutrisi",
                        "title": f"Selisih TDS 1 & TDS 2 besar ({diff:.0f} ppm)",
                        "action": "Tunda dosing otomatis dan kalibrasi ulang probe TDS 1 & TDS 2 untuk mencegah kesalahan takaran (over-dosing) nutrisi.",
                        "impact": "Mencegah pemborosan biaya & emisi nutrisi.",
                    }
                )

    if not recs:
        recs.append(
            {
                "id": "dss_optimal",
                "priority": "low",
                "category": "Status Operasi Optimal",
                "title": "Seluruh indikator kualitas air, aliran, dan LCA berada dalam batas terkendali",
                "action": "Lanjutkan pemantauan berkala dan catat pengamatan pertumbuhan Pakcoy harian.",
                "impact": "Menjaga kestabilan Eco-Efficiency Index.",
            }
        )

    return recs


def build_lca_dss_payload(db: Database, state: LiveState) -> Dict[str, Any]:
    is_sim = state.is_simulation_active()
    factors = db.get_lca_factors()
    cycles = db.list_cycles(is_simulation=is_sim)
    iot_totals = db.get_iot_lci_totals(is_simulation=is_sim)
    evaluated = [evaluate_cycle_lca(c, factors, iot_totals=iot_totals) for c in cycles]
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
