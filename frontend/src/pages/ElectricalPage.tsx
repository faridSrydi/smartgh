import { useEffect, useState } from "react";
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertCircle, CheckCircle2, Zap } from "lucide-react";
import { api, formatTimeShort } from "../api";
import type { PzemHistoryRow, SystemSnapshot } from "../types";

export function ElectricalPage({ snapshot }: { snapshot: SystemSnapshot }) {
  const [history, setHistory] = useState<PzemHistoryRow[]>([]);

  useEffect(() => {
    api
      .getPzemHistory(80)
      .then((res) => setHistory(res.items))
      .catch(console.error);
  }, [snapshot.pzem?.timestamp]);

  const p = snapshot.pzem;
  const sim = snapshot.simulation_enabled;
  const chartData = history.map((r) => ({
    time: formatTimeShort(r.timestamp),
    power: r.power_w ?? 0,
    voltage: r.voltage_v ?? 0,
  }));

  const cards = [
    { label: "Tegangan", value: p?.voltage_v?.toFixed(1) ?? "—", unit: "V" },
    { label: "Arus", value: p?.current_a?.toFixed(3) ?? "—", unit: "A" },
    { label: "Daya", value: p?.power_w?.toFixed(1) ?? "—", unit: "W" },
    { label: "Energi", value: p?.energy_kwh?.toFixed(4) ?? "—", unit: "kWh" },
    { label: "Frekuensi", value: p?.frequency_hz?.toFixed(1) ?? "—", unit: "Hz" },
    { label: "Faktor Daya", value: p?.power_factor?.toFixed(2) ?? "—", unit: "cos φ" },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="rounded-xl bg-amber-100 p-2.5 text-amber-700">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-slate-900">
              {sim ? "ESP32 #2 — PZEM-004T V4.0 (Monitoring Listrik AC)" : "Monitor Listrik"}
            </div>
            {sim && (
              <div className="text-xs text-slate-500">
                Terisolasi dari kendali pompa dosing.
              </div>
            )}
          </div>
        </div>
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
            p?.pzem_ok
              ? "bg-emerald-100 text-emerald-800"
              : "bg-red-100 text-red-700"
          }`}
        >
          {p?.pzem_ok ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          {p?.pzem_ok ? "Terhubung" : "Menunggu"}
        </span>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <div key={c.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="text-xs font-semibold uppercase text-slate-500">{c.label}</div>
            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="text-3xl font-bold text-slate-900">{c.value}</span>
              <span className="text-sm font-medium text-slate-500">{c.unit}</span>
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-slate-800">Grafik Daya Aktif (W)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="power" name="Daya (W)" stroke="#d97706" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <h3 className="mb-3 text-sm font-bold text-slate-800">Grafik Tegangan AC (V)</h3>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="time" tick={{ fontSize: 11 }} />
                <YAxis domain={[180, 250]} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Line type="monotone" dataKey="voltage" name="Tegangan (V)" stroke="#0f766e" strokeWidth={2.5} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
