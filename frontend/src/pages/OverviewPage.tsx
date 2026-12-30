import { Activity, ChevronRight, Cpu, Droplets, Gauge, Thermometer, Usb, Waves, Wifi, Zap } from "lucide-react";
import type { ReactNode } from "react";
import type { SystemSnapshot } from "../types";

interface Props {
  snapshot: SystemSnapshot;
  onToggleSim: (enabled: boolean) => void;
  onNavigate: (tab: string) => void;
}

const fmt = (v: number | null | undefined, d = 1) => (v != null ? v.toFixed(d) : "—");
const card = "rounded-2xl border bg-white p-5";

function Range({ label, value, lo, hi, min, max, digits, unit, error }: {
  label: string; value?: number | null; lo?: number; hi?: number; min: number; max: number; digits: number; unit: string; error?: boolean;
}) {
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const out = value != null && lo != null && hi != null && (value < lo || value > hi);
  const status = error ? "Sensor error" : value == null ? "Menunggu data" : out ? (value < lo! ? "Rendah" : "Tinggi") : "Normal";
  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-sm text-white/60">{label}</div>
          <div className="text-3xl font-semibold tabular-nums">{fmt(value, digits)} <span className="text-sm text-white/50">{unit}</span></div>
        </div>
        <span className={`rounded-full px-3 py-1 text-xs font-semibold ${error ? "bg-red-500" : out ? "bg-amber-300 text-pine" : value == null ? "bg-white/10" : "bg-lime text-pine"}`}>{status}</span>
      </div>
      <div className="relative mt-3 h-2 rounded-full bg-white/10">
        {lo != null && hi != null && <div className="absolute inset-y-0 rounded-full bg-lime/40" style={{ left: `${pos(lo)}%`, width: `${pos(hi) - pos(lo)}%` }} />}
        {value != null && <div className="fill absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-pine bg-white" style={{ left: `${pos(value)}%` }} />}
      </div>
      {lo != null && hi != null && <div className="mt-2 text-xs text-white/50">Target {lo}–{hi}</div>}
    </div>
  );
}

export function OverviewPage({ snapshot, onNavigate }: Props) {
  const { quality: q, flow: f, pzem: p, active_profile: profile, settings } = snapshot;
  const tdsMax = Math.max((profile?.tds_max ?? 1200) * 1.5, q?.tds_1_ppm ?? 0, q?.tds_2_ppm ?? 0);
  const diff = q?.tds_1_ppm != null && q?.tds_2_ppm != null ? Math.abs(q.tds_1_ppm - q.tds_2_ppm) : null;
  const noFlow = f?.flow_l_min != null && f.flow_l_min < settings.min_flow_l_min;
  const sim = snapshot.simulation_enabled;

  const rows: [string, string, string, ReactNode, string, boolean?][] = [
    ["Suhu udara", fmt(q?.air_temp_c), "°C", <Thermometer />, "water"],
    ["Kelembapan", fmt(q?.air_humidity_rh, 0), "%", <Droplets />, "water"],
    [noFlow ? "Tidak ada aliran" : "Debit aliran", fmt(f?.flow_l_min, 2), "L/min", <Waves />, "flow", noFlow],
    ["Volume air", fmt(f?.volume_l, 2), "L", <Waves />, "flow"],
    ["Tegangan", fmt(p?.voltage_v), "V", <Zap />, "electrical", p != null && !p.pzem_ok],
    ["Arus", fmt(p?.current_a, 3), "A", <Activity />, "electrical"],
    ["Daya", fmt(p?.power_w), "W", <Gauge />, "electrical"],
    ["Energi", fmt(p?.energy_kwh, 3), "kWh", <Zap />, "electrical"],
  ];

  return (
    <div className="grid gap-4 lg:grid-cols-12">
      <section className="rounded-2xl bg-pine p-6 text-white lg:col-span-8">
        <button onClick={() => onNavigate("profiles")} className="flex w-full items-center justify-between gap-3 text-left">
          <div>
            <h2 className="text-xl font-semibold">
              {profile?.plant_name || "Belum ada tanaman"}
            </h2>
            <p className="text-sm text-white/60">
              {profile
                ? [profile.variety, profile.method, profile.stage].filter(Boolean).join(" • ")
                : "Tambah atau pilih tanaman"}
            </p>
          </div>
          <ChevronRight className="h-5 w-5 text-white/50" />
        </button>
        <div className="mt-6 space-y-6">
          <Range label="pH larutan" unit="pH" digits={2} value={q?.ph} lo={profile?.ph_min} hi={profile?.ph_max} min={4} max={9} error={q != null && q.ph != null && !q.ph_sensor_ok} />
          <div className="grid gap-6 sm:grid-cols-2">
            <Range label="TDS kanal A" unit="ppm" digits={0} value={q?.tds_1_ppm} lo={profile?.tds_min} hi={profile?.tds_max} min={0} max={tdsMax} />
            <Range label="TDS kanal B" unit="ppm" digits={0} value={q?.tds_2_ppm} lo={profile?.tds_min} hi={profile?.tds_max} min={0} max={tdsMax} />
          </div>
          {diff != null && diff > settings.tds_divergence_tolerance_ppm && <p className="text-sm text-amber-300">Selisih kanal TDS {diff.toFixed(0)} ppm, periksa probe.</p>}
        </div>
      </section>

      <section className={`${card} lg:col-span-4`}>
        <h3 className="mb-2 font-semibold">Sensor</h3>
        <ul className="divide-y divide-slate-100">
          {rows.map(([label, value, unit, icon, tab, bad]) => (
            <li key={label}>
              <button onClick={() => onNavigate(tab)} className={`flex w-full items-center gap-3 py-2.5 text-sm ${bad ? "text-red-600" : ""}`}>
                <span className="text-teal-700 [&>svg]:h-4 [&>svg]:w-4">{icon}</span>
                <span className="flex-1 text-left">{label}</span>
                <span className="font-semibold tabular-nums">{value} <span className="font-normal text-slate-400">{unit}</span></span>
              </button>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${card} lg:col-span-7`}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold">Pompa dosing</h3>
          <button onClick={() => onNavigate("dosing")} className="text-sm font-semibold text-teal-700">Kelola</button>
        </div>
        <p className="text-xs capitalize text-slate-500">Mode {profile?.dosing_mode?.replace("_", " ") || "monitoring"}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {snapshot.pumps.map((pump) => (
            <div key={pump.pump_id} className="rounded-xl bg-slate-50 p-3">
              <div className="text-sm font-semibold">{pump.label}</div>
              {sim && <div className="text-xs text-slate-400">{pump.gpio}</div>}
              <div className={`mt-2 text-xs font-semibold capitalize ${pump.state === "running" ? "animate-pulse text-teal-600" : pump.state === "error" || pump.state === "rejected" ? "text-red-600" : "text-slate-500"}`}>
                {pump.state === "idle" ? "Siap" : pump.state}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className={`${card} flex flex-col lg:col-span-5`}>
        <h3 className="font-semibold">Perangkat</h3>
        {[
          ["esp32_1", sim ? "ESP32 #1, air & pompa" : "Kontroler Air & Pompa"],
          ["esp32_2", sim ? "ESP32 #2, listrik" : "Monitor Listrik"],
        ].map(([id, title]) => {
          const d = snapshot.devices.find((x) => x.node_id === id);
          return (
            <div key={id} className="flex items-center gap-3 border-b border-slate-100 py-3">
              <span className={`h-2 w-2 rounded-full ${d?.online ? "bg-teal-500" : "bg-red-500"}`} />
              <div className="flex-1">
                <div className="text-sm font-semibold">{title}</div>
                <div className="text-xs text-slate-500">
                  {sim
                    ? d
                      ? `${d.online ? "Online" : "Offline"}, uptime ${d.uptime_s} dtk, FW ${d.firmware || "-"}`
                      : "Belum ada data"
                    : d?.online
                    ? "Terhubung"
                    : "Belum terhubung"}
                </div>
              </div>
              {d?.transport && (d.transport === "usb" ? <Usb className="h-4 w-4 text-slate-400" /> : <Wifi className="h-4 w-4 text-slate-400" />)}
            </div>
          );
        })}
        <button onClick={() => onNavigate("firmware")} className="mt-auto flex items-center justify-center gap-2 rounded-full bg-pine px-4 py-2.5 text-sm font-semibold text-white">
          <Cpu className="h-4 w-4" />
          Kelola Perangkat
        </button>
      </section>
    </div>
  );
}
