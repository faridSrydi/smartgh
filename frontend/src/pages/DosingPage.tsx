import { useEffect, useState } from "react";
import {
  AlertOctagon,
  CheckCircle2,
  Droplet,
  Play,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Sparkles,
  XCircle,
} from "lucide-react";
import { api, formatDateTime } from "../api";
import type { CalibrationRow, DosingLogRow, PlantProfile, SystemSnapshot } from "../types";

interface Props {
  snapshot: SystemSnapshot;
  onRefresh: () => void;
}

const MODES: { id: PlantProfile["dosing_mode"]; label: string; desc: string }[] = [
  { id: "monitoring_only", label: "Monitoring", desc: "Pompa nonaktif" },
  { id: "manual", label: "Manual", desc: "Kontrol manual" },
  { id: "semi_auto", label: "Semi-Otomatis", desc: "Dengan konfirmasi" },
  { id: "auto", label: "Otomatis", desc: "Sesuai target" },
];

export function DosingPage({ snapshot, onRefresh }: Props) {
  const [durations, setDurations] = useState<Record<string, number>>({
    nutrient_a: 1500,
    nutrient_b: 1500,
    ph_down: 1000,
  });
  const [logs, setLogs] = useState<DosingLogRow[]>([]);
  const [pumpCals, setPumpCals] = useState<Record<string, CalibrationRow>>({});
  const [feedback, setFeedback] = useState<{ type: "ok" | "warn" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [autoNutMs, setAutoNutMs] = useState<number>(snapshot.settings.auto_nutrient_dose_ms || 1500);
  const [autoPhMs, setAutoPhMs] = useState<number>(snapshot.settings.auto_ph_dose_ms || 1000);
  const [maxDurSec, setMaxDurSec] = useState<number>(
    Math.round((snapshot.settings.max_duration_ms || 10000) / 100) / 10
  );

  useEffect(() => {
    setAutoNutMs(snapshot.settings.auto_nutrient_dose_ms || 1500);
    setAutoPhMs(snapshot.settings.auto_ph_dose_ms || 1000);
  }, [snapshot.settings.auto_nutrient_dose_ms, snapshot.settings.auto_ph_dose_ms]);

  useEffect(() => {
    setMaxDurSec(Math.round((snapshot.settings.max_duration_ms || 10000) / 100) / 10);
  }, [snapshot.settings.max_duration_ms]);

  const loadData = async () => {
    const [l, c] = await Promise.all([api.getDosingLogs(40), api.listCalibrations()]);
    setLogs(l.items);
    const map: Record<string, CalibrationRow> = {};
    for (const item of c.items) {
      if (item.sensor_key.startsWith("pump_")) {
        map[item.sensor_key.replace("pump_", "")] = item;
      }
    }
    setPumpCals(map);
  };

  useEffect(() => {
    loadData().catch(console.error);
  }, [snapshot.pumps]);

  const handleModeChange = async (mode: PlantProfile["dosing_mode"]) => {
    setFeedback(null);
    try {
      await api.setDosingMode(mode);
      setFeedback({ type: "ok", text: `Mode dosing diubah ke ${mode.replace("_", " ").toUpperCase()}.` });
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
    }
  };

  const handleDose = async (pumpId: "nutrient_a" | "nutrient_b" | "ph_down") => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.manualDose({
        pump_id: pumpId,
        duration_ms: durations[pumpId],
        reason: "Manual Dose dari dashboard",
      });
      if (res.confirmed_by_device === false) {
        setFeedback({
          type: "warn",
          text:
            res.device_message ||
            `Perintah ${pumpId} dikirim, tetapi ESP32 #1 belum memberi konfirmasi putaran pompa. Cek koneksi USB/Wi-Fi di menu Perangkat.`,
        });
      } else {
        setFeedback({
          type: "ok",
          text: `Pompa ${pumpId} dikonfirmasi berjalan (${durations[pumpId]} ms ≈ ${res.estimated_volume_ml} mL, ID: ${res.request_id}).`,
        });
      }
      await loadData();
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleStopAll = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await api.stopAll();
      setFeedback({ type: "ok", text: "STOP ALL dikirim ke ESP32 #1 — seluruh relay pompa dimatikan." });
      await loadData();
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const currentMode = snapshot.active_profile?.dosing_mode || "monitoring_only";
  const bypassActive = Boolean(snapshot.settings.bypass_all_interlocks);

  const cleanCheckLabel = (key: string, fallback: string) => {
    const map: Record<string, string> = {
      esp32_1_online: "Perangkat Online",
      sensor_fresh: "Data Sensor Aktif",
      sensors_valid: "Sensor Valid",
      flow_interlock: "Aliran Normal",
      no_pump_running: "Pompa Siap",
      cooldown: "Jeda Pencampuran",
      hourly_relay: "Batas per Jam",
      daily_volume: "Batas Harian",
    };
    return map[key] || fallback;
  };

  const handleToggleBypass = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const next = !bypassActive;
      await api.updateSettings({ bypass_all_interlocks: next });
      if (next && currentMode === "monitoring_only") {
        await api.setDosingMode("manual");
      }
      setFeedback({
        type: "ok",
        text: next
          ? "Mode Uji Motor AKTIF — semua perlindungan interlock dimatikan sementara (timeout & STOP ALL tetap aktif)."
          : "Perlindungan interlock diaktifkan kembali.",
      });
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleApproveRecommendation = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      const res = await api.approveRecommendation();
      if (res.confirmed_by_device === false) {
        setFeedback({
          type: "warn",
          text:
            res.device_message ||
            `Dosis ${res.pump_id} dikirim, tetapi ESP32 #1 belum memberi konfirmasi.`,
        });
      } else {
        setFeedback({
          type: "ok",
          text: `Dosis disetujui & berjalan: ${res.pump_id} (${res.duration_ms} ms ≈ ${res.estimated_volume_ml} mL).`,
        });
      }
      await loadData();
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAutoConfig = async () => {
    setBusy(true);
    setFeedback(null);
    try {
      await api.updateSettings({
        auto_nutrient_dose_ms: autoNutMs,
        auto_ph_dose_ms: autoPhMs,
      });
      setFeedback({ type: "ok", text: "Durasi dosis otomatis disimpan." });
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMaxDuration = async (overrideSec?: number) => {
    const targetSec = overrideSec ?? maxDurSec;
    const ms = Math.round(Number(targetSec) * 1000);
    if (!Number.isFinite(ms) || ms < 300 || ms > 60000) {
      setFeedback({
        type: "err",
        text: "Batas maksimal durasi harus antara 0,3 sampai 60 detik (300–60.000 ms).",
      });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await api.updateSettings({ max_duration_ms: ms });
      setMaxDurSec(Math.round(ms / 100) / 10);
      setFeedback({
        type: "ok",
        text: `Batas maksimal durasi pompa diubah ke ${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)} detik (${ms.toLocaleString("id-ID")} ms).`,
      });
      onRefresh();
    } catch (e) {
      setFeedback({ type: "err", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const maxDurMs = snapshot.settings.max_duration_ms || 10000;
  const maxDurLabel = `${(maxDurMs / 1000).toFixed(maxDurMs % 1000 === 0 ? 0 : 1)} dtk`;
  const quickPresets = [500, 1000, 3000, 5000, 10000, 20000, 30000, 60000].filter(
    (ms) => ms <= maxDurMs
  );

  const rec = snapshot.dosing_recommendation;

  return (
    <div className="space-y-6">
      {/* Top Emergency STOP ALL + Mode Switcher */}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-2">
          <h3 className="text-sm font-bold text-slate-800">Mode Operasi Dosing</h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => handleModeChange(m.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  currentMode === m.id
                    ? "border-teal-600 bg-teal-50 ring-2 ring-teal-200"
                    : "border-slate-200 bg-white hover:bg-slate-50"
                }`}
              >
                <div className="text-xs font-bold text-slate-900">{m.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-2xl border border-red-200 bg-red-50 p-5 shadow-sm">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold uppercase text-red-700">
              <AlertOctagon className="h-4 w-4" /> Pengaman Darurat
            </div>
            <p className="mt-1 text-xs text-red-700/90">
              Matikan semua pompa seketika.
            </p>
          </div>
          <button
            onClick={handleStopAll}
            disabled={busy}
            className="mt-4 w-full rounded-xl bg-red-600 px-4 py-3 text-base font-extrabold tracking-wide text-white shadow hover:bg-red-700 active:scale-[0.99] disabled:opacity-50"
          >
            STOP ALL POMPA
          </button>
        </div>
      </div>

      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm font-medium ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800"
              : feedback.type === "warn"
              ? "border-amber-300 bg-amber-50 text-amber-900"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Semi-Auto & Auto Dosing Control Panel */}
      {(currentMode === "semi_auto" || currentMode === "auto") && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/50 p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-bold text-teal-900">
                <Sparkles className="h-4 w-4 text-teal-700" />
                {currentMode === "auto" ? "Dosing Otomatis" : "Rekomendasi Semi-Otomatis"}
                {currentMode === "auto" && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                      snapshot.active_profile?.auto_dosing_permitted && !bypassActive
                        ? "bg-emerald-600 text-white"
                        : "bg-amber-200 text-amber-900"
                    }`}
                  >
                    {snapshot.active_profile?.auto_dosing_permitted && !bypassActive
                      ? "Berjalan"
                      : "Menunggu Izin"}
                  </span>
                )}
              </div>
              <p className="mt-1 text-xs text-slate-700">
                {rec?.reason || "Memantau target pH dan TDS tanaman aktif."}
              </p>
              {rec?.blocked_reason && (
                <p className="mt-1 text-xs font-medium text-amber-800">{rec.blocked_reason}</p>
              )}
            </div>

            {currentMode === "semi_auto" && rec?.action === "dose" && (
              <button
                type="button"
                disabled={busy || !rec.can_execute}
                onClick={handleApproveRecommendation}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:bg-slate-300"
              >
                <Play className="h-3.5 w-3.5" /> Setujui &amp; Jalankan ({rec.duration_ms} ms)
              </button>
            )}

            {currentMode === "auto" && !snapshot.active_profile?.auto_dosing_permitted && (
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await api.setAutoPermission(true);
                  onRefresh();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-700"
              >
                <ShieldCheck className="h-4 w-4" /> Izinkan Otomatis
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-end gap-3 border-t border-teal-200/70 pt-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600">Durasi Nutrisi A/B (ms)</label>
              <input
                type="number"
                min={300}
                max={snapshot.settings.max_duration_ms}
                step={100}
                value={autoNutMs}
                onChange={(e) => setAutoNutMs(Number(e.target.value))}
                className="mt-1 w-32 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600">Durasi pH Down (ms)</label>
              <input
                type="number"
                min={300}
                max={snapshot.settings.max_duration_ms}
                step={100}
                value={autoPhMs}
                onChange={(e) => setAutoPhMs(Number(e.target.value))}
                className="mt-1 w-32 rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-semibold"
              />
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={handleSaveAutoConfig}
              className="rounded-xl border border-teal-700 bg-white px-3.5 py-1.5 font-semibold text-teal-800 hover:bg-teal-50"
            >
              Simpan Durasi
            </button>
          </div>
        </div>
      )}

      {/* 3 Independent Relay Pump Cards */}
      <div className="grid gap-4 md:grid-cols-3">
        {snapshot.pumps.map((pump) => {
          const cal = pumpCals[pump.pump_id];
          const mlPerSec = cal ? cal.factor : 0.65;
          const durMs = durations[pump.pump_id] ?? 1500;
          const estMl = ((durMs / 1000) * mlPerSec).toFixed(2);

          return (
            <div
              key={pump.pump_id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="flex items-center gap-1.5 text-base font-bold text-slate-900">
                      <Droplet className="h-4 w-4 text-teal-600" /> {pump.label}
                    </h4>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold uppercase ${
                      pump.state === "running"
                        ? "bg-teal-600 text-white animate-pulse"
                        : pump.state === "done"
                        ? "bg-emerald-100 text-emerald-800"
                        : pump.state === "error" || pump.state === "rejected"
                        ? "bg-red-100 text-red-700"
                        : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {pump.state}
                  </span>
                </div>

                {(pump.state === "rejected" || pump.state === "error") && pump.message && (
                  <div className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-[11px] font-medium text-red-700">
                    {pump.message}
                  </div>
                )}

                <div className="mt-4">
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-semibold text-slate-600">Durasi (ms)</label>
                    <span className="text-[11px] font-medium text-slate-400">
                      Maks {maxDurLabel}
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <input
                      type="number"
                      min={300}
                      max={maxDurMs}
                      step={100}
                      value={durMs}
                      onChange={(e) =>
                        setDurations({ ...durations, [pump.pump_id]: Number(e.target.value) })
                      }
                      className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold"
                    />
                    <span className="whitespace-nowrap rounded-lg bg-slate-100 px-2.5 py-2 text-xs font-semibold text-slate-700">
                      ≈ {estMl} mL
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {quickPresets.map((ms) => (
                      <button
                        key={ms}
                        onClick={() => setDurations({ ...durations, [pump.pump_id]: ms })}
                        className={`rounded-lg border px-2 py-0.5 text-[11px] font-medium transition ${
                          durMs === ms
                            ? "border-teal-600 bg-teal-50 text-teal-800"
                            : "border-slate-200 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        {ms / 1000} dtk
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                disabled={busy || (!bypassActive && currentMode === "monitoring_only")}
                onClick={() => handleDose(pump.pump_id)}
                className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300"
              >
                <Play className="h-4 w-4" /> Manual Dose {pump.label}
              </button>
            </div>
          );
        })}
      </div>

      {/* Real-time Interlock Checklist */}
      <div className={`rounded-2xl border p-5 shadow-sm ${bypassActive ? "border-amber-300 bg-amber-50/40" : "border-slate-200 bg-white"}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            {bypassActive ? (
              <ShieldOff className="h-4 w-4 text-amber-600" />
            ) : snapshot.interlocks.all_interlocks_ok ? (
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
            ) : (
              <ShieldAlert className="h-4 w-4 text-amber-600" />
            )}
            Keamanan Dosing
          </h3>
          <button
            type="button"
            disabled={busy}
            onClick={handleToggleBypass}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-bold transition active:scale-[0.99] disabled:opacity-50 ${
              bypassActive
                ? "bg-amber-500 text-white shadow-sm hover:bg-amber-600"
                : "border border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
            }`}
          >
            {bypassActive ? (
              <>
                <ShieldCheck className="h-4 w-4" /> Aktifkan Keamanan
              </>
            ) : (
              <>
                <ShieldOff className="h-4 w-4" /> Mode Uji Motor
              </>
            )}
          </button>
        </div>
        {bypassActive && (
          <div className="mt-3 rounded-xl border border-amber-300 bg-amber-100/70 px-3.5 py-2 text-xs font-medium text-amber-900">
            <strong>Mode Uji Motor aktif:</strong> Perlindungan sensor &amp; aliran dimatikan sementara. Batas durasi &amp; tombol <strong>STOP ALL</strong> tetap aktif.
          </div>
        )}
        <div className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {snapshot.interlocks.checks.map((chk) => (
            <div
              key={chk.key}
              className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium ${
                chk.ok
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                  : "border-red-200 bg-red-50 text-red-800"
              }`}
            >
              {chk.ok ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <XCircle className="h-4 w-4 shrink-0" />
              )}
              <span>{cleanCheckLabel(chk.key, chk.label)}</span>
            </div>
          ))}
        </div>

        {/* Max Dosing Duration Setting */}
        <div className="mt-4 border-t border-slate-200/80 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs font-bold text-slate-800">
                Batas Maksimal Durasi Pompa
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Atur batas lama putaran per aktivasi (0,3 – 60 detik). Saat ini:{" "}
                <strong className="text-slate-700">{maxDurLabel}</strong> (
                {maxDurMs.toLocaleString("id-ID")} ms).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {[5, 10, 20, 30, 60].map((sec) => (
                <button
                  key={sec}
                  type="button"
                  disabled={busy}
                  onClick={() => handleSaveMaxDuration(sec)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-50 ${
                    maxDurMs === sec * 1000
                      ? "border-teal-600 bg-teal-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {sec} dtk
                </button>
              ))}
              <div className="flex items-center gap-1.5">
                <input
                  type="number"
                  min={0.3}
                  max={60}
                  step={1}
                  value={maxDurSec}
                  onChange={(e) => setMaxDurSec(Number(e.target.value))}
                  aria-label="Batas maksimal durasi (detik)"
                  className="w-20 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800"
                />
                <span className="text-xs text-slate-500">dtk</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleSaveMaxDuration()}
                  className="rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                >
                  Simpan
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Dosing History Log */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="text-sm font-bold text-slate-800">Riwayat Aktivitas Dosing</h3>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Waktu</th>
                <th className="py-2 pr-3">Pompa</th>
                <th className="py-2 pr-3">Durasi</th>
                <th className="py-2 pr-3">Est. Vol</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">pH Sebelum → Sesudah</th>
                <th className="py-2">Alasan / Catatan</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-slate-400">
                    Belum ada riwayat dosing.
                  </td>
                </tr>
              ) : (
                logs.map((row) => (
                  <tr key={row.id}>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDateTime(row.timestamp)}</td>
                    <td className="py-2 pr-3 font-semibold">{row.pump_id}</td>
                    <td className="py-2 pr-3">{row.duration_ms} ms</td>
                    <td className="py-2 pr-3">{row.estimated_volume_ml} mL</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-bold uppercase ${
                          row.state === "done"
                            ? "bg-emerald-100 text-emerald-800"
                            : row.state === "rejected" || row.state === "error"
                            ? "bg-red-100 text-red-700"
                            : "bg-slate-100 text-slate-700"
                        }`}
                      >
                        {row.state}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      {row.ph_before ?? "—"} → {row.ph_after ?? "—"}
                    </td>
                    <td className="py-2 text-slate-600">{row.reason}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
