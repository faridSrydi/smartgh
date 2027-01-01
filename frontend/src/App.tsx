import { useCallback, useEffect, useState } from "react";
import {
  Activity,
  Bell,
  Cpu,
  Droplets,
  FlaskConical,
  LayoutDashboard,
  Leaf,
  LogOut,
  Menu,
  Sprout,
  Waves,
  Zap,
} from "lucide-react";
import { api, getStoredToken, HOTSPOT_DIRECT_URL, isDirectLocalHost } from "./api";
import { AlarmLogPage } from "./pages/AlarmLogPage";
import { DosingPage } from "./pages/DosingPage";
import { ElectricalPage } from "./pages/ElectricalPage";
import { FirmwarePage } from "./pages/FirmwarePage";
import { FlowPage } from "./pages/FlowPage";
import { LandingPage } from "./pages/LandingPage";
import { LcaDssPage } from "./pages/LcaDssPage";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PlantProfilePage } from "./pages/PlantProfilePage";
import { WaterQualityPage } from "./pages/WaterQualityPage";
import type { SystemSnapshot } from "./types";

const NAV_ITEMS = [
  { id: "overview", label: "Ringkasan", subtitle: "Kondisi air, listrik, dan pompa saat ini", icon: LayoutDashboard },
  { id: "water", label: "Kualitas Air", subtitle: "Grafik pH, TDS, udara, dan kalibrasi", icon: Droplets },
  { id: "dosing", label: "Dosing", subtitle: "Kontrol pompa nutrisi dan keamanan", icon: FlaskConical },
  { id: "electrical", label: "Listrik", subtitle: "Pemantauan tegangan, arus, daya, dan energi", icon: Zap },
  { id: "flow", label: "Aliran", subtitle: "Debit dan volume sirkulasi air", icon: Waves },
  { id: "profiles", label: "Tanaman", subtitle: "Target pH, TDS, dan fase tanaman", icon: Sprout },
  { id: "lca", label: "Analisis LCA", subtitle: "Emisi karbon, biaya, dan efisiensi", icon: Leaf },
  { id: "alarms", label: "Alarm", subtitle: "Peringatan dan riwayat sistem", icon: Bell },
  { id: "firmware", label: "Perangkat", subtitle: "Wi-Fi, USB, pin, firmware, dan sistem", icon: Cpu },
];

const MOBILE_PRIMARY_IDS = ["overview", "water", "dosing", "firmware"];

export default function App() {
  const hasSavedToken = Boolean(getStoredToken());
  const [authChecked, setAuthChecked] = useState(hasSavedToken);
  const [authenticated, setAuthenticated] = useState(hasSavedToken);
  const [showLogin, setShowLogin] = useState(false);
  const [tab, setTab] = useState("overview");
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [more, setMore] = useState(false);
  const [wsOnline, setWsOnline] = useState(false);
  const [offlineCount, setOfflineCount] = useState(0);
  const [switchingMode, setSwitchingMode] = useState(false);
  const directLocal = isDirectLocalHost();

  useEffect(() => {
    let active = true;
    const verifySession = () => {
      api
        .authMe()
        .then((res) => {
          if (!active) return;
          setAuthenticated(Boolean(res.authenticated));
          setAuthChecked(true);
        })
        .catch(() => {
          if (!active) return;
          // Do not kick logged-in users out on transient network/502 errors during Pi reboot or Wi-Fi switch
          if (getStoredToken()) {
            setAuthenticated(true);
          } else {
            setAuthenticated(false);
          }
          setAuthChecked(true);
        });
    };

    verifySession();

    const onFocusOrOnline = () => {
      if (getStoredToken()) verifySession();
    };
    const onUnauthorized = () => {
      setAuthenticated(false);
      setSnapshot(null);
    };
    window.addEventListener("smartgh:unauthorized", onUnauthorized);
    window.addEventListener("online", onFocusOrOnline);
    return () => {
      active = false;
      window.removeEventListener("smartgh:unauthorized", onUnauthorized);
      window.removeEventListener("online", onFocusOrOnline);
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.getSnapshot();
      setSnapshot(data);
      setOfflineCount(0);
    } catch (err) {
      console.error("Failed loading snapshot:", err);
      setOfflineCount((c) => c + 1);
    }
  }, []);

  useEffect(() => {
    if (!authenticated) return;
    refresh();
    const timer = setInterval(refresh, 4000);

    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    let ws: WebSocket | null = null;
    let closed = false;

    const connectWs = () => {
      if (closed) return;
      const tok = getStoredToken();
      const qs = tok ? `?token=${encodeURIComponent(tok)}` : "";
      ws = new WebSocket(`${proto}://${window.location.host}/ws${qs}`);
      ws.onopen = () => setWsOnline(true);
      ws.onclose = () => {
        setWsOnline(false);
        if (!closed) setTimeout(connectWs, 2500);
      };
      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === "snapshot") {
            setSnapshot(msg.data);
          } else {
            refresh();
          }
        } catch {
          // ignore malformed event
        }
      };
    };

    connectWs();
    return () => {
      closed = true;
      clearInterval(timer);
      ws?.close();
    };
  }, [authenticated, refresh]);

  const handleLogout = async () => {
    setShowLogin(false);
    await api.logout();
    setAuthenticated(false);
    setSnapshot(null);
    setTab("overview");
  };

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [tab]);

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm text-slate-500">
        Memuat...
      </div>
    );
  }

  if (!authenticated) {
    if (!showLogin) {
      return <LandingPage onLogin={() => { setShowLogin(true); window.scrollTo(0, 0); }} />;
    }
    return (
      <LoginPage
        onBack={() => setShowLogin(false)}
        onSuccess={() => {
          setAuthenticated(true);
        }}
      />
    );
  }

  const handleToggleSim = async (enabled: boolean) => {
    if (switchingMode) return;
    setSwitchingMode(true);
    try {
      await api.controlSimulation(enabled, "normal");
      await refresh();
    } finally {
      setSwitchingMode(false);
    }
  };

  const activeNav = NAV_ITEMS.find((n) => n.id === tab);
  const mobilePrimary = NAV_ITEMS.filter((n) => MOBILE_PRIMARY_IDS.includes(n.id));
  const mobileSecondary = NAV_ITEMS.filter((n) => !MOBILE_PRIMARY_IDS.includes(n.id));

  const tabButton = ({ id, label, icon: Icon }: (typeof NAV_ITEMS)[number]) => (
    <button
      key={id}
      onClick={() => {
        setTab(id);
        setMore(false);
      }}
      className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium transition ${
        tab === id ? "bg-teal-50 text-teal-700 font-semibold" : "text-slate-500"
      }`}
    >
      <Icon className="h-5 w-5" />
      <span className="truncate">{label}</span>
    </button>
  );

  return (
    <div className="flex min-h-screen w-full max-w-full flex-col overflow-x-clip">
      <header className="sticky top-0 z-20 w-full bg-pine text-white shadow-sm">
        <div className="mx-auto flex max-w-7xl items-center gap-1.5 px-3 py-2.5 sm:gap-3 sm:px-4 sm:py-3">
          <button
            type="button"
            onClick={() => setTab("overview")}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
          >
            <span className="shrink-0 rounded-full bg-lime p-1.5 text-pine sm:p-2">
              <Sprout className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <div className="truncate text-sm font-bold leading-tight sm:text-base">
                <span className="sm:hidden">SmartGH</span>
                <span className="hidden sm:inline">Smart Greenhouse</span>
              </div>
              <div className="hidden truncate text-[11px] text-white/60 sm:block">
                {snapshot?.active_profile?.plant_name
                  ? `LCA Decision Support System • ${snapshot.active_profile.plant_name}`
                  : "LCA Decision Support System"}
              </div>
            </div>
          </button>

          <span
            className="hidden items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white/85 sm:inline-flex"
            title={wsOnline ? "Tersambung realtime ke server" : "Mencoba menyambung ulang..."}
          >
            <i className={`h-2 w-2 rounded-full ${wsOnline ? "bg-lime" : "bg-red-400"}`} />
            {wsOnline ? "Live" : "Offline"}
          </span>

          <button
            onClick={() => setTab("alarms")}
            aria-label="Alarm"
            className="relative shrink-0 rounded-full bg-white/10 p-1.5 hover:bg-white/20 sm:p-2"
          >
            <Bell className="h-4 w-4" />
            {(snapshot?.unacked_alarm_count ?? 0) > 0 && (
              <span className="absolute -right-1 -top-1 rounded-full bg-red-500 px-1.5 text-[10px] font-bold">
                {snapshot?.unacked_alarm_count}
              </span>
            )}
          </button>

          <div
            role="group"
            aria-label="Mode Operasi"
            className="flex shrink-0 items-center rounded-full border border-white/15 bg-white/10 p-0.5 text-[11px] font-semibold sm:text-xs"
          >
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => handleToggleSim(false)}
              className={`rounded-full px-2.5 py-1 transition sm:px-3 ${
                !snapshot?.simulation_enabled
                  ? "bg-lime text-pine shadow-sm"
                  : "text-white/75 hover:text-white"
              }`}
            >
              Production
            </button>
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => handleToggleSim(true)}
              className={`rounded-full px-2.5 py-1 transition sm:px-3 ${
                snapshot?.simulation_enabled
                  ? "bg-amber-300 text-pine shadow-sm"
                  : "text-white/75 hover:text-white"
              }`}
            >
              Simulasi
            </button>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            title="Keluar"
            aria-label="Keluar"
            className="shrink-0 rounded-full bg-white/10 p-1.5 text-white/80 hover:bg-white/20 hover:text-white sm:p-2"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>

        <nav className="mx-auto hidden max-w-7xl gap-1 overflow-x-auto px-4 pb-3 lg:flex">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition ${
                tab === id
                  ? "bg-lime text-pine shadow-sm"
                  : "text-white/75 hover:bg-white/10 hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        {snapshot?.is_simulation && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-100 px-4 py-2 text-xs font-medium text-amber-900">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              Mode simulasi aktif — data yang ditampilkan adalah data contoh ({snapshot.simulation_scenario}).
            </div>
            <button
              onClick={() => handleToggleSim(false)}
              className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Kembali ke Production
            </button>
          </div>
        )}

        {!wsOnline && offlineCount >= 2 && !directLocal && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
            <span>
              Koneksi ke alamat ini terputus. Jika tersambung ke <strong>Hotspot SmartGreenhouse</strong>{" "}
              (mode offline), buka dashboard lokal langsung:
            </span>
            <a
              href={HOTSPOT_DIRECT_URL}
              className="rounded-lg bg-teal-700 px-3 py-1 text-[11px] font-semibold text-white hover:bg-teal-800"
            >
              Buka 10.42.0.1:8000
            </a>
          </div>
        )}

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">
          {!snapshot ? (
            <div className="flex min-h-[16rem] flex-col items-center justify-center gap-3 text-center text-sm text-slate-500">
              <span>Memuat data dari server...</span>
              {!wsOnline && offlineCount >= 1 && !directLocal && (
                <a
                  href={HOTSPOT_DIRECT_URL}
                  className="rounded-xl bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  Pakai Hotspot Offline? Buka 10.42.0.1:8000
                </a>
              )}
            </div>
          ) : (
            <div key={`${tab}-${snapshot.simulation_enabled ? "sim" : "prod"}`} className="page">
              <div className="mb-5">
                <h1 className="text-2xl font-extrabold tracking-tight text-pine">{activeNav?.label}</h1>
                {activeNav?.subtitle && (
                  <p className="mt-0.5 text-xs text-slate-500">{activeNav.subtitle}</p>
                )}
              </div>
              {tab === "lca" && <LcaDssPage snapshot={snapshot} />}
              {tab === "overview" && (
                <OverviewPage
                  snapshot={snapshot}
                  onToggleSim={handleToggleSim}
                  onNavigate={setTab}
                />
              )}
              {tab === "water" && <WaterQualityPage snapshot={snapshot} />}
              {tab === "flow" && <FlowPage snapshot={snapshot} />}
              {tab === "electrical" && <ElectricalPage snapshot={snapshot} />}
              {tab === "dosing" && <DosingPage snapshot={snapshot} onRefresh={refresh} />}
              {tab === "profiles" && <PlantProfilePage snapshot={snapshot} onRefresh={refresh} />}
              {tab === "alarms" && <AlarmLogPage snapshot={snapshot} onRefresh={refresh} />}
              {tab === "firmware" && <FirmwarePage onResetDb={refresh} />}
            </div>
          )}
        </main>
      </div>

      {more && (
        <div
          className="fixed inset-0 z-20 bg-slate-900/25 lg:hidden"
          onClick={() => setMore(false)}
        />
      )}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white px-2 pt-1.5 pb-[max(.4rem,env(safe-area-inset-bottom))] lg:hidden">
        {more && (
          <div className="page grid grid-cols-5 gap-1 border-b border-slate-100 pb-2 mb-1">
            {mobileSecondary.map(tabButton)}
          </div>
        )}
        <div className="grid grid-cols-5 gap-1">
          {mobilePrimary.map(tabButton)}
          <button
            onClick={() => setMore(!more)}
            aria-expanded={more}
            className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium ${
              more || mobileSecondary.some((n) => n.id === tab)
                ? "text-teal-700 font-semibold"
                : "text-slate-500"
            }`}
          >
            <Menu className="h-5 w-5" />
            Lainnya
          </button>
        </div>
      </nav>
    </div>
  );
}
