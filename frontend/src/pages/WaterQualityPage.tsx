import { useEffect, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { CheckCircle2, Save, Sliders } from "lucide-react";
import { api, formatDateTime, formatTimeShort } from "../api";
import type { CalibrationRow, SensorHistoryRow, SystemSnapshot } from "../types";

interface Props {
  snapshot: SystemSnapshot;
}

export function WaterQualityPage({ snapshot }: Props) {
  const [history, setHistory] = useState<SensorHistoryRow[]>([]);
  const [cals, setCals] = useState<CalibrationRow[]>([]);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    const [h, c] = await Promise.all([api.getSensorHistory(80), api.listCalibrations()]);
    setHistory(h.items);
    setCals(c.items.filter((x) => !x.sensor_key.startsWith("pump_")));
  };

  useEffect(() => {
    load().catch(console.error);
  }, [snapshot.quality?.timestamp]);

  const chartData = history.map((r) => ({
    time: formatTimeShort(r.timestamp),
    ph: r.ph,
    tds1: r.tds_1_ppm,
    tds2: r.tds_2_ppm,
    temp: r.air_temp_c,
    hum: r.air_humidity_rh,
  }));

  const q = snapshot.quality;
  const profile = snapshot.active_profile;
  const sim = snapshot.simulation_enabled;
  const tdsDiff =
    q?.tds_1_ppm != null && q?.tds_2_ppm != null ? Math.abs(q.tds_1_ppm - q.tds_2_ppm) : null;

  const cleanCalLabel = (row: CalibrationRow) => {
    if (sim) return row.label;
    const map: Record<string, string> = {
      ph: "Sensor pH",
      tds_1: "Sensor TDS 1",
      tds_2: "Sensor TDS 2",
      flow_yfs201: "Sensor Aliran",
    };
    return map[row.sensor_key] || row.label;
  };

  const saveCal = async (row: CalibrationRow) => {
    setSavingKey(row.sensor_key);
    setMsg(null);
    try {
      await api.updateCalibration(row.sensor_key, {
        factor: Number(row.factor),
        offset: Number(row.offset),
        scale: row.scale,
        is_calibrated: true,
        notes: row.notes,
      });
      setMsg(`Kalibrasi ${row.label} berhasil disimpan.`);
      await load();
    } catch (e) {
      setMsg(`Gagal menyimpan: ${(e as Error).message}`);
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">
            {sim ? "pH Air (GPIO34)" : "pH Air"}
          </div>
          <div className="mt-2 text-3xl font-bold text-slate-900">
            {q?.ph != null ? q.ph.toFixed(2) : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Target: {profile ? `${profile.ph_min} – ${profile.ph_max}` : "—"}
            {q?.ph_sensor_ok === false ? " • Error" : ""}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">
            {sim ? "TDS 1 (GPIO35)" : "TDS 1"}
          </div>
          <div className="mt-2 text-3xl font-bold text-teal-700">
            {q?.tds_1_ppm != null ? `${q.tds_1_ppm.toFixed(0)} ppm` : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            {profile?.tds_1_location || "Kanal 1"}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">
            {sim ? "TDS 2 (GPIO32)" : "TDS 2"}
          </div>
          <div className="mt-2 text-3xl font-bold text-indigo-700">
            {q?.tds_2_ppm != null ? `${q.tds_2_ppm.toFixed(0)} ppm` : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">
            Selisih: {tdsDiff != null ? `${tdsDiff.toFixed(0)} ppm` : "—"}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="text-xs font-semibold uppercase text-slate-500">
            {sim ? "AM2301 (Udara)" : "Udara"}
          </div>
          <div className="mt-2 text-2xl font-bold text-slate-900">
            {q?.air_temp_c != null ? `${q.air_temp_c.toFixed(1)} °C` : "—"} /{" "}
            {q?.air_humidity_rh != null ? `${q.air_humidity_rh.toFixed(0)}%` : "—"}
          </div>
          <div className="mt-1 text-xs text-slate-500">Suhu &amp; kelembapan</div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-slate-800">Grafik pH Larutan</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                <YAxis domain={[4, 8.5]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line
                  type="monotone"
                  dataKey="ph"
                  name="pH"
                  stroke="#0f766e"
                  strokeWidth={2.5}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-slate-800">
            Perbandingan TDS 1 vs TDS 2 (ppm)
          </h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="tds1"
                  name="TDS 1 (ppm)"
                  stroke="#0d9488"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="tds2"
                  name="TDS 2 (ppm)"
                  stroke="#4f46e5"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Calibration Panel */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Sliders className="h-4 w-4 text-teal-600" /> Catatan & Faktor Kalibrasi Sensor
          </h3>
          {msg && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-teal-50 px-3 py-1 text-xs font-medium text-teal-800">
              <CheckCircle2 className="h-3.5 w-3.5" /> {msg}
            </span>
          )}
        </div>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-3">Sensor</th>
                <th className="py-2 pr-3">Faktor</th>
                <th className="py-2 pr-3">Offset</th>
                <th className="py-2 pr-3">Skala TDS</th>
                <th className="py-2 pr-3">Catatan</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {cals.map((row, idx) => (
                <tr key={row.sensor_key}>
                  <td className="py-2.5 pr-3 font-medium text-slate-800">
                    <div>{cleanCalLabel(row)}</div>
                    <div className="text-[11px] text-slate-400">
                      {formatDateTime(row.calibrated_at)}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <input
                      type="number"
                      step="0.01"
                      value={row.factor}
                      onChange={(e) => {
                        const next = [...cals];
                        next[idx] = { ...row, factor: Number(e.target.value) };
                        setCals(next);
                      }}
                      className="w-24 rounded-lg border border-slate-200 px-2 py-1"
                    />
                  </td>
                  <td className="py-2.5 pr-3">
                    <input
                      type="number"
                      step="0.01"
                      value={row.offset}
                      onChange={(e) => {
                        const next = [...cals];
                        next[idx] = { ...row, offset: Number(e.target.value) };
                        setCals(next);
                      }}
                      className="w-24 rounded-lg border border-slate-200 px-2 py-1"
                    />
                  </td>
                  <td className="py-2.5 pr-3">
                    {row.sensor_key.startsWith("tds_") ? (
                      <select
                        value={row.scale || 500}
                        onChange={(e) => {
                          const next = [...cals];
                          next[idx] = { ...row, scale: Number(e.target.value) as 500 | 700 };
                          setCals(next);
                        }}
                        className="rounded-lg border border-slate-200 px-2 py-1"
                      >
                        <option value={500}>500</option>
                        <option value={700}>700</option>
                      </select>
                    ) : (
                      <span className="text-slate-400">{row.unit}</span>
                    )}
                  </td>
                  <td className="py-2.5 pr-3">
                    <input
                      type="text"
                      value={row.notes}
                      onChange={(e) => {
                        const next = [...cals];
                        next[idx] = { ...row, notes: e.target.value };
                        setCals(next);
                      }}
                      className="w-56 rounded-lg border border-slate-200 px-2 py-1"
                    />
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        row.is_calibrated
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-amber-100 text-amber-800"
                      }`}
                    >
                      {row.is_calibrated ? "Terkalibrasi" : "Belum"}
                    </span>
                  </td>
                  <td className="py-2.5">
                    <button
                      disabled={savingKey === row.sensor_key}
                      onClick={() => saveCal(row)}
                      className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                    >
                      <Save className="h-3.5 w-3.5" /> Simpan
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
