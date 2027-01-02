import { useEffect, useState } from "react";
import {
  CalendarDays,
  Check,
  Download,
  History,
  NotebookPen,
  Pencil,
  Plus,
  ShieldCheck,
  Sparkles,
  Sprout,
  Trash2,
} from "lucide-react";
import { api, formatDateTime } from "../api";
import type {
  OperatorNoteRow,
  PlantProfile,
  ProfileHistoryRow,
  StageScheduleItem,
  SystemSnapshot,
} from "../types";

interface Props {
  snapshot: SystemSnapshot;
  onRefresh: () => void;
}

const STAGES: PlantProfile["stage"][] = ["semai", "adaptasi", "vegetatif", "pembesaran"];

const STAGE_LABELS: Record<PlantProfile["stage"], string> = {
  semai: "Semai",
  adaptasi: "Adaptasi",
  vegetatif: "Vegetatif",
  pembesaran: "Pembesaran",
};

interface CropTemplate {
  key: string;
  label: string;
  plant_name: string;
  variety: string;
  method: PlantProfile["method"];
  notes: string;
  schedule: StageScheduleItem[];
}

const CROP_TEMPLATES: CropTemplate[] = [
  {
    key: "pakcoy",
    label: "Pakcoy (30 hr)",
    plant_name: "Pakcoy",
    variety: "Pakcoy Hijau",
    method: "DFT",
    notes: "AB Mix daun, panen ±30 HST",
    schedule: [
      { stage: "semai", days: 7, ph_min: 5.5, ph_max: 6.5, tds_min: 300, tds_max: 450 },
      { stage: "adaptasi", days: 7, ph_min: 5.5, ph_max: 6.5, tds_min: 500, tds_max: 650 },
      { stage: "vegetatif", days: 10, ph_min: 5.5, ph_max: 6.5, tds_min: 700, tds_max: 900 },
      { stage: "pembesaran", days: 6, ph_min: 5.5, ph_max: 6.5, tds_min: 900, tds_max: 1100 },
    ],
  },
  {
    key: "selada",
    label: "Selada (35 hr)",
    plant_name: "Selada",
    variety: "Selada Hijau",
    method: "NFT",
    notes: "AB Mix daun, panen ±35 HST",
    schedule: [
      { stage: "semai", days: 7, ph_min: 5.8, ph_max: 6.6, tds_min: 280, tds_max: 420 },
      { stage: "adaptasi", days: 7, ph_min: 5.8, ph_max: 6.6, tds_min: 450, tds_max: 600 },
      { stage: "vegetatif", days: 12, ph_min: 5.8, ph_max: 6.6, tds_min: 600, tds_max: 800 },
      { stage: "pembesaran", days: 9, ph_min: 5.8, ph_max: 6.6, tds_min: 750, tds_max: 900 },
    ],
  },
  {
    key: "kangkung",
    label: "Kangkung (25 hr)",
    plant_name: "Kangkung",
    variety: "Kangkung Bangkok",
    method: "DFT",
    notes: "Cepat panen ±25 HST",
    schedule: [
      { stage: "semai", days: 5, ph_min: 5.5, ph_max: 6.5, tds_min: 350, tds_max: 500 },
      { stage: "adaptasi", days: 5, ph_min: 5.5, ph_max: 6.5, tds_min: 550, tds_max: 750 },
      { stage: "vegetatif", days: 9, ph_min: 5.5, ph_max: 6.5, tds_min: 800, tds_max: 1050 },
      { stage: "pembesaran", days: 6, ph_min: 5.5, ph_max: 6.5, tds_min: 1000, tds_max: 1250 },
    ],
  },
  {
    key: "bayam",
    label: "Bayam (28 hr)",
    plant_name: "Bayam",
    variety: "Bayam Hijau",
    method: "DFT",
    notes: "AB Mix daun, panen ±28 HST",
    schedule: [
      { stage: "semai", days: 6, ph_min: 6.0, ph_max: 7.0, tds_min: 350, tds_max: 500 },
      { stage: "adaptasi", days: 6, ph_min: 6.0, ph_max: 7.0, tds_min: 600, tds_max: 800 },
      { stage: "vegetatif", days: 10, ph_min: 6.0, ph_max: 7.0, tds_min: 900, tds_max: 1200 },
      { stage: "pembesaran", days: 6, ph_min: 6.0, ph_max: 7.0, tds_min: 1100, tds_max: 1400 },
    ],
  },
  {
    key: "sawi",
    label: "Sawi / Caisim (30 hr)",
    plant_name: "Sawi",
    variety: "Caisim",
    method: "DFT",
    notes: "AB Mix daun, panen ±30 HST",
    schedule: [
      { stage: "semai", days: 7, ph_min: 5.5, ph_max: 6.5, tds_min: 300, tds_max: 450 },
      { stage: "adaptasi", days: 7, ph_min: 5.5, ph_max: 6.5, tds_min: 550, tds_max: 750 },
      { stage: "vegetatif", days: 10, ph_min: 5.5, ph_max: 6.5, tds_min: 800, tds_max: 1050 },
      { stage: "pembesaran", days: 6, ph_min: 5.5, ph_max: 6.5, tds_min: 1000, tds_max: 1200 },
    ],
  },
];

const DEFAULT_SCHEDULE: StageScheduleItem[] = CROP_TEMPLATES[0].schedule.map((s) => ({ ...s }));

function todayLocalIso(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function formatDateId(isoDate?: string | null): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}

function addDaysIso(isoDate: string, days: number): string {
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
  d.setDate(d.getDate() + Math.max(0, days));
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function slugifyPlantId(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);
  if (base.length >= 3) return base;
  return base ? `${base}_01` : "";
}

function mergeWithAllStages(existing?: StageScheduleItem[]): StageScheduleItem[] {
  const map = new Map<PlantProfile["stage"], StageScheduleItem>();
  for (const item of existing || []) {
    map.set(item.stage, { ...item });
  }
  return STAGES.map((st) => {
    const found = map.get(st);
    if (found) return found;
    const def = DEFAULT_SCHEDULE.find((d) => d.stage === st)!;
    return { ...def, days: existing && existing.length > 0 ? 0 : def.days };
  });
}

function makeEmptyForm() {
  return {
    profile_id: "",
    plant_name: "",
    variety: "",
    method: "DFT" as PlantProfile["method"],
    stage: "vegetatif" as PlantProfile["stage"],
    ph_min: 5.5,
    ph_max: 6.5,
    tds_min: 600,
    tds_max: 850,
    tds_scale: 500 as 500 | 700,
    mixing_wait_s: 120,
    auto_cycle_enabled: false,
    planted_at: todayLocalIso(),
    stage_schedule: DEFAULT_SCHEDULE.map((s) => ({ ...s })),
    notes: "",
  };
}

export function PlantProfilePage({ snapshot, onRefresh }: Props) {
  const [profiles, setProfiles] = useState<PlantProfile[]>([]);
  const [history, setHistory] = useState<ProfileHistoryRow[]>([]);
  const [notes, setNotes] = useState<OperatorNoteRow[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [form, setForm] = useState(makeEmptyForm);

  const [obsForm, setObsForm] = useState({
    leaf_count: "",
    plant_height_cm: "",
    note: "",
  });

  const isSim = snapshot.simulation_enabled;

  const load = async () => {
    const [p, h, n] = await Promise.all([
      api.listProfiles(),
      api.getProfileHistory(),
      api.listNotes(),
    ]);
    setProfiles(p.items);
    setHistory(h.items);
    setNotes(n.items);
  };

  useEffect(() => {
    load().catch(console.error);
  }, [isSim]);

  const active = profiles.find((p) => p.is_active) || snapshot.active_profile;

  const openCreateForm = () => {
    setEditingId(null);
    setIdTouched(false);
    setForm(makeEmptyForm());
    setShowNew(true);
    setMsg(null);
  };

  const openEditForm = (p: PlantProfile) => {
    setEditingId(p.profile_id);
    setIdTouched(true);
    setForm({
      profile_id: p.profile_id,
      plant_name: p.plant_name,
      variety: p.variety || "",
      method: p.method,
      stage: p.stage,
      ph_min: p.ph_min,
      ph_max: p.ph_max,
      tds_min: p.tds_min,
      tds_max: p.tds_max,
      tds_scale: p.tds_scale,
      mixing_wait_s: p.mixing_wait_s,
      auto_cycle_enabled: Boolean(p.auto_cycle_enabled),
      planted_at: p.planted_at || todayLocalIso(),
      stage_schedule: mergeWithAllStages(p.stage_schedule),
      notes: p.notes || "",
    });
    setShowNew(true);
    setMsg(null);
  };

  const applyTemplate = (tpl: CropTemplate) => {
    const first = tpl.schedule[0];
    setForm((prev) => ({
      ...prev,
      plant_name: editingId ? prev.plant_name : tpl.plant_name,
      profile_id: !idTouched && !editingId ? slugifyPlantId(tpl.plant_name) : prev.profile_id,
      variety: editingId ? prev.variety : tpl.variety,
      method: tpl.method,
      stage: first.stage,
      ph_min: first.ph_min,
      ph_max: first.ph_max,
      tds_min: first.tds_min,
      tds_max: first.tds_max,
      auto_cycle_enabled: true,
      planted_at: prev.planted_at || todayLocalIso(),
      stage_schedule: tpl.schedule.map((s) => ({ ...s })),
      notes: prev.notes || tpl.notes,
    }));
  };

  const updateScheduleRow = (
    stage: PlantProfile["stage"],
    patch: Partial<StageScheduleItem>
  ) => {
    setForm((prev) => ({
      ...prev,
      stage_schedule: prev.stage_schedule.map((row) =>
        row.stage === stage ? { ...row, ...patch } : row
      ),
    }));
  };

  const totalScheduleDays = form.stage_schedule.reduce(
    (sum, s) => sum + Math.max(0, Number(s.days) || 0),
    0
  );

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);

    const cleanSchedule = form.stage_schedule.map((row) => ({
      stage: row.stage,
      days: Math.max(0, Math.round(Number(row.days) || 0)),
      ph_min: Number(row.ph_min),
      ph_max: Number(row.ph_max),
      tds_min: Number(row.tds_min),
      tds_max: Number(row.tds_max),
    }));

    if (form.auto_cycle_enabled) {
      const enabledRows = cleanSchedule.filter((r) => r.days > 0);
      if (enabledRows.length === 0) {
        setMsg({
          type: "err",
          text: "Aktifkan minimal 1 fase dengan durasi lebih dari 0 hari untuk Siklus Otomatis.",
        });
        return;
      }
      for (const r of enabledRows) {
        if (r.ph_min >= r.ph_max) {
          setMsg({ type: "err", text: `pH Min fase ${STAGE_LABELS[r.stage]} harus < pH Max.` });
          return;
        }
        if (r.tds_min >= r.tds_max) {
          setMsg({ type: "err", text: `TDS Min fase ${STAGE_LABELS[r.stage]} harus < TDS Max.` });
          return;
        }
      }
    }

    const firstEnabled = cleanSchedule.find((r) => r.days > 0);
    const payloadBase = {
      plant_name: form.plant_name,
      variety: form.variety,
      method: form.method,
      stage: form.auto_cycle_enabled && firstEnabled ? firstEnabled.stage : form.stage,
      ph_min: form.auto_cycle_enabled && firstEnabled ? firstEnabled.ph_min : Number(form.ph_min),
      ph_max: form.auto_cycle_enabled && firstEnabled ? firstEnabled.ph_max : Number(form.ph_max),
      tds_min: form.auto_cycle_enabled && firstEnabled ? firstEnabled.tds_min : Number(form.tds_min),
      tds_max: form.auto_cycle_enabled && firstEnabled ? firstEnabled.tds_max : Number(form.tds_max),
      tds_scale: form.tds_scale,
      mixing_wait_s: Number(form.mixing_wait_s),
      auto_cycle_enabled: form.auto_cycle_enabled,
      planted_at: form.auto_cycle_enabled ? form.planted_at || todayLocalIso() : null,
      stage_schedule: form.auto_cycle_enabled ? cleanSchedule : [],
      notes: form.notes,
    };

    try {
      if (editingId) {
        await api.updateProfile(editingId, payloadBase);
        setMsg({
          type: "ok",
          text: `Settingan tanaman "${form.plant_name}" berhasil diperbarui.`,
        });
      } else {
        const finalId = form.profile_id.trim() || slugifyPlantId(form.plant_name);
        await api.createProfile({
          ...payloadBase,
          profile_id: finalId,
        });
        setMsg({
          type: "ok",
          text: `Tanaman "${form.plant_name}" berhasil ditambahkan${
            profiles.length === 0 ? " dan otomatis dipilih sebagai tanaman aktif." : "."
          }`,
        });
      }
      setShowNew(false);
      setEditingId(null);
      setForm(makeEmptyForm());
      await load();
      onRefresh();
    } catch (err) {
      setMsg({ type: "err", text: `Gagal: ${(err as Error).message}` });
    }
  };

  const handleStageChange = async (stage: PlantProfile["stage"]) => {
    if (!active) return;
    setMsg(null);
    try {
      await api.updateProfile(active.profile_id, { stage });
      const hasSchedule = Boolean(active.stage_schedule?.some((s) => s.stage === stage));
      setMsg({
        type: "ok",
        text: hasSchedule
          ? `Fase diubah ke ${STAGE_LABELS[stage].toUpperCase()} dan target pH/TDS otomatis disesuaikan. Demi keselamatan, mode dosing kembali ke Monitoring Only.`
          : `Fase diubah ke ${STAGE_LABELS[stage].toUpperCase()}. Demi keselamatan, mode dosing kembali ke Monitoring Only.`,
      });
      await load();
      onRefresh();
    } catch (err) {
      setMsg({ type: "err", text: `Gagal: ${(err as Error).message}` });
    }
  };

  const handleActivate = async (profileId: string, name: string) => {
    setMsg(null);
    try {
      await api.activateProfile(profileId);
      setMsg({
        type: "ok",
        text: `Tanaman "${name}" sekarang aktif. Seluruh target pH, TDS, dan fase mengikuti settingan "${name}".`,
      });
      await load();
      onRefresh();
    } catch (err) {
      setMsg({ type: "err", text: `Gagal: ${(err as Error).message}` });
    }
  };

  const handleDelete = async (p: PlantProfile) => {
    setMsg(null);
    try {
      await api.deleteProfile(p.profile_id);
      setMsg({ type: "ok", text: `Tanaman "${p.plant_name}" dihapus.` });
      await load();
      onRefresh();
    } catch (err) {
      setMsg({ type: "err", text: `Gagal menghapus: ${(err as Error).message}` });
    }
  };

  const handleToggleAutoPerm = async () => {
    if (!active) return;
    setMsg(null);
    try {
      await api.setAutoPermission(!active.auto_dosing_permitted);
      setMsg({
        type: "ok",
        text: !active.auto_dosing_permitted
          ? "Dosing otomatis diizinkan pada tanaman aktif."
          : "Izin dosing otomatis dicabut.",
      });
      await load();
      onRefresh();
    } catch (err) {
      setMsg({ type: "err", text: `Gagal: ${(err as Error).message}` });
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obsForm.note.trim()) return;
    await api.createNote({
      leaf_count: obsForm.leaf_count ? Number(obsForm.leaf_count) : null,
      plant_height_cm: obsForm.plant_height_cm ? Number(obsForm.plant_height_cm) : null,
      note: obsForm.note.trim(),
    });
    setObsForm({ leaf_count: "", plant_height_cm: "", note: "" });
    await load();
  };

  const activeGc = active?.auto_cycle_enabled ? active.growth_cycle : null;
  const stageTimelineMap = new Map(
    (active?.growth_cycle?.stages || []).map((st) => [st.stage, st])
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {isSim && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-900">
              Simulasi
            </span>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href="/api/export/research.csv"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4 text-teal-700" /> Ekspor CSV Penelitian
          </a>
          <button
            onClick={openCreateForm}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" /> Tambah Tanaman
          </button>
        </div>
      </div>

      {msg && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            msg.type === "ok"
              ? "border-teal-200 bg-teal-50 text-teal-900"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {msg.text}
        </div>
      )}

      {/* Create / Edit Plant Profile Form */}
      {showNew && (
        <form
          onSubmit={handleSubmitForm}
          className="space-y-4 rounded-2xl border border-teal-200 bg-white p-5 shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-bold text-slate-800">
              {editingId ? `Edit Settingan Tanaman (${editingId})` : "Tambah Tanaman Baru"}
            </h3>

            {/* 2 Mode Selector: Per Fase Manual vs Siklus Otomatis (Bibit -> Panen) */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-100 p-0.5 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setForm((prev) => ({ ...prev, auto_cycle_enabled: false }))}
                className={`rounded-lg px-3 py-1.5 transition ${
                  !form.auto_cycle_enabled
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                Per Fase (Manual)
              </button>
              <button
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    auto_cycle_enabled: true,
                    planted_at: prev.planted_at || todayLocalIso(),
                    stage_schedule:
                      prev.stage_schedule.some((s) => s.days > 0)
                        ? prev.stage_schedule
                        : DEFAULT_SCHEDULE.map((s) => ({ ...s })),
                  }))
                }
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 transition ${
                  form.auto_cycle_enabled
                    ? "bg-teal-700 text-white shadow-sm"
                    : "text-slate-500 hover:text-slate-800"
                }`}
              >
                <Sparkles className="h-3.5 w-3.5" /> Siklus Otomatis (Bibit → Panen)
              </button>
            </div>
          </div>

          {/* 1-Click Hydroponic Templates when Automatic Growth Cycle is selected */}
          {form.auto_cycle_enabled && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-900">
                  Isi Cepat Template Tanaman (opsional, semua angka bebas diubah)
                </span>
                <span className="text-[11px] font-medium text-emerald-700">
                  Total siklus: <strong>{totalScheduleDays} hari</strong>
                  {totalScheduleDays > 0 && form.planted_at
                    ? ` • Panen: ${formatDateId(addDaysIso(form.planted_at, totalScheduleDays - 1))}`
                    : ""}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {CROP_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.key}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-600 hover:text-white"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Basic Plant Info */}
          <div className="grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Nama Tanaman *</label>
              <input
                required
                placeholder="mis. Pakcoy / Selada / Bayam"
                value={form.plant_name}
                onChange={(e) => {
                  const name = e.target.value;
                  setForm((prev) => ({
                    ...prev,
                    plant_name: name,
                    profile_id: !idTouched && !editingId ? slugifyPlantId(name) : prev.profile_id,
                  }));
                }}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            {isSim && (
              <div>
                <label className="mb-1 block font-semibold text-slate-600">ID Profil</label>
                <input
                  required
                  disabled={Boolean(editingId)}
                  placeholder="mis. pakcoy"
                  value={form.profile_id}
                  onChange={(e) => {
                    setIdTouched(true);
                    setForm({
                      ...form,
                      profile_id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, ""),
                    });
                  }}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 disabled:bg-slate-100"
                />
              </div>
            )}
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Varietas (opsional)</label>
              <input
                placeholder="mis. Pakcoy Hijau"
                value={form.variety}
                onChange={(e) => setForm({ ...form, variety: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Metode Tanam</label>
              <select
                value={form.method}
                onChange={(e) =>
                  setForm({ ...form, method: e.target.value as PlantProfile["method"] })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              >
                <option value="DFT">DFT</option>
                <option value="NFT">NFT</option>
                <option value="DWC">DWC</option>
                <option value="Drip">Drip</option>
                <option value="Lainnya">Lainnya</option>
              </select>
            </div>

            {form.auto_cycle_enabled ? (
              <div>
                <label className="mb-1 block font-semibold text-slate-600">
                  Tanggal Mulai Tanam *
                </label>
                <input
                  type="date"
                  required
                  value={form.planted_at}
                  onChange={(e) => setForm({ ...form, planted_at: e.target.value })}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2"
                />
              </div>
            ) : (
              <>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Fase Aktif</label>
                  <select
                    value={form.stage}
                    onChange={(e) =>
                      setForm({ ...form, stage: e.target.value as PlantProfile["stage"] })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  >
                    {STAGES.map((st) => (
                      <option key={st} value={st}>
                        {STAGE_LABELS[st].toUpperCase()}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Target pH Min *</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={form.ph_min}
                    onChange={(e) => setForm({ ...form, ph_min: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">Target pH Max *</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={form.ph_max}
                    onChange={(e) => setForm({ ...form, ph_max: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">
                    Target TDS Min (ppm) *
                  </label>
                  <input
                    type="number"
                    required
                    value={form.tds_min}
                    onChange={(e) => setForm({ ...form, tds_min: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-semibold text-slate-600">
                    Target TDS Max (ppm) *
                  </label>
                  <input
                    type="number"
                    required
                    value={form.tds_max}
                    onChange={(e) => setForm({ ...form, tds_max: Number(e.target.value) })}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2"
                  />
                </div>
              </>
            )}

            <div>
              <label className="mb-1 block font-semibold text-slate-600">Skala TDS</label>
              <select
                value={form.tds_scale}
                onChange={(e) =>
                  setForm({ ...form, tds_scale: Number(e.target.value) as 500 | 700 })
                }
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              >
                <option value={500}>Skala 500 (USA / standar)</option>
                <option value={700}>Skala 700 (Australia)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">
                Jeda Pencampuran (dtk)
              </label>
              <input
                type="number"
                min={15}
                max={1800}
                value={form.mixing_wait_s}
                onChange={(e) => setForm({ ...form, mixing_wait_s: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div className={form.auto_cycle_enabled ? "sm:col-span-2" : ""}>
              <label className="mb-1 block font-semibold text-slate-600">Catatan (opsional)</label>
              <input
                placeholder="mis. AB Mix daun, target panen 30 HST"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>

          {/* 4-Stage Automatic Growth Schedule Editor */}
          {form.auto_cycle_enabled && (
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-800">
                    Jadwal Pertumbuhan Otomatis (Bibit → Panen)
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Hilangkan centang pada fase yang ingin dilewati (misal jika mulai dari bibit siap
                    tanam tanpa Semai).
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                {form.stage_schedule.map((row) => {
                  const enabled = row.days > 0;
                  return (
                    <div
                      key={row.stage}
                      className={`grid items-center gap-2 rounded-xl border p-2.5 text-xs sm:grid-cols-12 ${
                        enabled
                          ? "border-slate-200 bg-white"
                          : "border-slate-200/70 bg-slate-100/70 opacity-65"
                      }`}
                    >
                      <label className="flex items-center gap-2 font-bold text-slate-800 sm:col-span-3">
                        <input
                          type="checkbox"
                          checked={enabled}
                          onChange={(e) => {
                            const defDays =
                              DEFAULT_SCHEDULE.find((d) => d.stage === row.stage)?.days || 7;
                            updateScheduleRow(row.stage, {
                              days: e.target.checked ? defDays : 0,
                            });
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-teal-700"
                        />
                        <span>{STAGE_LABELS[row.stage]}</span>
                      </label>

                      <div className="grid grid-cols-5 gap-1.5 sm:col-span-9">
                        <div>
                          <span className="block text-[10px] font-medium text-slate-500">Hari</span>
                          <input
                            type="number"
                            min={0}
                            max={180}
                            disabled={!enabled}
                            value={row.days}
                            onChange={(e) =>
                              updateScheduleRow(row.stage, { days: Number(e.target.value) })
                            }
                            className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-semibold disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-medium text-slate-500">
                            pH Min
                          </span>
                          <input
                            type="number"
                            step="0.1"
                            disabled={!enabled}
                            value={row.ph_min}
                            onChange={(e) =>
                              updateScheduleRow(row.stage, { ph_min: Number(e.target.value) })
                            }
                            className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-semibold disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-medium text-slate-500">
                            pH Max
                          </span>
                          <input
                            type="number"
                            step="0.1"
                            disabled={!enabled}
                            value={row.ph_max}
                            onChange={(e) =>
                              updateScheduleRow(row.stage, { ph_max: Number(e.target.value) })
                            }
                            className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-semibold disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-medium text-slate-500">
                            TDS Min
                          </span>
                          <input
                            type="number"
                            step="10"
                            disabled={!enabled}
                            value={row.tds_min}
                            onChange={(e) =>
                              updateScheduleRow(row.stage, { tds_min: Number(e.target.value) })
                            }
                            className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-semibold disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <span className="block text-[10px] font-medium text-slate-500">
                            TDS Max
                          </span>
                          <input
                            type="number"
                            step="10"
                            disabled={!enabled}
                            value={row.tds_max}
                            onChange={(e) =>
                              updateScheduleRow(row.stage, { tds_max: Number(e.target.value) })
                            }
                            className="mt-0.5 w-full rounded-lg border border-slate-200 px-2 py-1 font-semibold disabled:bg-slate-100"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowNew(false);
                setEditingId(null);
              }}
              className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-600"
            >
              Batal
            </button>
            <button
              type="submit"
              className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              {editingId ? "Simpan Perubahan" : "Simpan Tanaman"}
            </button>
          </div>
        </form>
      )}

      {/* Empty State for Clean Production Mode */}
      {profiles.length === 0 && !showNew && (
        <div className="rounded-2xl border-2 border-dashed border-slate-300 bg-white p-8 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-700">
            <Sprout className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-slate-900">Belum ada tanaman</h3>
          <p className="mx-auto mt-1 max-w-sm text-xs text-slate-500">
            Tambahkan tanaman pertama — bisa diatur per fase manual atau siklus otomatis dari bibit
            sampai siap panen.
          </p>
          <button
            onClick={openCreateForm}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
          >
            <Plus className="h-4 w-4" /> Tambah Tanaman
          </button>
        </div>
      )}

      {/* Active Profile Card */}
      {active && (
        <div className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                  <Sprout className="h-3.5 w-3.5" /> Aktif
                </span>
                {activeGc && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2.5 py-0.5 text-xs font-bold text-teal-800">
                    <Sparkles className="h-3 w-3" /> Siklus Otomatis (HST)
                  </span>
                )}
                {activeGc?.ready_to_harvest && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-xs font-bold text-white">
                    Siap Panen!
                  </span>
                )}
              </div>
              <h3 className="mt-2 text-xl font-bold text-slate-900">
                {active.plant_name} {active.variety ? `(${active.variety})` : ""}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {active.method} • pH <strong>{active.ph_min}–{active.ph_max}</strong> • TDS{" "}
                <strong>
                  {active.tds_min}–{active.tds_max} ppm
                </strong>
              </p>
              {active.notes && <p className="mt-2 text-xs text-slate-600">{active.notes}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => openEditForm(active)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Pencil className="h-3.5 w-3.5" /> Edit
              </button>
              <button
                onClick={handleToggleAutoPerm}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  active.auto_dosing_permitted
                    ? "bg-emerald-600 text-white hover:bg-emerald-700"
                    : "border border-slate-300 bg-slate-100 text-slate-700 hover:bg-slate-200"
                }`}
              >
                <ShieldCheck className="h-4 w-4" />
                Otomatis: {active.auto_dosing_permitted ? "Aktif" : "Terkunci"}
              </button>
            </div>
          </div>

          {/* Automatic Growth Cycle Progress Bar */}
          {activeGc && (
            <div className="mt-4 rounded-xl border border-emerald-200/80 bg-emerald-50/50 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-emerald-950">
                  <CalendarDays className="h-4 w-4 text-emerald-700" />
                  Hari ke-{activeGc.current_day} dari {activeGc.total_days} (HST)
                </div>
                <div className="text-[11px] font-semibold text-emerald-800">
                  {activeGc.ready_to_harvest
                    ? `Target panen tercapai (${formatDateId(activeGc.harvest_date)})`
                    : `${activeGc.days_remaining} hari menuju panen (${formatDateId(activeGc.harvest_date)})`}
                </div>
              </div>
              <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-emerald-100">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-teal-600 to-emerald-500 transition-all duration-500"
                  style={{ width: `${activeGc.progress_pct}%` }}
                />
              </div>
              <div className="mt-1.5 flex flex-wrap justify-between text-[11px] text-slate-600">
                <span>Mulai tanam: {formatDateId(activeGc.planted_at)}</span>
                <span>Progress: {activeGc.progress_pct}%</span>
              </div>
            </div>
          )}

          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-600">Fase Pertumbuhan</span>
              {activeGc && (
                <span className="text-[11px] text-slate-400">
                  Target pH &amp; TDS naik otomatis tiap fase (klik fase bila ingin selaraskan manual)
                </span>
              )}
            </div>
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {STAGES.map((st) => {
                const tl = stageTimelineMap.get(st);
                const isSelected = active.stage === st;
                const skippedInAuto = Boolean(activeGc && !tl);
                return (
                  <button
                    key={st}
                    onClick={() => handleStageChange(st)}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      isSelected
                        ? "border-teal-700 bg-teal-700 text-white shadow-sm"
                        : skippedInAuto
                        ? "border-dashed border-slate-200 bg-slate-50/50 text-slate-400 hover:bg-slate-100"
                        : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase">{STAGE_LABELS[st]}</span>
                      {tl && (
                        <span
                          className={`text-[10px] font-semibold ${
                            isSelected ? "text-teal-100" : "text-slate-500"
                          }`}
                        >
                          Hr {tl.start_day}–{tl.end_day}
                        </span>
                      )}
                    </div>
                    {tl ? (
                      <div
                        className={`mt-0.5 text-[11px] ${
                          isSelected ? "text-teal-100" : "text-slate-500"
                        }`}
                      >
                        pH {tl.ph_min}–{tl.ph_max} • {tl.tds_min}–{tl.tds_max} ppm
                      </div>
                    ) : skippedInAuto ? (
                      <div className="mt-0.5 text-[10px]">Dilewati pada jadwal</div>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* List of All Plants + Daily Plant Observation Notes */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-800">Pilih Tanaman ({profiles.length})</h3>
          <div className="mt-3 space-y-2.5">
            {profiles.length === 0 ? (
              <p className="py-4 text-xs text-slate-400">
                Belum ada daftar tanaman. Tambahkan lewat tombol "+ Tambah Tanaman".
              </p>
            ) : (
              profiles.map((p) => (
                <div
                  key={p.profile_id}
                  className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 ${
                    p.is_active
                      ? "border-emerald-300 bg-emerald-50/50"
                      : "border-slate-100 bg-slate-50"
                  }`}
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-800">
                      <span>{p.plant_name}</span>
                      {p.variety && (
                        <span className="font-normal text-slate-500">• {p.variety}</span>
                      )}
                      {p.auto_cycle_enabled && p.growth_cycle && (
                        <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                          {p.growth_cycle.ready_to_harvest
                            ? "Siap Panen"
                            : `HST ${p.growth_cycle.current_day}/${p.growth_cycle.total_days}`}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {p.method} • {STAGE_LABELS[p.stage]} • pH {p.ph_min}–{p.ph_max} • TDS{" "}
                      {p.tds_min}–{p.tds_max} ppm
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {p.is_active ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-1 text-[11px] font-bold text-emerald-800">
                        <Check className="h-3 w-3" /> Dipilih
                      </span>
                    ) : (
                      <button
                        onClick={() => handleActivate(p.profile_id, p.plant_name)}
                        className="rounded-lg bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
                      >
                        Pilih
                      </button>
                    )}
                    <button
                      onClick={() => openEditForm(p)}
                      title="Edit settingan"
                      className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={() => handleDelete(p)}
                      title="Hapus tanaman"
                      className="rounded-lg border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <h4 className="mt-5 flex items-center gap-1.5 text-xs font-bold uppercase text-slate-500">
            <History className="h-3.5 w-3.5" /> Riwayat Perubahan Profil
          </h4>
          <div className="mt-2 max-h-48 space-y-1.5 overflow-y-auto text-xs">
            {history.length === 0 ? (
              <p className="text-slate-400">Belum ada riwayat perubahan.</p>
            ) : (
              history.map((h) => (
                <div key={h.id} className="rounded-lg bg-slate-50 px-3 py-1.5 text-slate-600">
                  <span className="font-semibold text-slate-800">
                    {formatDateTime(h.timestamp)}
                  </span>{" "}
                  — <span className="font-mono text-teal-700">{h.action}</span> ({h.profile_id})
                  oleh {h.actor}
                </div>
              ))
            )}
          </div>
        </div>

        {/* Daily Growth Observation Log */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <NotebookPen className="h-4 w-4 text-teal-600" /> Catatan Pengamatan Tanaman
            {active ? ` (${active.plant_name})` : ""}
          </h3>
          <form onSubmit={handleAddNote} className="mt-3 space-y-2.5">
            <div className="grid grid-cols-2 gap-2">
              <input
                type="number"
                placeholder="Jumlah daun (opsional)"
                value={obsForm.leaf_count}
                onChange={(e) => setObsForm({ ...obsForm, leaf_count: e.target.value })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
              <input
                type="number"
                step="0.1"
                placeholder="Tinggi cm (opsional)"
                value={obsForm.plant_height_cm}
                onChange={(e) => setObsForm({ ...obsForm, plant_height_cm: e.target.value })}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <textarea
              rows={2}
              required
              placeholder="Catat warna daun, kondisi akar, penambahan air, atau gejala..."
              value={obsForm.note}
              onChange={(e) => setObsForm({ ...obsForm, note: e.target.value })}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
            <button
              type="submit"
              className="rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Simpan Catatan Pengamatan
            </button>
          </form>

          <div className="mt-4 max-h-56 space-y-2 overflow-y-auto">
            {notes.length === 0 ? (
              <p className="text-xs text-slate-400">Belum ada catatan pengamatan.</p>
            ) : (
              notes.map((n) => (
                <div
                  key={n.id}
                  className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs"
                >
                  <div className="flex justify-between text-[11px] text-slate-500">
                    <span>
                      {formatDateTime(n.timestamp)} • fase {n.plant_stage}
                    </span>
                    <span>
                      {n.leaf_count != null ? `${n.leaf_count} daun` : ""}{" "}
                      {n.plant_height_cm != null ? `• ${n.plant_height_cm} cm` : ""}
                    </span>
                  </div>
                  <div className="mt-1 text-slate-800">{n.note}</div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
