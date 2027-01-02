import {
  AlertTriangle,
  Bell,
  ChevronRight,
  Cpu,
  Droplets,
  FlaskConical,
  Leaf,
  Sprout,
  Thermometer,
  Usb,
  Waves,
  Wifi,
  Zap,
} from "lucide-react";
import type { SystemSnapshot } from "../types";

interface Props {
  snapshot: SystemSnapshot;
  onToggleSim: (enabled: boolean) => void;
  onNavigate: (tab: string) => void;
}

const fmt = (v: number | null | undefined, d = 1) => (v != null ? v.toFixed(d) : "—");

function RangeBar({
  label,
  value,
  lo,
  hi,
  min,
  max,
  digits,
  unit,
  error,
}: {
  label: string;
  value?: number | null;
  lo?: number;
  hi?: number;
  min: number;
  max: number;
  digits: number;
  unit: string;
  error?: boolean;
}) {
  const pos = (v: number) => Math.min(100, Math.max(0, ((v - min) / (max - min)) * 100));
  const out = value != null && lo != null && hi != null && (value < lo || value > hi);
  const status = error
    ? "Sensor error"
    : value == null
    ? "Menunggu"
    : out
    ? value < lo!
      ? "Rendah"
      : "Tinggi"
    : "Normal";

  return (
    <div>
      <div className="flex items-end justify-between gap-3">
        <div>
          <div className="text-xs font-medium text-white/65">{label}</div>
          <div className="mt-0.5 text-2xl font-bold tabular-nums sm:text-3xl">
            {fmt(value, digits)} <span className="text-xs font-normal text-white/55">{unit}</span>
          </div>
        </div>
        <span
          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
            error
              ? "bg-red-500 text-white"
              : out
              ? "bg-amber-300 text-pine"
              : value == null
              ? "bg-white/10 text-white/75"
              : "bg-lime text-pine"
          }`}
        >
          {status}
        </span>
      </div>
      <div className="relative mt-2.5 h-2 rounded-full bg-white/10">
        {lo != null && hi != null && (
          <div
            className="absolute inset-y-0 rounded-full bg-lime/40"
            style={{ left: `${pos(lo)}%`, width: `${Math.max(4, pos(hi) - pos(lo))}%` }}
          />
        )}
        {value != null && (
          <div
            className="fill absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-pine bg-white shadow"
            style={{ left: `${pos(value)}%` }}
          />
        )}
      </div>
      {lo != null && hi != null && (
        <div className="mt-1.5 text-[11px] text-white/55">
          Target ideal: {lo}–{hi} {unit}
        </div>
      )}
    </div>
  );
}

export function OverviewPage({ snapshot, onNavigate }: Props) {
  const { quality: q, flow: f, pzem: p, active_profile: profile, settings } = snapshot;
  const tdsAvg =
    q?.tds_1_ppm != null && q?.tds_2_ppm != null
      ? (q.tds_1_ppm + q.tds_2_ppm) / 2
      : q?.tds_1_ppm ?? q?.tds_2_ppm ?? null;
  const tdsMax = Math.max((profile?.tds_max ?? 1200) * 1.5, q?.tds_1_ppm ?? 0, q?.tds_2_ppm ?? 0);
  const diff =
    q?.tds_1_ppm != null && q?.tds_2_ppm != null ? Math.abs(q.tds_1_ppm - q.tds_2_ppm) : null;
  const noFlow = f?.flow_l_min != null && f.flow_l_min < settings.min_flow_l_min;

  const phOut =
    q?.ph != null && profile != null && (q.ph < profile.ph_min || q.ph > profile.ph_max);
  const tdsOut =
    tdsAvg != null && profile != null && (tdsAvg < profile.tds_min || tdsAvg > profile.tds_max);

  const modeLabels: Record<string, string> = {
    monitoring_only: "Monitoring",
    manual: "Manual",
    semi_auto: "Semi-Otomatis",
    auto: "Otomatis",
  };
  const activeModeLabel = modeLabels[profile?.dosing_mode || "monitoring_only"] || "Monitoring";

  const pumpStateLabel = (st: string) => {
    if (st === "idle") return "Siap";
    if (st === "running") return "Menyala";
    if (st === "done") return "Selesai";
    if (st === "stopped") return "Berhenti";
    if (st === "rejected" || st === "error") return "Ditolak";
    return st;
  };

  return (
    <div className="space-y-5">
      {/* BARIS 1: 4 Kartu Ringkasan Utama (Cepat Dipahami Sekilas) */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {/* KPI 1: pH Air */}
        <button
          type="button"
          onClick={() => onNavigate("water")}
          className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-teal-300"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">pH Air</span>
            <span className="rounded-lg bg-teal-50 p-1.5 text-teal-700">
              <Droplets className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold tabular-nums text-slate-900 sm:text-3xl">
              {fmt(q?.ph, 2)}
            </span>
            {q?.ph != null && (
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  phOut ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"
                }`}
              >
                {phOut ? (q.ph < (profile?.ph_min ?? 0) ? "Rendah" : "Tinggi") : "Normal"}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {profile ? `Target ${profile.ph_min}–${profile.ph_max}` : "Belum ada target"}
          </div>
        </button>

        {/* KPI 2: Nutrisi / TDS */}
        <button
          type="button"
          onClick={() => onNavigate("water")}
          className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-teal-300"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Nutrisi (TDS)</span>
            <span className="rounded-lg bg-emerald-50 p-1.5 text-emerald-700">
              <FlaskConical className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold tabular-nums text-slate-900 sm:text-3xl">
              {fmt(tdsAvg, 0)}
            </span>
            <span className="text-xs text-slate-400">ppm</span>
            {tdsAvg != null && (
              <span
                className={`ml-auto rounded-full px-2 py-0.5 text-[10px] font-bold ${
                  tdsOut ? "bg-amber-100 text-amber-800" : "bg-emerald-100 text-emerald-700"
                }`}
              >
                {tdsOut ? (tdsAvg < (profile?.tds_min ?? 0) ? "Kurang" : "Tinggi") : "Normal"}
              </span>
            )}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            T1: {fmt(q?.tds_1_ppm, 0)} • T2: {fmt(q?.tds_2_ppm, 0)} ppm
          </div>
        </button>

        {/* KPI 3: Udara & Aliran */}
        <button
          type="button"
          onClick={() => onNavigate("flow")}
          className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-teal-300"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Udara &amp; Aliran</span>
            <span className="rounded-lg bg-sky-50 p-1.5 text-sky-700">
              <Thermometer className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold tabular-nums text-slate-900 sm:text-3xl">
              {fmt(q?.air_temp_c, 1)}°
            </span>
            <span className="text-xs font-medium text-slate-500">
              {fmt(q?.air_humidity_rh, 0)}% RH
            </span>
          </div>
          <div
            className={`mt-1 flex items-center gap-1 text-[11px] font-medium ${
              noFlow ? "text-red-600" : "text-slate-500"
            }`}
          >
            <Waves className="h-3 w-3 shrink-0" />
            {f?.flow_l_min != null
              ? noFlow
                ? "Aliran berhenti (0 L/m)"
                : `Aliran ${fmt(f.flow_l_min, 2)} L/mnt`
              : "Aliran: menunggu data"}
          </div>
        </button>

        {/* KPI 4: Listrik */}
        <button
          type="button"
          onClick={() => onNavigate("electrical")}
          className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-teal-300"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-500">Daya Listrik</span>
            <span className="rounded-lg bg-amber-50 p-1.5 text-amber-600">
              <Zap className="h-4 w-4" />
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <span className="text-2xl font-bold tabular-nums text-slate-900 sm:text-3xl">
              {fmt(p?.power_w, 1)}
            </span>
            <span className="text-xs text-slate-400">W</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {fmt(p?.voltage_v, 1)} V • {fmt(p?.energy_kwh, 3)} kWh
          </div>
        </button>
      </div>

      {/* BARIS 2: Target Tanaman Aktif + Status Pompa Dosing */}
      <div className="grid gap-4 lg:grid-cols-12">
        {/* Panel Tanaman & Target Air */}
        <section className="rounded-2xl bg-pine p-5 text-white shadow-sm sm:p-6 lg:col-span-7">
          <button
            type="button"
            onClick={() => onNavigate("profiles")}
            className="flex w-full items-center justify-between gap-3 text-left"
          >
            <div className="flex items-center gap-3">
              <span className="rounded-xl bg-lime/15 p-2.5 text-lime">
                <Sprout className="h-5 w-5" />
              </span>
              <div>
                <h2 className="text-lg font-bold">
                  {profile?.plant_name || "Belum ada tanaman aktif"}
                </h2>
                <p className="text-xs text-white/65">
                  {profile
                    ? [profile.variety, profile.method, profile.stage].filter(Boolean).join(" • ")
                    : "Klik di sini untuk menambah atau memilih tanaman"}
                </p>
              </div>
            </div>
            <ChevronRight className="h-5 w-5 text-white/50" />
          </button>

          {profile?.auto_cycle_enabled && profile.growth_cycle && (
            <div className="mt-4 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-white/90">
                  Siklus Otomatis • Hari ke-{profile.growth_cycle.current_day} dari{" "}
                  {profile.growth_cycle.total_days}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                    profile.growth_cycle.ready_to_harvest
                      ? "bg-lime text-pine"
                      : "bg-white/10 text-white/80"
                  }`}
                >
                  {profile.growth_cycle.ready_to_harvest
                    ? "Siap Panen!"
                    : `${profile.growth_cycle.days_remaining} hr lagi panen`}
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/15">
                <div
                  className="h-full rounded-full bg-lime transition-all duration-500"
                  style={{ width: `${profile.growth_cycle.progress_pct}%` }}
                />
              </div>
            </div>
          )}

          <div className="mt-6 space-y-5">
            <RangeBar
              label="pH Larutan"
              unit="pH"
              digits={2}
              value={q?.ph}
              lo={profile?.ph_min}
              hi={profile?.ph_max}
              min={4}
              max={9}
              error={q != null && q.ph != null && !q.ph_sensor_ok}
            />
            <div className="grid gap-5 sm:grid-cols-2">
              <RangeBar
                label="TDS Kanal A"
                unit="ppm"
                digits={0}
                value={q?.tds_1_ppm}
                lo={profile?.tds_min}
                hi={profile?.tds_max}
                min={0}
                max={tdsMax}
              />
              <RangeBar
                label="TDS Kanal B"
                unit="ppm"
                digits={0}
                value={q?.tds_2_ppm}
                lo={profile?.tds_min}
                hi={profile?.tds_max}
                min={0}
                max={tdsMax}
              />
            </div>
            {diff != null && diff > settings.tds_divergence_tolerance_ppm && (
              <div className="flex items-center gap-2 rounded-xl bg-amber-400/15 px-3 py-2 text-xs text-amber-200">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Selisih probe TDS cukup jauh ({diff.toFixed(0)} ppm) — periksa kalibrasi probe.
              </div>
            )}
          </div>
        </section>

        {/* Panel Pompa Dosing & Rekomendasi */}
        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Pompa Dosing</h3>
                <p className="text-xs text-slate-500">Mode aktif: {activeModeLabel}</p>
              </div>
              <span
                className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                  settings.bypass_all_interlocks
                    ? "bg-amber-100 text-amber-800"
                    : snapshot.interlocks.all_interlocks_ok
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {settings.bypass_all_interlocks
                  ? "Mode Uji Motor"
                  : snapshot.interlocks.all_interlocks_ok
                  ? "Siap Dosing"
                  : "Keamanan Aktif"}
              </span>
            </div>

            <div className="mt-4 grid grid-cols-3 gap-2.5">
              {snapshot.pumps.map((pump) => (
                <div
                  key={pump.pump_id}
                  className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-center"
                >
                  <div className="text-xs font-bold text-slate-800">{pump.label}</div>
                  <div
                    className={`mt-1.5 text-[11px] font-bold ${
                      pump.state === "running"
                        ? "animate-pulse text-teal-600"
                        : pump.state === "error" || pump.state === "rejected"
                        ? "text-red-600"
                        : pump.state === "done"
                        ? "text-emerald-700"
                        : "text-slate-500"
                    }`}
                  >
                    {pumpStateLabel(pump.state)}
                  </div>
                </div>
              ))}
            </div>

            {snapshot.dosing_recommendation && (
              <div className="mt-4 rounded-xl bg-teal-50/70 px-3.5 py-2.5 text-xs text-teal-900">
                <div className="font-bold">Saran Sistem</div>
                <p className="mt-0.5 text-teal-800/90">
                  {snapshot.dosing_recommendation.reason}
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => onNavigate("dosing")}
            className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-pine px-4 py-2.5 text-xs font-bold text-white transition hover:opacity-95"
          >
            <FlaskConical className="h-4 w-4" /> Buka Kontrol Pompa Dosing
          </button>
        </section>
      </div>

      {/* BARIS 3: Status Perangkat + Ringkasan Aksi Cepat */}
      <div className="grid gap-4 lg:grid-cols-12">
        <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-7">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Status Perangkat</h3>
            <button
              type="button"
              onClick={() => onNavigate("firmware")}
              className="inline-flex items-center gap-1 text-xs font-bold text-teal-700 hover:underline"
            >
              <Cpu className="h-3.5 w-3.5" /> Kelola Wi-Fi &amp; Perangkat
            </button>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {[
              ["esp32_1", "Kontroler Air & Pompa"],
              ["esp32_2", "Monitor Listrik"],
            ].map(([id, title]) => {
              const d = snapshot.devices.find((x) => x.node_id === id);
              return (
                <div
                  key={id}
                  className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-3"
                >
                  <span
                    className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                      d?.online ? "bg-emerald-500" : "bg-red-400"
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-bold text-slate-800">{title}</div>
                    <div className="text-[11px] text-slate-500">
                      {d?.online ? "Terhubung" : "Belum terhubung"}
                    </div>
                  </div>
                  {d?.transport &&
                    (d.transport === "usb" ? (
                      <Usb className="h-4 w-4 text-slate-400" />
                    ) : (
                      <Wifi className="h-4 w-4 text-slate-400" />
                    ))}
                </div>
              );
            })}
          </div>
        </section>

        <section className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm lg:col-span-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900">Akses Cepat</h3>
            {snapshot.unacked_alarm_count > 0 && (
              <button
                type="button"
                onClick={() => onNavigate("alarms")}
                className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2.5 py-1 text-[11px] font-bold text-red-700"
              >
                <Bell className="h-3 w-3" /> {snapshot.unacked_alarm_count} Alarm
              </button>
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onNavigate("lca")}
              className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-xs font-bold text-slate-800 transition hover:border-teal-400 hover:bg-teal-50 hover:text-teal-800"
            >
              <Leaf className="h-4 w-4 text-teal-700" /> Analisis LCA
            </button>
            <button
              type="button"
              onClick={() => onNavigate("profiles")}
              className="flex items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-3 text-xs font-bold text-slate-800 transition hover:border-teal-400 hover:bg-teal-50 hover:text-teal-800"
            >
              <Sprout className="h-4 w-4 text-teal-700" /> Profil Tanaman
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
