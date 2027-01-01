import { useEffect, useState } from "react";
import { AlertTriangle, Bell, CheckCheck, FlaskConical } from "lucide-react";
import { api, formatDateTime } from "../api";
import type { AlarmRow, SystemSnapshot } from "../types";

interface Props {
  snapshot: SystemSnapshot;
  onRefresh: () => void;
}

const SCENARIOS = [
  { id: "normal", label: "Normal", desc: "pH ~6.0, TDS ~710 ppm, aliran & daya normal" },
  { id: "ph_low", label: "pH Rendah", desc: "pH ~5.15 → Alarm, pH Down diblokir" },
  { id: "ph_high", label: "pH Tinggi", desc: "pH ~7.15 → Alarm pH tinggi" },
  { id: "tds_low", label: "TDS Rendah", desc: "TDS ~420 ppm → Alarm & rekomendasi nutrisi" },
  { id: "no_flow", label: "Aliran Berhenti", desc: "Flow 0 L/m → Alarm & blokir interlock dosing" },
  { id: "tds_divergence", label: "Selisih TDS 1 vs 2", desc: "Selisih > 80 ppm → Alarm kalibrasi probe" },
  { id: "high_power", label: "Beban Listrik Tinggi", desc: "Daya ~340 W → Alarm boros listrik & proyeksi GWP naik" },
  { id: "pzem_offline", label: "Monitor Listrik Terputus", desc: "Sensor listrik offline; kontrol air tetap berjalan" },
];

export function AlarmLogPage({ snapshot, onRefresh }: Props) {
  const [alarms, setAlarms] = useState<AlarmRow[]>([]);

  const load = async () => {
    const res = await api.listAlarms(100);
    setAlarms(res.items);
  };

  useEffect(() => {
    load().catch(console.error);
  }, [snapshot.unacked_alarm_count]);

  const handleAck = async (id: number) => {
    await api.ackAlarm(id);
    await load();
    onRefresh();
  };

  const handleAckAll = async () => {
    await api.ackAllAlarms();
    await load();
    onRefresh();
  };

  const triggerScenario = async (scenarioId: string) => {
    await api.controlSimulation(true, scenarioId);
    onRefresh();
    setTimeout(() => load().catch(console.error), 1200);
  };

  return (
    <div className="space-y-6">
      {/* Simulation Scenario Panel — ONLY shown in Simulasi mode */}
      {snapshot.simulation_enabled && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-amber-900">
              <FlaskConical className="h-4 w-4" /> Panel Uji Skenario Simulasi
            </h3>
            <p className="text-xs text-amber-800/90">
              Pilih skenario untuk menguji alarm, pengaman dosing, dan peringatan beban listrik LCA.
            </p>
          </div>
          {snapshot.simulation_enabled && (
            <button
              onClick={async () => {
                await api.controlSimulation(false, "normal");
                onRefresh();
              }}
              className="rounded-xl bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Matikan Simulasi
            </button>
          )}
        </div>

        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {SCENARIOS.map((sc) => (
            <button
              key={sc.id}
              onClick={() => triggerScenario(sc.id)}
              className={`rounded-xl border p-3 text-left transition ${
                snapshot.simulation_enabled && snapshot.simulation_scenario === sc.id
                  ? "border-amber-600 bg-amber-100 ring-2 ring-amber-300"
                  : "border-amber-200 bg-white hover:bg-amber-50"
              }`}
            >
              <div className="text-xs font-bold text-slate-900">{sc.label}</div>
              <div className="mt-0.5 text-[11px] text-slate-600">{sc.desc}</div>
            </button>
          ))}
        </div>
      </div>
      )}

      {/* Alarm Table */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
            <Bell className="h-4 w-4 text-red-600" /> Daftar Alarm & Log Sistem
          </h3>
          <button
            onClick={handleAckAll}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <CheckCheck className="h-4 w-4 text-teal-600" /> Tandai Semua Sudah Dibaca
          </button>
        </div>

        <div className="mt-4 space-y-2">
          {alarms.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              Tidak ada alarm tercatat.
            </div>
          ) : (
            alarms.map((a) => (
              <div
                key={a.id}
                className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                  a.acknowledged
                    ? "border-slate-100 bg-slate-50 opacity-70"
                    : a.severity === "critical"
                    ? "border-red-200 bg-red-50"
                    : "border-amber-200 bg-amber-50"
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      a.severity === "critical" ? "text-red-600" : "text-amber-600"
                    }`}
                  />
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      {snapshot.simulation_enabled && (
                        <span className="font-mono text-xs font-bold text-slate-900">{a.code}</span>
                      )}
                      <span className="text-[11px] text-slate-500">
                        {formatDateTime(a.timestamp)}
                        {snapshot.simulation_enabled ? ` • ${a.source}` : ""}
                      </span>
                      {a.is_simulation && (
                        <span className="rounded bg-amber-200 px-1.5 py-0.5 text-[10px] font-bold text-amber-900">
                          SIMULASI
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-xs font-medium text-slate-800">{a.message}</div>
                  </div>
                </div>
                {!a.acknowledged && (
                  <button
                    onClick={() => handleAck(a.id)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    Tandai Dibaca
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
