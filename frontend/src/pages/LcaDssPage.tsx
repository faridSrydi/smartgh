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
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  Download,
  Droplets,
  FlaskConical,
  Leaf,
  Lightbulb,
  Plus,
  RotateCcw,
  Save,
  Scale,
  ShieldCheck,
  Sliders,
  Sprout,
  TrendingUp,
  Zap,
} from "lucide-react";
import { api } from "../api";
import type {
  LcaDssSummary,
  LcaFactors,
  LcaWhatIfResponse,
  RawCultivationCycle,
  SystemSnapshot,
} from "../types";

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
    unit_name: "Greenhouse Unit 1",
    phase_type: "after" as "before" | "after",
    greenhouse_area_m2: 12,
    cycle_duration_days: 30,
    elapsed_days: 0,
    harvest_yield_kg: 0,
    harvest_price_per_kg: 25000,
    fixed_cost_idr: 15000,
    fixed_emission_kg_co2e: 0.45,
    notes: "",
  });
  const [msg, setMsg] = useState<string | null>(null);

  // What-If interactive scenario state (Proposal Bab E.2 & E.3)
  const [whatIfInput, setWhatIfInput] = useState({
    energy_change_pct: -20,
    nutrient_change_pct: -10,
    water_change_pct: 0,
    yield_change_pct: 10,
  });
  const [whatIfResult, setWhatIfResult] = useState<LcaWhatIfResponse | null>(null);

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

  // Run What-If backend simulation with light debounce whenever active cycle or sliders change
  useEffect(() => {
    if (!data?.active_cycle) {
      setWhatIfResult(null);
      return;
    }
    const timer = window.setTimeout(() => {
      api
        .runLcaWhatIf({
          cycle_id: data.active_cycle?.cycle_id,
          ...whatIfInput,
        })
        .then(setWhatIfResult)
        .catch(() => {});
    }, 120);
    return () => window.clearTimeout(timer);
  }, [
    data?.active_cycle?.cycle_id,
    data?.active_cycle?.gwp_fu,
    data?.active_cycle?.harvest_yield_kg,
    whatIfInput,
  ]);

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
        unit_name: newCycle.unit_name.trim() || "Greenhouse Unit 1",
        phase_type: newCycle.phase_type,
        profile_id: snapshot.active_profile?.profile_id || "",
        greenhouse_area_m2: Number(newCycle.greenhouse_area_m2) || 12,
        cycle_duration_days: Number(newCycle.cycle_duration_days) || 30,
        elapsed_days: Number(newCycle.elapsed_days) || 0,
        harvest_yield_kg: Number(newCycle.harvest_yield_kg),
        harvest_price_per_kg: Number(newCycle.harvest_price_per_kg),
        fixed_cost_idr: Number(newCycle.fixed_cost_idr),
        fixed_emission_kg_co2e: Number(newCycle.fixed_emission_kg_co2e),
        notes: newCycle.notes,
      });
      setShowNewCycle(false);
      setNewCycle({
        name: "",
        unit_name: "Greenhouse Unit 1",
        phase_type: "after",
        greenhouse_area_m2: 12,
        cycle_duration_days: 30,
        elapsed_days: 0,
        harvest_yield_kg: 0,
        harvest_price_per_kg: 25000,
        fixed_cost_idr: 15000,
        fixed_emission_kg_co2e: 0.45,
        notes: "",
      });
      setMsg(`Siklus "${newCycle.name.trim()}" berhasil dibuat.`);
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

  const handleActivateCycle = async (id: string) => {
    setMsg(null);
    try {
      await api.activateCycle(id);
      setMsg("Siklus aktif berhasil diganti.");
      await load();
    } catch (err) {
      setMsg(`Gagal mengaktifkan siklus: ${(err as Error).message}`);
    }
  };

  const handleSaveCycle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cycleForm) return;
    setMsg(null);
    try {
      await api.updateCycle(cycleForm.cycle_id, {
        name: cycleForm.name,
        unit_name: cycleForm.unit_name,
        phase_type: cycleForm.phase_type,
        greenhouse_area_m2: Number(cycleForm.greenhouse_area_m2),
        cycle_duration_days: Number(cycleForm.cycle_duration_days),
        elapsed_days: Number(cycleForm.elapsed_days),
        harvest_yield_kg: Number(cycleForm.harvest_yield_kg),
        harvest_price_per_kg: Number(cycleForm.harvest_price_per_kg),
        manual_energy_kwh: Number(cycleForm.manual_energy_kwh),
        manual_water_l: Number(cycleForm.manual_water_l),
        manual_nutrient_a_ml: Number(cycleForm.manual_nutrient_a_ml),
        manual_nutrient_b_ml: Number(cycleForm.manual_nutrient_b_ml),
        manual_ph_down_ml: Number(cycleForm.manual_ph_down_ml),
        fixed_cost_idr: Number(cycleForm.fixed_cost_idr),
        fixed_emission_kg_co2e: Number(cycleForm.fixed_emission_kg_co2e),
        manual_gwp_check:
          cycleForm.manual_gwp_check !== null && cycleForm.manual_gwp_check > 0
            ? Number(cycleForm.manual_gwp_check)
            : null,
        notes: cycleForm.notes,
      });
      setMsg(`Data siklus "${cycleForm.name}" diperbarui & indikator LCA dihitung ulang.`);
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
        gwp_target_kg_co2e_per_kg: Number(factorsForm.gwp_target_kg_co2e_per_kg),
        energy_target_kwh_per_kg: Number(factorsForm.energy_target_kwh_per_kg),
        water_target_m3_per_kg: Number(factorsForm.water_target_m3_per_kg),
        reference_note: factorsForm.reference_note,
      });
      setMsg("Faktor emisi LCA, tarif, dan ambang target berhasil disimpan.");
      setShowFactors(false);
      await load();
    } catch (err) {
      setMsg(`Gagal menyimpan faktor LCA: ${(err as Error).message}`);
    }
  };

  if (!data) {
    return <div className="py-12 text-center text-sm text-slate-500">Memuat analisis LCA & DSS...</div>;
  }

  if (!data.active_cycle) {
    return (
      <div className="space-y-6 min-w-0 max-w-full">
        <div className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-800 via-teal-800 to-teal-900 p-5 text-white shadow-sm">
          <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
            <Leaf className="h-3.5 w-3.5" /> Analisis LCA &amp; DSS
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
            Buat siklus untuk menghitung GWP, intensitas energi, air, biaya energi, dan EEI.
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
          <NewCycleForm
            newCycle={newCycle}
            setNewCycle={setNewCycle}
            onSubmit={handleCreateCycle}
            onCancel={() => setShowNewCycle(false)}
          />
        )}
      </div>
    );
  }

  const active = data.active_cycle;
  const em = active.emission_breakdown_kg_co2e;
  const cost = active.cost_breakdown_idr;
  const selectedEval =
    data.cycles.find((c) => c.cycle_id === selectedCycleId) || active;

  const breakdownChart = [
    { name: "Listrik", biaya_rb: Math.round(cost.electricity / 1000), emisi: em.electricity },
    { name: "Nutrisi & pH", biaya_rb: Math.round(cost.nutrients / 1000), emisi: em.nutrients },
    { name: "Air", biaya_rb: Math.round(cost.water / 1000), emisi: em.water },
    { name: "Tetap/Media", biaya_rb: Math.round(cost.fixed / 1000), emisi: em.fixed },
  ];

  const baByKey = Object.fromEntries(
    (data.before_after?.metrics || []).map((m) => [m.key, m])
  );
  const beforeAfterChart = data.before_after
    ? [
        {
          name: "GWP/kg",
          Before: baByKey.gwp_fu?.before ?? 0,
          After: baByKey.gwp_fu?.after ?? 0,
        },
        {
          name: "kWh/kg",
          Before: baByKey.energy_intensity_kwh_per_kg?.before ?? 0,
          After: baByKey.energy_intensity_kwh_per_kg?.after ?? 0,
        },
        {
          name: "Panen (kg)",
          Before: baByKey.harvest_yield_kg?.before ?? 0,
          After: baByKey.harvest_yield_kg?.after ?? 0,
        },
        {
          name: "EEI",
          Before: baByKey.eei_score?.before ?? 0,
          After: baByKey.eei_score?.after ?? 0,
        },
      ]
    : [];

  return (
    <div className="space-y-5 min-w-0 max-w-full">
      {/* Header Banner */}
      <div className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-800 via-teal-800 to-teal-900 p-5 text-white shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold">
              <Leaf className="h-3.5 w-3.5" /> LCA Cradle-to-Gate &amp; DSS Keberlanjutan
            </div>
            <h2 className="mt-2 text-lg font-bold leading-snug sm:text-xl">
              {active.name}
            </h2>
            <p className="mt-1 text-xs text-teal-100">
              {active.unit_name} ({active.greenhouse_area_m2} m²) • Listrik{" "}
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
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Plus className="h-4 w-4" /> Siklus Baru
            </button>
            <button
              onClick={() => setShowFactors(!showFactors)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-2 text-xs font-semibold text-white hover:bg-white/25"
            >
              <Sliders className="h-4 w-4" /> Faktor &amp; Target
            </button>
            <a
              href="/api/export/lca_summary.csv"
              className="inline-flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-bold text-teal-900 hover:bg-teal-50"
            >
              <Download className="h-4 w-4" /> Ekspor CSV
            </a>
          </div>
        </div>
      </div>

      {showNewCycle && (
        <NewCycleForm
          newCycle={newCycle}
          setNewCycle={setNewCycle}
          onSubmit={handleCreateCycle}
          onCancel={() => setShowNewCycle(false)}
        />
      )}

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> {msg}
        </div>
      )}

      {/* Collapsible LCI Factors & Target Thresholds Editor */}
      {showFactors && factorsForm && (
        <form
          onSubmit={handleSaveFactors}
          className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Faktor Emisi LCI, Tarif &amp; Ambang Target LCA
            </h3>
            <p className="text-xs text-slate-500">
              Sesuaikan tarif listrik, faktor emisi karbon, serta batas target per kg panen.
            </p>
          </div>
          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <FieldInput
              label="Tarif Listrik (Rp/kWh)"
              value={factorsForm.electricity_tariff_idr_kwh}
              step="0.1"
              onChange={(v) => setFactorsForm({ ...factorsForm, electricity_tariff_idr_kwh: v })}
            />
            <FieldInput
              label="Emisi Listrik (kg CO₂e/kWh)"
              value={factorsForm.electricity_ef_kg_co2e_kwh}
              step="0.01"
              onChange={(v) => setFactorsForm({ ...factorsForm, electricity_ef_kg_co2e_kwh: v })}
            />
            <FieldInput
              label="Harga Nutrisi A (Rp/mL)"
              value={factorsForm.nutrient_a_price_idr_ml}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, nutrient_a_price_idr_ml: v })}
            />
            <FieldInput
              label="Harga Nutrisi B (Rp/mL)"
              value={factorsForm.nutrient_b_price_idr_ml}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, nutrient_b_price_idr_ml: v })}
            />
            <FieldInput
              label="Harga pH Down (Rp/mL)"
              value={factorsForm.ph_down_price_idr_ml}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, ph_down_price_idr_ml: v })}
            />
            <FieldInput
              label="Emisi AB Mix (kg CO₂e/L)"
              value={factorsForm.nutrient_ef_kg_co2e_l}
              step="0.05"
              onChange={(v) => setFactorsForm({ ...factorsForm, nutrient_ef_kg_co2e_l: v })}
            />
            <FieldInput
              label="Emisi pH Down (kg CO₂e/L)"
              value={factorsForm.ph_down_ef_kg_co2e_l}
              step="0.05"
              onChange={(v) => setFactorsForm({ ...factorsForm, ph_down_ef_kg_co2e_l: v })}
            />
            <FieldInput
              label="Harga Air (Rp/L)"
              value={factorsForm.water_price_idr_l}
              step="1"
              onChange={(v) => setFactorsForm({ ...factorsForm, water_price_idr_l: v })}
            />
            <FieldInput
              label="Emisi Air (kg CO₂e/m³)"
              value={factorsForm.water_ef_kg_co2e_m3}
              step="0.01"
              onChange={(v) => setFactorsForm({ ...factorsForm, water_ef_kg_co2e_m3: v })}
            />
            <FieldInput
              label="Target GWP (kg CO₂e/kg)"
              value={factorsForm.gwp_target_kg_co2e_per_kg}
              step="0.1"
              onChange={(v) => setFactorsForm({ ...factorsForm, gwp_target_kg_co2e_per_kg: v })}
            />
            <FieldInput
              label="Target Energi (kWh/kg)"
              value={factorsForm.energy_target_kwh_per_kg}
              step="0.1"
              onChange={(v) => setFactorsForm({ ...factorsForm, energy_target_kwh_per_kg: v })}
            />
            <FieldInput
              label="Target Air (m³/kg)"
              value={factorsForm.water_target_m3_per_kg}
              step="0.001"
              onChange={(v) => setFactorsForm({ ...factorsForm, water_target_m3_per_kg: v })}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600">Catatan Referensi</label>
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
              <Save className="h-3.5 w-3.5" /> Simpan Parameter
            </button>
          </div>
        </form>
      )}

      {/* 4 Main Capaian KPI Cards */}
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-emerald-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">
              Hasil Panen
            </span>
            <div className="rounded-xl bg-emerald-50 p-2 text-emerald-700">
              <Sprout className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
              {active.harvest_yield_kg.toFixed(2)}
            </span>
            <span className="text-xs font-semibold text-slate-500">kg</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-600">
            Nilai: <strong>{formatIdr(active.economic_value_idr)}</strong> • B/C {active.bc_ratio}×
          </div>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-amber-700">
              Biaya Total
            </span>
            <div className="rounded-xl bg-amber-50 p-2 text-amber-700">
              <Banknote className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 text-2xl font-extrabold text-slate-900 sm:text-3xl">
            {formatIdr(active.total_cost_idr)}
          </div>
          <div className="mt-1.5 text-xs text-slate-600">
            Listrik {formatIdr(cost.electricity)} • Nutrisi {formatIdr(cost.nutrients)}
          </div>
        </div>

        <div className="rounded-2xl border border-sky-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-sky-700">
              Nutrisi Total
            </span>
            <div className="rounded-xl bg-sky-50 p-2 text-sky-700">
              <Droplets className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-extrabold text-slate-900 sm:text-3xl">
              {active.total_nutrient_ml.toFixed(0)}
            </span>
            <span className="text-xs font-semibold text-slate-500">mL</span>
          </div>
          <div className="mt-1.5 text-xs text-slate-600">
            A {active.lci.nutrient_a_ml} • B {active.lci.nutrient_b_ml} • pH {active.lci.ph_down_ml} mL
          </div>
        </div>

        <div className="rounded-2xl border-2 border-teal-500 bg-teal-50/60 p-4 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase tracking-wider text-teal-800">
              Eco-Efficiency (EEI)
            </span>
            <div className="rounded-xl bg-teal-700 p-2 text-white">
              <Scale className="h-4 w-4" />
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-baseline gap-2">
            <span className="text-2xl font-extrabold text-teal-900 sm:text-3xl">
              {active.eei_score.toFixed(2)}
            </span>
            <span className="rounded-full bg-teal-700 px-2 py-0.5 text-[10px] font-bold text-white">
              {active.eei_category}
            </span>
          </div>
          <div className="mt-1.5 text-xs text-teal-900">
            Emisi Total: <strong>{em.total.toFixed(2)} kg CO₂e</strong>
          </div>
        </div>
      </div>

      {/* 4 Indikator LCA Proposal (FU1: per kg produk & FU2: per m2/tahun) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Indikator Operasional LCA (Per 1 kg Produk &amp; Per m²/Tahun)
            </h3>
            <p className="text-xs text-slate-500">
              Evaluasi intensitas emisi, energi, air, dan biaya listrik terhadap ambang target.
            </p>
          </div>
          <TargetBadge status={active.targets.overall_status} />
        </div>

        <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 xl:grid-cols-4">
          <IndicatorBox
            label="GWP per kg (GWP_FU)"
            value={`${active.gwp_fu.toFixed(2)}`}
            unit="kg CO₂e/kg"
            target={`Target ≤ ${active.targets.gwp_target}`}
            ok={active.targets.gwp_ok}
            icon={<Leaf className="h-4 w-4 text-emerald-600" />}
          />
          <IndicatorBox
            label="Intensitas Energi (E_int)"
            value={`${active.energy_intensity_kwh_per_kg.toFixed(2)}`}
            unit="kWh/kg"
            target={`Target ≤ ${active.targets.energy_target}`}
            ok={active.targets.energy_ok}
            icon={<Zap className="h-4 w-4 text-amber-600" />}
          />
          <IndicatorBox
            label="Penggunaan Air (W_int)"
            value={`${active.water_intensity_m3_per_kg.toFixed(4)}`}
            unit="m³/kg"
            target={`Target ≤ ${active.targets.water_target}`}
            ok={active.targets.water_ok}
            icon={<Droplets className="h-4 w-4 text-sky-600" />}
          />
          <IndicatorBox
            label="Biaya Energi (C_energi)"
            value={formatIdr(active.energy_cost_idr_per_kg)}
            unit="/ kg panen"
            target={`${active.lci.energy_kwh} kWh total`}
            ok={null}
            icon={<Banknote className="h-4 w-4 text-teal-700" />}
          />
        </div>

        {/* Satuan Fungsi 2 (FU2 = per m2 greenhouse per tahun) */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-bold text-slate-800">
              Satuan Fungsi 2 (FU2): Per 1 m² Greenhouse / Tahun
            </span>
            <span className="text-[11px] text-slate-500">
              Luas {active.fu2.area_m2} m² • Durasi {active.fu2.cycle_duration_days} hari (
              {active.fu2.cycles_per_year} siklus/thn)
            </span>
          </div>
          <div className="mt-2.5 grid gap-2 grid-cols-2 sm:grid-cols-4 text-xs">
            <div className="rounded-lg bg-white px-3 py-2 border border-slate-100">
              <div className="text-[11px] text-slate-500">Emisi / m²·thn</div>
              <div className="font-bold text-slate-900">
                {active.fu2.gwp_kg_co2e_m2_year} kg CO₂e
              </div>
            </div>
            <div className="rounded-lg bg-white px-3 py-2 border border-slate-100">
              <div className="text-[11px] text-slate-500">Energi / m²·thn</div>
              <div className="font-bold text-slate-900">{active.fu2.energy_kwh_m2_year} kWh</div>
            </div>
            <div className="rounded-lg bg-white px-3 py-2 border border-slate-100">
              <div className="text-[11px] text-slate-500">Air / m²·thn</div>
              <div className="font-bold text-slate-900">{active.fu2.water_m3_m2_year} m³</div>
            </div>
            <div className="rounded-lg bg-white px-3 py-2 border border-slate-100">
              <div className="text-[11px] text-slate-500">Panen / m²·thn</div>
              <div className="font-bold text-emerald-700">{active.fu2.yield_kg_m2_year} kg</div>
            </div>
          </div>
        </div>
      </div>

      {/* Prediksi Akhir Siklus + Simulasi Skenario What-If */}
      <div className="grid gap-4 lg:grid-cols-2">
        {/* Kiri: Model Prediktif Ringan & Analisis Sensitivitas */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <TrendingUp className="h-4 w-4 text-teal-700" /> Proyeksi Akhir Siklus (Prediktif)
              </h3>
              <p className="text-xs text-slate-500">{active.projection.method_label}</p>
            </div>
            <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700">
              Hari {active.projection.elapsed_days} / {active.projection.cycle_duration_days}
            </span>
          </div>

          {/* Progress Bar */}
          <div>
            <div className="flex justify-between text-[11px] font-semibold text-slate-600 mb-1">
              <span>Progres Siklus</span>
              <span>
                {active.projection.progress_pct}% (sisa {active.projection.remaining_days} hari)
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full rounded-full bg-teal-600 transition-all"
                style={{ width: `${active.projection.progress_pct}%` }}
              />
            </div>
          </div>

          {/* Projected Metrics */}
          <div className="grid gap-2.5 grid-cols-2 text-xs">
            <div
              className={`rounded-xl border p-3 ${
                active.projection.will_exceed_gwp_target
                  ? "border-red-200 bg-red-50/70"
                  : "border-emerald-200 bg-emerald-50/60"
              }`}
            >
              <div className="text-[11px] text-slate-600">Proyeksi GWP Akhir</div>
              <div className="mt-0.5 text-lg font-extrabold text-slate-900">
                {active.projection.projected_gwp_fu.toFixed(2)}{" "}
                <span className="text-[11px] font-semibold text-slate-500">kg CO₂e/kg</span>
              </div>
              <div
                className={`mt-0.5 text-[11px] font-semibold ${
                  active.projection.will_exceed_gwp_target ? "text-red-700" : "text-emerald-700"
                }`}
              >
                {active.projection.will_exceed_gwp_target
                  ? `Berisiko > target (${active.targets.gwp_target})`
                  : `Aman ≤ target (${active.targets.gwp_target})`}
              </div>
            </div>

            <div
              className={`rounded-xl border p-3 ${
                active.projection.will_exceed_energy_target
                  ? "border-amber-200 bg-amber-50/70"
                  : "border-slate-200 bg-slate-50/70"
              }`}
            >
              <div className="text-[11px] text-slate-600">Proyeksi Energi Akhir</div>
              <div className="mt-0.5 text-lg font-extrabold text-slate-900">
                {active.projection.projected_energy_intensity_kwh_per_kg.toFixed(2)}{" "}
                <span className="text-[11px] font-semibold text-slate-500">kWh/kg</span>
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                Total {active.projection.projected_energy_kwh.toFixed(1)} kWh •{" "}
                {formatIdr(active.projection.projected_energy_cost_idr_per_kg)}/kg
              </div>
            </div>
          </div>

          {/* Sensitivitas Operasional */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3.5 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-bold text-slate-800">Analisis Sensitivitas GWP</span>
              <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                Tuas Utama: {active.sensitivity.top_lever}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center">
              <div className="rounded-lg bg-white p-2 border border-slate-100">
                <div className="text-[10px] text-slate-500">Listrik −10%</div>
                <div className="font-bold text-emerald-700">
                  {active.sensitivity.gwp_change_if_elec_minus_10pct}%
                </div>
              </div>
              <div className="rounded-lg bg-white p-2 border border-slate-100">
                <div className="text-[10px] text-slate-500">Panen +10%</div>
                <div className="font-bold text-emerald-700">
                  {active.sensitivity.gwp_change_if_yield_plus_10pct}%
                </div>
              </div>
              <div className="rounded-lg bg-white p-2 border border-slate-100">
                <div className="text-[10px] text-slate-500">Nutrisi −10%</div>
                <div className="font-bold text-emerald-700">
                  {active.sensitivity.gwp_change_if_nut_minus_10pct}%
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Kanan: Simulasi Skenario What-If */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <FlaskConical className="h-4 w-4 text-teal-700" /> Simulasi Skenario What-If
              </h3>
              <p className="text-xs text-slate-500">
                Uji dampak perubahan listrik, nutrisi, air, atau hasil panen sebelum diterapkan.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                setWhatIfInput({
                  energy_change_pct: 0,
                  nutrient_change_pct: 0,
                  water_change_pct: 0,
                  yield_change_pct: 0,
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
            >
              <RotateCcw className="h-3 w-3" /> Reset
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() =>
                setWhatIfInput({
                  energy_change_pct: -20,
                  nutrient_change_pct: 0,
                  water_change_pct: 0,
                  yield_change_pct: 0,
                })
              }
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
            >
              Hemat Listrik −20%
            </button>
            <button
              type="button"
              onClick={() =>
                setWhatIfInput({
                  energy_change_pct: 0,
                  nutrient_change_pct: -15,
                  water_change_pct: 0,
                  yield_change_pct: 15,
                })
              }
              className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-200"
            >
              Panen +15% &amp; Nutrisi −15%
            </button>
            <button
              type="button"
              onClick={() =>
                setWhatIfInput({
                  energy_change_pct: -25,
                  nutrient_change_pct: -15,
                  water_change_pct: -10,
                  yield_change_pct: 15,
                })
              }
              className="rounded-lg bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100"
            >
              Optimasi Penuh
            </button>
          </div>

          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 text-xs">
            <SliderField
              label="Listrik"
              value={whatIfInput.energy_change_pct}
              min={-50}
              max={30}
              onChange={(v) => setWhatIfInput({ ...whatIfInput, energy_change_pct: v })}
            />
            <SliderField
              label="Nutrisi"
              value={whatIfInput.nutrient_change_pct}
              min={-50}
              max={30}
              onChange={(v) => setWhatIfInput({ ...whatIfInput, nutrient_change_pct: v })}
            />
            <SliderField
              label="Air"
              value={whatIfInput.water_change_pct}
              min={-50}
              max={30}
              onChange={(v) => setWhatIfInput({ ...whatIfInput, water_change_pct: v })}
            />
            <SliderField
              label="Hasil Panen"
              value={whatIfInput.yield_change_pct}
              min={-30}
              max={50}
              onChange={(v) => setWhatIfInput({ ...whatIfInput, yield_change_pct: v })}
            />
          </div>

          {whatIfResult && (
            <div className="grid gap-2 grid-cols-2 sm:grid-cols-4 text-xs">
              <WhatIfStat
                label="GWP / kg"
                value={`${whatIfResult.scenario.gwp_fu.toFixed(2)}`}
                delta={whatIfResult.deltas_pct.gwp_fu}
                betterWhen="lower"
              />
              <WhatIfStat
                label="Energi / kg"
                value={`${whatIfResult.scenario.energy_intensity_kwh_per_kg.toFixed(2)}`}
                delta={whatIfResult.deltas_pct.energy_intensity_kwh_per_kg}
                betterWhen="lower"
              />
              <WhatIfStat
                label="Biaya Total"
                value={formatIdr(whatIfResult.scenario.total_cost_idr)}
                delta={whatIfResult.deltas_pct.total_cost_idr}
                betterWhen="lower"
              />
              <WhatIfStat
                label="EEI Skor"
                value={`${whatIfResult.scenario.eei_score.toFixed(2)}`}
                delta={whatIfResult.deltas_pct.eei_score}
                betterWhen="higher"
              />
            </div>
          )}
        </div>
      </div>

      {/* DSS Recommendations */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
          <Lightbulb className="h-4 w-4 text-amber-500" /> Rekomendasi Tindakan DSS
        </h3>
        <div className="mt-3 grid gap-3 lg:grid-cols-2">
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
              <div className="flex flex-wrap items-center justify-between gap-2">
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
                  {rec.priority === "high"
                    ? "Prioritas Tinggi"
                    : rec.priority === "medium"
                    ? "Sedang"
                    : "Optimal"}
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
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm min-w-0">
          <h3 className="mb-1 text-sm font-bold text-slate-800">Perbandingan Before vs After</h3>
          <p className="mb-3 text-xs text-slate-500">
            Selisih performa baseline konvensional vs Smart Greenhouse + DSS
          </p>
          {data.before_after ? (
            <>
              <div className="h-56">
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
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-1.5 pr-2">Indikator</th>
                      <th className="py-1.5 px-2 text-right">Before</th>
                      <th className="py-1.5 px-2 text-right">After</th>
                      <th className="py-1.5 pl-2 text-right">Δ%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.before_after.metrics.map((m) => {
                      const delta = m.delta_pct;
                      const isGood =
                        delta != null &&
                        ((m.better_when === "higher" && delta > 0) ||
                          (m.better_when === "lower" && delta < 0));
                      const isIdr =
                        m.key === "total_cost_idr" || m.key === "energy_cost_idr_per_kg";
                      return (
                        <tr key={m.key}>
                          <td className="py-1.5 pr-2 font-medium text-slate-800">{m.label}</td>
                          <td className="py-1.5 px-2 text-right text-slate-600 whitespace-nowrap">
                            {isIdr ? formatIdr(m.before) : m.before}
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold text-slate-900 whitespace-nowrap">
                            {isIdr ? formatIdr(m.after) : m.after}
                          </td>
                          <td className="py-1.5 pl-2 text-right whitespace-nowrap">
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
            </>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-200 p-6 text-center text-xs text-slate-500">
              Tambahkan minimal 1 siklus <strong>Before</strong> dan 1 siklus <strong>After</strong>{" "}
              untuk melihat perbandingan Δ%.
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm min-w-0">
          <h3 className="mb-1 text-sm font-bold text-slate-800">
            Hotspot Emisi (kg CO₂e) &amp; Biaya (rb Rp)
          </h3>
          <p className="mb-3 text-xs text-slate-500">
            Kontribusi listrik, nutrisi, air, dan media pada siklus aktif
          </p>
          <div className="h-56">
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
            <strong>Referensi LCI:</strong> {data.factors.reference_note}
          </div>
        </div>
      </div>

      {/* Cycle Data Editor & Technical Deviation Validation (δ%) */}
      {cycleForm && (
        <form
          onSubmit={handleSaveCycle}
          className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Data Siklus, Multi-Unit &amp; Validasi Manual (δ%)
              </h3>
              <p className="text-xs text-slate-500">
                Siklus aktif otomatis menjumlahkan data sensor IoT + input manual di bawah.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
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
              {!cycleForm.is_active && (
                <button
                  type="button"
                  onClick={() => handleActivateCycle(cycleForm.cycle_id)}
                  className="rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                >
                  Aktifkan Siklus Ini
                </button>
              )}
            </div>
          </div>

          <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-600">Unit Greenhouse</label>
              <input
                type="text"
                value={cycleForm.unit_name || ""}
                onChange={(e) => setCycleForm({ ...cycleForm, unit_name: e.target.value })}
                className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-medium text-slate-900"
              />
            </div>
            <FieldInput
              label="Luas Greenhouse (m²)"
              value={cycleForm.greenhouse_area_m2}
              step="0.5"
              onChange={(v) => setCycleForm({ ...cycleForm, greenhouse_area_m2: v })}
            />
            <FieldInput
              label="Durasi Siklus (hari)"
              value={cycleForm.cycle_duration_days}
              step="1"
              onChange={(v) => setCycleForm({ ...cycleForm, cycle_duration_days: v })}
            />
            <FieldInput
              label="Hari Berjalan (0 = otomatis)"
              value={cycleForm.elapsed_days}
              step="0.5"
              onChange={(v) => setCycleForm({ ...cycleForm, elapsed_days: v })}
            />
            <FieldInput
              label="Hasil Panen (kg)"
              value={cycleForm.harvest_yield_kg}
              step="0.05"
              onChange={(v) => setCycleForm({ ...cycleForm, harvest_yield_kg: v })}
            />
            <FieldInput
              label="Harga Jual (Rp/kg)"
              value={cycleForm.harvest_price_per_kg}
              step="500"
              onChange={(v) => setCycleForm({ ...cycleForm, harvest_price_per_kg: v })}
            />
            <FieldInput
              label="Listrik Manual (kWh)"
              value={cycleForm.manual_energy_kwh}
              step="0.1"
              onChange={(v) => setCycleForm({ ...cycleForm, manual_energy_kwh: v })}
            />
            <FieldInput
              label="Air Manual (Liter)"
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
              label="Biaya Tetap/Media (Rp)"
              value={cycleForm.fixed_cost_idr}
              step="1000"
              onChange={(v) => setCycleForm({ ...cycleForm, fixed_cost_idr: v })}
            />
          </div>

          {/* Validasi Teknis Deviasi DSS vs Manual (Bab E.3) */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="w-48">
                <label className="block font-semibold text-slate-600">
                  Cek GWP Manual / Excel (kg CO₂e/kg)
                </label>
                <input
                  type="number"
                  step="0.01"
                  placeholder="Opsional (mis. 4.85)"
                  value={cycleForm.manual_gwp_check ?? ""}
                  onChange={(e) =>
                    setCycleForm({
                      ...cycleForm,
                      manual_gwp_check: e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-900"
                />
              </div>
              <div className="space-y-0.5">
                <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-teal-700" /> Validasi Deviasi (Target δ ≤ 5–10%)
                </div>
                {selectedEval.validation.deviation_pct != null ? (
                  <div className="text-slate-600">
                    DSS: <strong>{selectedEval.validation.dss_gwp_fu}</strong> vs Manual:{" "}
                    <strong>{selectedEval.validation.manual_gwp_check}</strong> →{" "}
                    <span
                      className={`font-bold ${
                        selectedEval.validation.within_tolerance
                          ? "text-emerald-700"
                          : "text-red-700"
                      }`}
                    >
                      δ = {selectedEval.validation.deviation_pct}% (
                      {selectedEval.validation.strict_pass
                        ? "Sangat Akurat ≤ 5%"
                        : selectedEval.validation.within_tolerance
                        ? "Memenuhi ≤ 10%"
                        : "Melebihi 10%"}
                      )
                    </span>
                  </div>
                ) : (
                  <div className="text-slate-500">
                    Isi hasil hitung manual (Excel) untuk mengecek akurasi DSS otomatis.
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <input
              type="text"
              placeholder="Catatan siklus..."
              value={cycleForm.notes}
              onChange={(e) => setCycleForm({ ...cycleForm, notes: e.target.value })}
              className="flex-1 min-w-[200px] rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <Save className="h-4 w-4" /> Simpan &amp; Hitung Ulang
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function TargetBadge({ status }: { status: "memenuhi" | "melebihi" | "belum_panen" }) {
  if (status === "memenuhi") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
        <CheckCircle2 className="h-3.5 w-3.5" /> Memenuhi Target LCA
      </span>
    );
  }
  if (status === "melebihi") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-1 text-[11px] font-bold text-amber-900">
        <AlertTriangle className="h-3.5 w-3.5" /> Perlu Optimasi
      </span>
    );
  }
  return (
    <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
      Menunggu Data Panen
    </span>
  );
}

function IndicatorBox({
  label,
  value,
  unit,
  target,
  ok,
  icon,
}: {
  label: string;
  value: string;
  unit: string;
  target: string;
  ok: boolean | null;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-slate-600">{label}</span>
        {icon}
      </div>
      <div className="mt-1.5 flex items-baseline gap-1">
        <span className="text-xl font-extrabold text-slate-900">{value}</span>
        <span className="text-[11px] text-slate-500">{unit}</span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-1 text-[11px]">
        <span className="text-slate-500">{target}</span>
        {ok !== null && (
          <span
            className={`font-bold ${ok ? "text-emerald-700" : "text-red-600"}`}
          >
            {ok ? "OK" : "Melebihi"}
          </span>
        )}
      </div>
    </div>
  );
}

function SliderField({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (val: number) => void;
}) {
  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/70 px-3 py-2">
      <div className="flex items-center justify-between mb-1">
        <span className="font-semibold text-slate-700">{label}</span>
        <span
          className={`font-bold ${
            value === 0 ? "text-slate-500" : value < 0 ? "text-teal-700" : "text-amber-700"
          }`}
        >
          {value > 0 ? `+${value}%` : `${value}%`}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={5}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-teal-700"
      />
    </div>
  );
}

function WhatIfStat({
  label,
  value,
  delta,
  betterWhen,
}: {
  label: string;
  value: string;
  delta: number | null;
  betterWhen: "higher" | "lower";
}) {
  const isGood =
    delta != null &&
    delta !== 0 &&
    ((betterWhen === "higher" && delta > 0) || (betterWhen === "lower" && delta < 0));
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5">
      <div className="text-[10px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-extrabold text-slate-900 truncate">{value}</div>
      <div
        className={`mt-0.5 text-[10px] font-bold ${
          delta == null || delta === 0
            ? "text-slate-400"
            : isGood
            ? "text-emerald-700"
            : "text-amber-700"
        }`}
      >
        {delta == null ? "—" : delta === 0 ? "Tetap" : delta > 0 ? `+${delta}%` : `${delta}%`}
      </div>
    </div>
  );
}

function NewCycleForm({
  newCycle,
  setNewCycle,
  onSubmit,
  onCancel,
}: {
  newCycle: {
    name: string;
    unit_name: string;
    phase_type: "before" | "after";
    greenhouse_area_m2: number;
    cycle_duration_days: number;
    elapsed_days: number;
    harvest_yield_kg: number;
    harvest_price_per_kg: number;
    fixed_cost_idr: number;
    fixed_emission_kg_co2e: number;
    notes: string;
  };
  setNewCycle: React.Dispatch<
    React.SetStateAction<{
      name: string;
      unit_name: string;
      phase_type: "before" | "after";
      greenhouse_area_m2: number;
      cycle_duration_days: number;
      elapsed_days: number;
      harvest_yield_kg: number;
      harvest_price_per_kg: number;
      fixed_cost_idr: number;
      fixed_emission_kg_co2e: number;
      notes: string;
    }>
  >;
  onSubmit: (e: React.FormEvent) => void;
  onCancel: () => void;
}) {
  return (
    <form
      onSubmit={onSubmit}
      className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4"
    >
      <h3 className="text-sm font-bold text-slate-800">Tambah Siklus Budidaya Baru</h3>
      <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 text-xs">
        <div>
          <label className="mb-1 block font-semibold text-slate-600">Nama Siklus *</label>
          <input
            required
            placeholder="mis. Siklus 01 — Pakcoy"
            value={newCycle.name}
            onChange={(e) => setNewCycle({ ...newCycle, name: e.target.value })}
            className="w-full rounded-xl border border-slate-200 px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block font-semibold text-slate-600">Unit Greenhouse</label>
          <input
            placeholder="mis. Greenhouse Unit 1"
            value={newCycle.unit_name}
            onChange={(e) => setNewCycle({ ...newCycle, unit_name: e.target.value })}
            className="w-full rounded-xl border border-slate-200 px-3 py-2"
          />
        </div>
        <div>
          <label className="mb-1 block font-semibold text-slate-600">Fase</label>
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
        <FieldInput
          label="Luas Greenhouse (m²)"
          value={newCycle.greenhouse_area_m2}
          step="0.5"
          onChange={(v) => setNewCycle({ ...newCycle, greenhouse_area_m2: v })}
        />
        <FieldInput
          label="Durasi Siklus (hari)"
          value={newCycle.cycle_duration_days}
          step="1"
          onChange={(v) => setNewCycle({ ...newCycle, cycle_duration_days: v })}
        />
        <FieldInput
          label="Harga Jual (Rp/kg)"
          value={newCycle.harvest_price_per_kg}
          step="500"
          onChange={(v) => setNewCycle({ ...newCycle, harvest_price_per_kg: v })}
        />
        <FieldInput
          label="Hasil Panen Awal (kg)"
          value={newCycle.harvest_yield_kg}
          step="0.05"
          onChange={(v) => setNewCycle({ ...newCycle, harvest_yield_kg: v })}
        />
        <FieldInput
          label="Biaya Tetap/Media (Rp)"
          value={newCycle.fixed_cost_idr}
          step="1000"
          onChange={(v) => setNewCycle({ ...newCycle, fixed_cost_idr: v })}
        />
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
          onClick={onCancel}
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
