import { useEffect, useState } from "react";
import {
  Check,
  Download,
  History,
  NotebookPen,
  Pencil,
  Plus,
  ShieldCheck,
  Sprout,
  Trash2,
} from "lucide-react";
import { api, formatDateTime } from "../api";
import type {
  OperatorNoteRow,
  PlantProfile,
  ProfileHistoryRow,
  SystemSnapshot,
} from "../types";

interface Props {
  snapshot: SystemSnapshot;
  onRefresh: () => void;
}

const STAGES: PlantProfile["stage"][] = ["semai", "adaptasi", "vegetatif", "pembesaran"];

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

const EMPTY_FORM = {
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
  notes: "",
};

export function PlantProfilePage({ snapshot, onRefresh }: Props) {
  const [profiles, setProfiles] = useState<PlantProfile[]>([]);
  const [history, setHistory] = useState<ProfileHistoryRow[]>([]);
  const [notes, setNotes] = useState<OperatorNoteRow[]>([]);
  const [showNew, setShowNew] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [idTouched, setIdTouched] = useState(false);
  const [msg, setMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);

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
    setForm(EMPTY_FORM);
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
      notes: p.notes || "",
    });
    setShowNew(true);
    setMsg(null);
  };

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      if (editingId) {
        await api.updateProfile(editingId, {
          plant_name: form.plant_name,
          variety: form.variety,
          method: form.method,
          stage: form.stage,
          ph_min: Number(form.ph_min),
          ph_max: Number(form.ph_max),
          tds_min: Number(form.tds_min),
          tds_max: Number(form.tds_max),
          tds_scale: form.tds_scale,
          mixing_wait_s: Number(form.mixing_wait_s),
          notes: form.notes,
        });
        setMsg({ type: "ok", text: `Settingan tanaman "${form.plant_name}" berhasil diperbarui.` });
      } else {
        const finalId = form.profile_id.trim() || slugifyPlantId(form.plant_name);
        await api.createProfile({
          ...form,
          profile_id: finalId,
          ph_min: Number(form.ph_min),
          ph_max: Number(form.ph_max),
          tds_min: Number(form.tds_min),
          tds_max: Number(form.tds_max),
          mixing_wait_s: Number(form.mixing_wait_s),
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
      setForm(EMPTY_FORM);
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
      setMsg({
        type: "ok",
        text: `Fase diubah ke ${stage.toUpperCase()}. Demi keselamatan, mode dosing kembali ke Monitoring Only.`,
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
          ? "Dosing Permission diizinkan pada profil aktif."
          : "Dosing Permission dicabut.",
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
          className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4"
        >
          <h3 className="text-sm font-bold text-slate-800">
            {editingId ? `Edit Settingan Tanaman (${editingId})` : "Tambah Tanaman Baru"}
          </h3>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 text-xs">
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
                    setForm({ ...form, profile_id: e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, "") });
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
                onChange={(e) => setForm({ ...form, method: e.target.value as PlantProfile["method"] })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              >
                <option value="DFT">DFT</option>
                <option value="NFT">NFT</option>
                <option value="DWC">DWC</option>
                <option value="Drip">Drip</option>
                <option value="Lainnya">Lainnya</option>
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
              <label className="mb-1 block font-semibold text-slate-600">Target TDS Min (ppm) *</label>
              <input
                type="number"
                required
                value={form.tds_min}
                onChange={(e) => setForm({ ...form, tds_min: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Target TDS Max (ppm) *</label>
              <input
                type="number"
                required
                value={form.tds_max}
                onChange={(e) => setForm({ ...form, tds_max: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Fase Awal</label>
              <select
                value={form.stage}
                onChange={(e) => setForm({ ...form, stage: e.target.value as PlantProfile["stage"] })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              >
                {STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Skala TDS</label>
              <select
                value={form.tds_scale}
                onChange={(e) => setForm({ ...form, tds_scale: Number(e.target.value) as 500 | 700 })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              >
                <option value={500}>Skala 500 (USA / standar)</option>
                <option value={700}>Skala 700 (Australia)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Jeda Pencampuran (dtk)</label>
              <input
                type="number"
                min={15}
                max={1800}
                value={form.mixing_wait_s}
                onChange={(e) => setForm({ ...form, mixing_wait_s: Number(e.target.value) })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
            <div>
              <label className="mb-1 block font-semibold text-slate-600">Catatan (opsional)</label>
              <input
                placeholder="mis. AB Mix daun, target panen 30 HST"
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-xl border border-slate-200 px-3 py-2"
              />
            </div>
          </div>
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
            Tambahkan tanaman pertama untuk mengatur target pH dan TDS.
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
              <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                <Sprout className="h-3.5 w-3.5" /> Aktif
              </div>
              <h3 className="mt-2 text-xl font-bold text-slate-900">
                {active.plant_name} {active.variety ? `(${active.variety})` : ""}
              </h3>
              <p className="mt-1 text-xs text-slate-500">
                {active.method} • pH <strong>{active.ph_min}–{active.ph_max}</strong> • TDS{" "}
                <strong>{active.tds_min}–{active.tds_max} ppm</strong>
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

          <div className="mt-4 border-t border-slate-100 pt-4">
            <div className="text-xs font-semibold text-slate-600">Fase Pertumbuhan</div>
            <div className="mt-2 flex flex-wrap gap-2">
              {STAGES.map((st) => (
                <button
                  key={st}
                  onClick={() => handleStageChange(st)}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold uppercase transition ${
                    active.stage === st
                      ? "bg-teal-700 text-white"
                      : "border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* List of All Plants + Daily Plant Observation Notes */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="text-sm font-bold text-slate-800">
            Pilih Tanaman ({profiles.length})
          </h3>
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
                    <div className="text-xs font-bold text-slate-800">
                      {p.plant_name}{" "}
                      {p.variety && (
                        <span className="font-normal text-slate-500">• {p.variety}</span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {p.method} • {p.stage} • pH {p.ph_min}–{p.ph_max} • TDS {p.tds_min}–{p.tds_max} ppm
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
                  <span className="font-semibold text-slate-800">{formatDateTime(h.timestamp)}</span>{" "}
                  — <span className="font-mono text-teal-700">{h.action}</span> ({h.profile_id}) oleh{" "}
                  {h.actor}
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
                <div key={n.id} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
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
