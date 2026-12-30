import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  Download,
  Droplets,
  Leaf,
  Lightbulb,
  Plus,
  Save,
  Scale,
  Sliders,
  Sprout,
} from "lucide-react";
import { api } from "../api";
import type { LcaDssSummary, LcaFactors, RawCultivationCycle, SystemSnapshot } from "../types";

function formatIdr(val: number): string {
  return `Rp ${Math.round(val).toLocaleString("id-ID")}`;
}

export function LcaDssPage({ snapshot }: { snapshot: SystemSnapshot }) {
  const [data, setData] = useState<LcaDssSummary | null>(null);
  const [selectedCycleId, setSelectedCycleId] = useState<string>("");
  const [cycleForm, setCycleForm] = useState<RawCultivationCycle | null>(null);
  const [factorsForm, setFactorsForm] = useState<LcaFactors | null>(null);
  const [showFactors, setShowFactors] = useState(false);
  const [showNewCycle, setShowNewCycle] = useState(false);
  const [newCycle, setNewCycle] = useState({
    name: "",
    phase_type: "after" as "before" | "after",
    harvest_yield_kg: 0,
    harvest_price_per_kg: 25000,
    fixed_cost_idr: 0,
    fixed_emission_kg_co2e: 0,
    notes: "",
  });
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const res = await api.getLcaSummary();
    setData(res);
    setFactorsForm(res.factors);
    const currentId =
      res.raw_cycles.find((c) => c.cycle_id === selectedCycleId)?.cycle_id ||
      res.active_cycle?.cycle_id ||
      res.raw_cycles[0]?.cycle_id ||
      "";
    setSelectedCycleId(currentId);
    const raw = res.raw_cycles.find((c) => c.cycle_id === currentId) || null;
    setCycleForm(raw);
  };

  useEffect(() => {
    load().catch(console.error);
  }, [snapshot.pzem?.timestamp, snapshot.quality?.timestamp, snapshot.simulation_enabled]);

  const handleCreateCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    const slug =
      newCycle.name
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 32) || `siklus_${Date.now().toString().slice(-4)}`;
    const cycleId = `${slug}_${Date.now().toString().slice(-3)}`;
    try {
      await api.createCycle({
        cycle_id: cycleId,
        name: newCycle.name.trim(),
        phase_type: newCycle.phase_type,
        profile_id: snapshot.active_profile?.profile_id || "",
        harvest_yield_kg: Number(newCycle.harvest_yield_kg),
        harvest_price_per_kg: Number(newCycle.harvest_price_per_kg),
        fixed_cost_idr: Number(newCycle.fixed_cost_idr),
        fixed_emission_kg_co2e: Number(newCycle.fixed_emission_kg_co2e),
        notes: newCycle.notes,
      });
      setShowNewCycle(false);
      setNewCycle({
        name: "",
        phase_type: "after",
        harvest_yield_kg: 0,
        harvest_price_per_kg: 25000,
        fixed_cost_idr: 0,
        fixed_emission_kg_co2e: 0,
        notes: "",
      });
      setMsg(`Siklus budidaya "${newCycle.name.trim()}" berhasil dibuat.`);
      await load();
    } catch (err) {
      setMsg(`Gagal membuat siklus: ${(err as Error).message}`);
    }
  };

  const handleSelectCycle = (id: string) => {
    setSelectedCycleId(id);
    if (data) {
      const raw = data.raw_cycles.find((c) => c.cycle_id === id) || null;
      setCycleForm(raw);
    }
  };

  const handleSaveCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycleForm) return;
    setMsg(null);
    try {
      await api.updateCycle(cycleForm.cycle_id, {
        name: cycleForm.name,
        phase_type: cycleForm.phase_type,
        harvest_yield_kg: Number(cycleForm.harvest_yield_kg),
        harvest_price_per_kg: Number(cycleForm.harvest_price_per_kg),
        manual_energy_kwh: Number(cycleForm.manual_energy_kwh),
        manual_water_l: Number(cycleForm.manual_water_l),
        manual_nutrient_a_ml: Number(cycleForm.manual_nutrient_a_ml),
        manual_nutrient_b_ml: Number(cycleForm.manual_nutrient_b_ml),
        manual_ph_down_ml: Number(cycleForm.manual_ph_down_ml),
        fixed_cost_idr: Number(cycleForm.fixed_cost_idr),
        fixed_emission_kg_co2e: Number(cycleForm.fixed_emission_kg_co2e),
        notes: cycleForm.notes,
      });
      setMsg(`Data siklus "${cycleForm.name}" berhasil diperbarui & EEI dihitung ulang.`);
      await load();
    } catch (err) {
      setMsg(`Gagal menyimpan siklus: ${(err as Error).message}`);
    }
  };

  const handleSaveFactors = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!factorsForm) return;
    setMsg(null);
    try {
      await api.updateLcaFactors({
        electricity_tariff_idr_kwh: Number(factorsForm.electricity_tariff_idr_kwh),
        electricity_ef_kg_co2e_kwh: Number(factorsForm.electricity_ef_kg_co2e_kwh),
        nutrient_a_price_idr_ml: Number(factorsForm.nutrient_a_price_idr_ml),
        nutrient_b_price_idr_ml: Number(factorsForm.nutrient_b_price_idr_ml),
        ph_down_price_idr_ml: Number(factorsForm.ph_down_price_idr_ml),
        nutrient_ef_kg_co2e_l: Number(factorsForm.nutrient_ef_kg_co2e_l),
        ph_down_ef_kg_co2e_l: Number(factorsForm.ph_down_ef_kg_co2e_l),
        water_price_idr_l: Number(factorsForm.water_price_idr_l),
        water_ef_kg_co2e_m3: Number(factorsForm.water_ef_kg_co2e_m3),
        reference_note: factorsForm.reference_note,
      });
      setMsg("Faktor emisi LCA & tarif biaya LCI berhasil disimpan.");
      setShowFactors(false);
      await load();
    } catch (err) {
      setMsg(`Gagal menyimpan faktor LCA: ${(err as Error).message}`);
    }
  };

  if (!data) {
    return <div className="py-12 text-center text-sm text-slate-500">Memuat modul LCA & DSS...</div>;
  }

  if (!data.active_cycle) {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-800 via-teal-800 to-teal-900 p-5 text-white shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
            <Leaf className="h-3.5 w-3.5" /> Analisis LCA &amp; Eco-Efficiency
          </div>
          <p className="mt-2 text-xs text-teal-100">
            Listrik <strong>{data.iot_totals.iot_energy_kwh} kWh</strong> • Air{" "}
            <strong>{data.iot_totals.iot_water_l} L</strong> • Nutrisi{" "}
            <strong>
              {(
                data.iot_totals.iot_nutrient_a_ml +
                data.iot_totals.iot_nutrient_b_ml +
                data.iot_totals.iot_ph_down_ml
              ).toFixed(1)}{" "}
              mL
            </strong>
          </p>
        </div>

        {msg && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> {msg}
          </div>
        )}

        <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-8 text-center">
          <h3 className="text-base font-bold text-slate-900">Belum ada siklus budidaya</h3>
          <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
            Buat siklus budidaya untuk mulai mencatat hasil panen, biaya, dan indeks keberlanjutan.
          </p>
          {!showNewCycle && (
            <button
              onClick={() => setShowNewCycle(true)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Plus className="h-4 w-4" /> Buat Siklus
            </button>
          )}
        </div>

        {showNewCycle && (
          <form
            onSubmit={handleCreateCycle}
            className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4"
          >
            <h3 className="text-sm font-bold text-slate-800">Tambah Siklus Budidaya Baru</h3>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Nama Siklus *</label>
                <input
                  required
                  placeholder="mis. Siklus 01 — Pakcoy Real"
                  value={newCycle.name}
                  onChange={(e) => setNewCycle({ ...newCycle, name: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Tipe Fase</label>
                <select
                  value={newCycle.phase_type}
                  onChange={(e) =>
                    setNewCycle({ ...newCycle, phase_type: e.target.value as "before" | "after" })
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                >
                  <option value="after">After (Smart Greenhouse + DSS)</option>
                  <option value="before">Before (Baseline Konvensional)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Harga Jual (Rp/kg)</label>
                <input
                  type="number"
                  step="500"
                  value={newCycle.harvest_price_per_kg}
                  onChange={(e) =>
                    setNewCycle({ ...newCycle, harvest_price_per_kg: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Hasil Panen Awal (kg)</label>
                <input
                  type="number"
                  step="0.05"
                  value={newCycle.harvest_yield_kg}
                  onChange={(e) =>
                    setNewCycle({ ...newCycle, harvest_yield_kg: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Biaya Tetap/Media (Rp)</label>
                <input
                  type="number"
                  step="1000"
                  value={newCycle.fixed_cost_idr}
                  onChange={(e) =>
                    setNewCycle({ ...newCycle, fixed_cost_idr: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
              <div>
                <label className="mb-1 block font-semibold text-slate-600">Catatan</label>
                <input
                  placeholder="Catatan percobaan..."
                  value={newCycle.notes}
                  onChange={(e) => setNewCycle({ ...newCycle, notes: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewCycle(false)}
                className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
              >
                Batal
              </button>
              <button
                type="submit"
                className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
              >
                Simpan Siklus
              </button>
            </div>
          </form>
        )}
      </div>
    );
  }

  const active = data.active_cycle;
  const em = active.emission_breakdown_kg_co2e;
  const cost = active.cost_breakdown_idr;

  const breakdownChart = [
    { name: "Listrik", biaya_rb: Math.round(cost.electricity / 1000), emisi: em.electricity },
    { name: "Nutrisi & pH", biaya_rb: Math.round(cost.nutrients / 1000), emisi: em.nutrients },
    { name: "Air", biaya_rb: Math.round(cost.water / 1000), emisi: em.water },
    { name: "Tetap/Media", biaya_rb: Math.round(cost.fixed / 1000), emisi: em.fixed },
  ];

  const beforeAfterChart = data.before_after
    ? [
        {
          name: "Panen (kg)",
          Before: data.before_after.metrics[0].before,
          After: data.before_after.metrics[0].after,
        },
        {
          name: "Emisi (kg CO2e)",
          Before: data.before_after.metrics[3].before,
          After: data.before_after.metrics[3].after,
        },
        {
          name: "EEI Skor",
          Before: data.before_after.metrics[4].before,
          After: data.before_after.metrics[4].after,
        },
      ]
    : [];

  return (
    <div className="space-y-6">
      {/* Research Header Banner */}
      <div className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-800 via-teal-800 to-teal-900 p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
              <Leaf className="h-3.5 w-3.5" /> Decision Support System Berbasis Life Cycle Assessment (LCA)
            </div>
            <h2 className="mt-2 text-lg font-bold leading-snug sm:text-xl">
              {data.research_title}
            </h2>
            <p className="mt-1 text-xs text-teal-100">
              Siklus: <strong>{active.name}</strong> • Listrik{" "}
              <strong>{data.iot_totals.iot_energy_kwh} kWh</strong> • Air{" "}
              <strong>{data.iot_totals.iot_water_l} L</strong> • Nutrisi{" "}
              <strong>
                {(
                  data.iot_totals.iot_nutrient_a_ml +
                  data.iot_totals.iot_nutrient_b_ml +
                  data.iot_totals.iot_ph_down_ml
                ).toFixed(1)}{" "}
                mL
              </strong>
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => setShowNewCycle(!showNewCycle)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Plus className="h-4 w-4" /> Tambah Siklus
            </button>
            <button
              onClick={() => setShowFactors(!showFactors)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Sliders className="h-4 w-4" /> Faktor Emisi & Tarif
            </button>
            <a
              href="/api/export/lca_summary.csv"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-xs font-bold text-teal-900 hover:bg-teal-50"
            >
              <Download className="h-4 w-4" /> Ekspor CSV LCI & EEI
            </a>
          </div>
        </div>
      </div>

      {showNewCycle && (
        <form
          onSubmit={handleCreateCycle}
          className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4"
        >
          <h3 className="text-sm font-bold text-slate-800">Tambah Siklus Budidaya Baru</h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Nama Siklus *</label>
              <input
                required
                placeholder="mis. Siklus 02 — Selada Real"
                value={newCycle.name}
                onChange={(e) => setNewCycle({ ...newCycle, name: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Tipe Fase</label>
              <select
                value={newCycle.phase_type}
                onChange={(e) =>
                  setNewCycle({ ...newCycle, phase_type: e.target.value as "before" | "after" })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              >
                <option value="after">After (Smart Greenhouse + DSS)</option>
                <option value="before">Before (Baseline Konvensional)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Harga Jual (Rp/kg)</label>
              <input
                type="number"
                step="500"
                value={newCycle.harvest_price_per_kg}
                onChange={(e) =>
                  setNewCycle({ ...newCycle, harvest_price_per_kg: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Hasil Panen (kg)</label>
              <input
                type="number"
                step="0.05"
                value={newCycle.harvest_yield_kg}
                onChange={(e) =>
                  setNewCycle({ ...newCycle, harvest_yield_kg: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Biaya Tetap/Media (Rp)</label>
              <input
                type="number"
                step="1000"
                value={newCycle.fixed_cost_idr}
                onChange={(e) =>
                  setNewCycle({ ...newCycle, fixed_cost_idr: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Catatan</label>
              <input
                placeholder="Catatan percobaan..."
                value={newCycle.notes}
                onChange={(e) => setNewCycle({ ...newCycle, notes: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewCycle(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              Simpan Siklus
            </button>
          </div>
        </form>
      )}

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> {msg}
        </div>
      )}

      {/* 4 MAIN CAPAIAN KEGIATAN CARDS (Exact Match with Slide 2) */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* 1. Hasil Panen */}
        <div className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Hasil Panen
            </span>
            <div className="rounded-xl bg-emerald-50 p-2 text-emerald-700">
              <Sprout className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="text-3xl font-extrabold text-slate-900">
              {active.harvest_yield_kg.toFixed(2)}
            </span>
            <span className="text-sm font-semibold text-slate-500">kg</span>
          </div>
          <div className="mt-2 text-xs text-slate-600">
            Nilai Ekonomi: <strong>{formatIdr(active.economic_value_idr)}</strong>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            Harga: {formatIdr(active.harvest_price_per_kg)}/kg • B/C Ratio: {active.bc_ratio}×
          </div>
        </div>

        {/* 2. Biaya Total */}
        <div className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-700">
              Biaya Total
            </span>
            <div className="rounded-xl bg-amber-50 p-2 text-amber-700">
              <Banknote className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 text-2xl font-extrabold text-slate-900 sm:text-3xl">
            {formatIdr(active.total_cost_idr)}
          </div>
          <div className="mt-2 text-xs text-slate-600">
            Listrik {formatIdr(cost.electricity)} • Nutrisi {formatIdr(cost.nutrients)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            Air {formatIdr(cost.water)} • Tetap/Media {formatIdr(cost.fixed)}
          </div>
        </div>

        {/* 3. Nutrisi Total */}
        <div className="rounded-2xl border border-sky-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-700">
              Nutrisi Total
            </span>
            <div className="rounded-xl bg-sky-50 p-2 text-sky-700">
              <Droplets className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-1.5">
            <span className="text-3xl font-extrabold text-slate-900">
              {active.total_nutrient_ml.toFixed(0)}
            </span>
            <span className="text-sm font-semibold text-slate-500">mL</span>
            <span className="text-xs text-slate-400">({active.total_nutrient_l.toFixed(2)} L)</span>
          </div>
          <div className="mt-2 text-xs text-slate-600">
            A: <strong>{active.lci.nutrient_a_ml} mL</strong> • B:{" "}
            <strong>{active.lci.nutrient_b_ml} mL</strong>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-400">
            pH Down: {active.lci.ph_down_ml} mL • Listrik: {active.lci.energy_kwh} kWh
          </div>
        </div>

        {/* 4. Eco-Efficiency Index (EEI) */}
        <div className="rounded-2xl border-2 border-teal-500 bg-teal-50/60 p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-teal-800">
              Eco-Efficiency Index (EEI)
            </span>
            <div className="rounded-xl bg-teal-700 p-2 text-white">
              <Scale className="h-5 w-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline gap-2">
            <span className="text-3xl font-extrabold text-teal-900">
              {active.eei_score.toFixed(2)}
            </span>
            <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[11px] font-bold text-white">
              {active.eei_category}
            </span>
          </div>
          <div className="mt-2 text-xs text-teal-900">
            Emisi LCA: <strong>{em.total.toFixed(3)} kg CO₂e</strong> (
            {active.carbon_intensity_kg_co2e_per_kg.toFixed(2)} kg CO₂e/kg)
          </div>
          <div className="mt-0.5 text-[11px] text-teal-800/80">
            EEI = Nilai Ekonomi (rb Rp) / Emisi LCA ({formatIdr(active.eei_idr_per_kg_co2e)}/kg CO₂e)
          </div>
        </div>
      </div>

      {/* Collapsible LCI Factors & Emission Parameters Editor */}
      {showFactors && factorsForm && (
        <form
          onSubmit={handleSaveFactors}
          className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Parameter Faktor Emisi LCA & Tarif Biaya (LCI)
            </h3>
            <p className="text-xs text-slate-500">
              Sesuaikan angka tarif PLN dan faktor emisi karbon sesuai dokumen metodologi LCA penelitian.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            <FieldInput
              label="Tarif Listrik (Rp / kWh)"
              value={factorsForm.electricity_tariff_idr_kwh}
              step="0.1"
              onChange={(v) => setFactorsForm({ ...factorsForm, electricity_tariff_idr_kwh: v })}
            />
            <FieldInput
              label="Faktor Emisi Listrik (kg CO2e / kWh)"
              value={factorsForm.electricity_ef_kg_co2e_kwh}
              step="0.01"
              onChange={(v) => setFactorsForm({ ...factorsForm, electricity_ef_kg_co2e_kwh: v })}
            />
            <FieldInput
              label="Harga Nutrisi A (Rp / mL)"
              value={factorsForm.nutrient_a_price_idr_ml}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, nutrient_a_price_idr_ml: v })}
            />
            <FieldInput
              label="Harga Nutrisi B (Rp / mL)"
              value={factorsForm.nutrient_b_price_idr_ml}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, nutrient_b_price_idr_ml: v })}
            />
            <FieldInput
              label="Harga pH Down (Rp / mL)"
              value={factorsForm.ph_down_price_idr_ml}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, ph_down_price_idr_ml: v })}
            />
            <FieldInput
              label="Faktor Emisi AB Mix (kg CO2e / L)"
              value={factorsForm.nutrient_ef_kg_co2e_l}
              step="0.05"
              onChange={(v) => setFactorsForm({ ...factorsForm, nutrient_ef_kg_co2e_l: v })}
            />
            <FieldInput
              label="Faktor Emisi pH Down (kg CO2e / L)"
              value={factorsForm.ph_down_ef_kg_co2e_l}
              step="0.05"
              onChange={(v) => setFactorsForm({ ...factorsForm, ph_down_ef_kg_co2e_l: v })}
            />
            <FieldInput
              label="Harga Air (Rp / Liter)"
              value={factorsForm.water_price_idr_l}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, water_price_idr_l: v })}
            />
            <FieldInput
              label="Faktor Emisi Air (kg CO2e / m³)"
              value={factorsForm.water_ef_kg_co2e_m3}
              step="0.01"
              onChange={(v) => setFactorsForm({ ...factorsForm, water_ef_kg_co2e_m3: v })}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600">
              Catatan Sumber Referensi Faktor Emisi
            </label>
            <input
              type="text"
              value={factorsForm.reference_note}
              onChange={(e) => setFactorsForm({ ...factorsForm, reference_note: e.target.value })}
              className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowFactors(false)}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
            >
              Tutup
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Save className="h-3.5 w-3.5" /> Simpan Parameter LCA
            </button>
          </div>
        </form>
      )}

      {/* DSS Recommendations Panel (Pemetaan Indikator–Operasi) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
            <Lightbulb className="h-4 w-4 text-amber-500" /> Rekomendasi Decision Support System (DSS) Berbasis LCA
          </h3>
          <span className="text-xs text-slate-500">
            Pemetaan indikator kualitas air, energi & emisi → tindakan operasional
          </span>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {data.recommendations.map((rec) => (
            <div
              key={rec.id}
              className={`rounded-xl border p-4 ${
                rec.priority === "high"
                  ? "border-red-200 bg-red-50/70"
                  : rec.priority === "medium"
                  ? "border-amber-200 bg-amber-50/70"
                  : "border-emerald-200 bg-emerald-50/70"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
                  {rec.category}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                    rec.priority === "high"
                      ? "bg-red-600 text-white"
                      : rec.priority === "medium"
                      ? "bg-amber-500 text-slate-950"
                      : "bg-emerald-600 text-white"
                  }`}
                >
                  Prioritas {rec.priority === "high" ? "Tinggi" : rec.priority === "medium" ? "Sedang" : "Rendah"}
                </span>
              </div>
              <div className="mt-1.5 text-sm font-bold text-slate-900">{rec.title}</div>
              <p className="mt-1 text-xs text-slate-700">{rec.action}</p>
              <div className="mt-2 text-[11px] font-semibold text-teal-800">
                Dampak: {rec.impact}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Charts: Before–After Comparison & LCA Hotspot Breakdown */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-1 text-sm font-bold text-slate-800">
            Uji Lapangan Before vs After (Tahap 6 Penelitian)
          </h3>
          <p className="mb-3 text-xs text-slate-500">
            Perbandingan Baseline Konvensional (Before) vs Smart Greenhouse + DSS (After)
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={beforeAfterChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Before" fill="#94a3b8" radius={[6, 6, 0, 0]} />
                <Bar dataKey="After" fill="#0f766e" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {data.before_after && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-1.5">Indikator</th>
                    <th className="py-1.5 text-right">Before</th>
                    <th className="py-1.5 text-right">After</th>
                    <th className="py-1.5 text-right">Perubahan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.before_after.metrics.map((m) => {
                    const delta = m.delta_pct;
                    const isGood =
                      delta != null &&
                      ((m.better_when === "higher" && delta > 0) ||
                        (m.better_when === "lower" && delta < 0));
                    return (
                      <tr key={m.key}>
                        <td className="py-1.5 font-medium text-slate-800">{m.label}</td>
                        <td className="py-1.5 text-right text-slate-600">
                          {m.key === "total_cost_idr" ? formatIdr(m.before) : m.before}
                        </td>
                        <td className="py-1.5 text-right font-semibold text-slate-900">
                          {m.key === "total_cost_idr" ? formatIdr(m.after) : m.after}
                        </td>
                        <td className="py-1.5 text-right">
                          {delta == null ? (
                            "—"
                          ) : (
                            <span
                              className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                                isGood
                                  ? "bg-emerald-100 text-emerald-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {delta > 0 ? (
                                <ArrowUpRight className="h-3 w-3" />
                              ) : (
                                <ArrowDownRight className="h-3 w-3" />
                              )}
                              {delta > 0 ? `+${delta}%` : `${delta}%`}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-1 text-sm font-bold text-slate-800">
            Hotspot Emisi LCA (kg CO₂e) & Biaya (Ribu Rp)
          </h3>
          <p className="mb-3 text-xs text-slate-500">
            Rincian kontribusi listrik, nutrisi, air, dan media pada siklus aktif
          </p>
          <div className="h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={breakdownChart}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="emisi" name="Emisi (kg CO2e)" fill="#0d9488" radius={[6, 6, 0, 0]} />
                <Bar dataKey="biaya_rb" name="Biaya (rb Rp)" fill="#f59e0b" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
            <strong>Catatan Metodologi:</strong> {data.factors.reference_note}
          </div>
        </div>
      </div>

      {/* Cycle Data Editor (Input Hasil Panen & LCI Before/After) */}
      {cycleForm && (
        <form
          onSubmit={handleSaveCycle}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Input Data Hasil Panen & Inventori LCI per Siklus (Before / After)
              </h3>
              <p className="text-xs text-slate-500">
                Pilih siklus yang ingin diperbarui. Siklus aktif otomatis menjumlahkan data sensor IoT + nilai manual di bawah.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {data.raw_cycles.map((c) => (
                <button
                  type="button"
                  key={c.cycle_id}
                  onClick={() => handleSelectCycle(c.cycle_id)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    selectedCycleId === c.cycle_id
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {c.phase_type.toUpperCase()}: {c.name.split("—")[0].trim()}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <FieldInput
              label="Hasil Panen (kg)"
              value={cycleForm.harvest_yield_kg}
              step="0.05"
              onChange={(v) => setCycleForm({ ...cycleForm, harvest_yield_kg: v })}
            />
            <FieldInput
              label="Harga Jual Panen (Rp / kg)"
              value={cycleForm.harvest_price_per_kg}
              step="500"
              onChange={(v) => setCycleForm({ ...cycleForm, harvest_price_per_kg: v })}
            />
            <FieldInput
              label="Listrik Manual / Baseline (kWh)"
              value={cycleForm.manual_energy_kwh}
              step="0.1"
              onChange={(v) => setCycleForm({ ...cycleForm, manual_energy_kwh: v })}
            />
            <FieldInput
              label="Air Manual / Baseline (Liter)"
              value={cycleForm.manual_water_l}
              step="1"
              onChange={(v) => setCycleForm({ ...cycleForm, manual_water_l: v })}
            />
            <FieldInput
              label="Nutrisi A Manual (mL)"
              value={cycleForm.manual_nutrient_a_ml}
              step="5"
              onChange={(v) => setCycleForm({ ...cycleForm, manual_nutrient_a_ml: v })}
            />
            <FieldInput
              label="Nutrisi B Manual (mL)"
              value={cycleForm.manual_nutrient_b_ml}
              step="5"
              onChange={(v) => setCycleForm({ ...cycleForm, manual_nutrient_b_ml: v })}
            />
            <FieldInput
              label="pH Down Manual (mL)"
              value={cycleForm.manual_ph_down_ml}
              step="1"
              onChange={(v) => setCycleForm({ ...cycleForm, manual_ph_down_ml: v })}
            />
            <FieldInput
              label="Biaya Tetap/Benih/Media (Rp)"
              value={cycleForm.fixed_cost_idr}
              step="1000"
              onChange={(v) => setCycleForm({ ...cycleForm, fixed_cost_idr: v })}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              placeholder="Catatan siklus..."
              value={cycleForm.notes}
              onChange={(e) => setCycleForm({ ...cycleForm, notes: e.target.value })}
              className="flex-1 min-w-[240px] rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Save className="h-4 w-4" /> Simpan Data Siklus & Hitung Ulang EEI
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function FieldInput({
  label,
  value,
  step,
  onChange,
}: {
  label: string;
  value: number;
  step: string;
  onChange: (val: number) => void;
}) {
  return (
    <div>
      <label className="block font-semibold text-slate-600">{label}</label>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-900"
      />
    </div>
  );
}
