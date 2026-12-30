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
import { api, getStoredToken } from "./api";
import { AlarmLogPage } from "./pages/AlarmLogPage";
import { DosingPage } from "./pages/DosingPage";
import { ElectricalPage } from "./pages/ElectricalPage";
import { FirmwarePage } from "./pages/FirmwarePage";
import { FlowPage } from "./pages/FlowPage";
import { LcaDssPage } from "./pages/LcaDssPage";
import { LoginPage } from "./pages/LoginPage";
import { OverviewPage } from "./pages/OverviewPage";
import { PlantProfilePage } from "./pages/PlantProfilePage";
import { WaterQualityPage } from "./pages/WaterQualityPage";
import type { SystemSnapshot } from "./types";

const NAV_ITEMS = [
  { id: "overview", label: "Ringkasan", icon: LayoutDashboard },
  { id: "lca", label: "Analisis LCA", icon: Leaf },
  { id: "water", label: "Kualitas Air", icon: Droplets },
  { id: "flow", label: "Aliran", icon: Waves },
  { id: "electrical", label: "Listrik", icon: Zap },
  { id: "dosing", label: "Dosing", icon: FlaskConical },
  { id: "profiles", label: "Tanaman", icon: Sprout },
  { id: "alarms", label: "Alarm", icon: Bell },
  { id: "firmware", label: "Perangkat", icon: Cpu },
];

export default function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [tab, setTab] = useState("overview");
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [more, setMore] = useState(false);
  const [wsOnline, setWsOnline] = useState(false);
  const [switchingMode, setSwitchingMode] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .authMe()
      .then((res) => {
        if (!active) return;
        setAuthenticated(Boolean(res.authenticated));
        setAuthChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setAuthenticated(false);
        setAuthChecked(true);
      });

    const onUnauthorized = () => {
      setAuthenticated(false);
      setSnapshot(null);
    };
    window.addEventListener("smartgh:unauthorized", onUnauthorized);
    return () => {
      active = false;
      window.removeEventListener("smartgh:unauthorized", onUnauthorized);
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const data = await api.getSnapshot();
      setSnapshot(data);
    } catch (err) {
      console.error("Failed loading snapshot:", err);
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
    await api.logout();
    setAuthenticated(false);
    setSnapshot(null);
    setTab("overview");
  };

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 text-sm text-slate-500">
        Memuat...
      </div>
    );
  }

  if (!authenticated) {
    return (
      <LoginPage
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

  const tabButton = ({ id, label, icon: Icon }: (typeof NAV_ITEMS)[number]) => (
    <button key={id} onClick={() => { setTab(id); setMore(false); }} className={`flex flex-col items-center gap-1 rounded-xl py-1.5 text-[11px] font-medium ${tab === id ? "bg-teal-50 text-teal-700" : "text-slate-500"}`}>
      <Icon className="h-5 w-5" />{label}
    </button>
  );

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-20 bg-pine text-white">
        <div className="mx-auto flex max-w-7xl items-center gap-2.5 px-4 py-3 sm:gap-3">
          <span className="rounded-full bg-lime p-2 text-pine"><Sprout className="h-4 w-4" /></span>
          <span className="flex-1 font-semibold">Greenhouse</span>
          <span className="hidden items-center gap-2 text-xs text-white/70 sm:flex"><i className={`h-2 w-2 rounded-full ${wsOnline ? "bg-lime" : "bg-red-400"}`} />Realtime</span>
          <span className="hidden items-center gap-2 text-xs text-white/70 sm:flex"><i className={`h-2 w-2 rounded-full ${snapshot?.mqtt_connected ? "bg-lime" : "bg-amber-400"}`} />MQTT</span>
          <button onClick={() => setTab("alarms")} aria-label="Alarm" className="relative rounded-full bg-white/10 p-2">
            <Bell className="h-4 w-4" />
            {(snapshot?.unacked_alarm_count ?? 0) > 0 && <span className="absolute -right-1 -top-1 rounded-full bg-red-500 px-1.5 text-[10px]">{snapshot?.unacked_alarm_count}</span>}
          </button>
          <div
            role="group"
            aria-label="Mode Operasi"
            className="flex items-center rounded-full border border-white/15 bg-white/10 p-0.5 text-xs font-semibold"
          >
            <button
              type="button"
              disabled={switchingMode}
              onClick={() => handleToggleSim(false)}
              className={`rounded-full px-3 py-1 transition ${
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
              className={`rounded-full px-3 py-1 transition ${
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
            className="rounded-full bg-white/10 p-2 text-white/80 hover:bg-white/20 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
        <nav className="mx-auto hidden max-w-7xl gap-1 overflow-x-auto px-4 pb-3 lg:flex">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setTab(id)} className={`flex shrink-0 items-center gap-2 rounded-full px-4 py-2 text-sm font-medium ${tab === id ? "bg-lime text-pine" : "text-white/70 hover:bg-white/10"}`}>
              <Icon className="h-4 w-4" />{label}
            </button>
          ))}
        </nav>
      </header>

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col pb-20 lg:pb-0">
        {/* Simulation Warning Ribbon (Bab 10.2) */}
        {snapshot?.is_simulation && (
          <div className="flex flex-wrap items-center justify-between gap-2 bg-amber-100 px-4 py-2 text-xs font-medium text-amber-900">
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4" />
              Mode simulasi: data dummy ({snapshot.simulation_scenario})
            </div>
            <button
              onClick={() => handleToggleSim(false)}
              className="rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white"
            >
              Matikan Simulasi
            </button>
          </div>
        )}

        {/* Page Content */}
        <main className="mx-auto w-full max-w-7xl flex-1 p-4 lg:p-6">
          {!snapshot ? (
            <div className="flex h-64 items-center justify-center text-sm text-slate-500">
              Memuat data dari server lokal...
            </div>
          ) : (
            <div key={`${tab}-${snapshot.simulation_enabled ? "sim" : "prod"}`} className="page">
              <h1 className="mb-4 text-xl font-semibold">{NAV_ITEMS.find((n) => n.id === tab)?.label}</h1>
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

      {more && <div className="fixed inset-0 z-20 bg-slate-900/20 lg:hidden" onClick={() => setMore(false)} />}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 bg-white px-2 pt-1.5 pb-[max(.4rem,env(safe-area-inset-bottom))] lg:hidden">
        {more && <div className="page grid grid-cols-5 gap-1 border-b border-slate-100 pb-1.5">{NAV_ITEMS.slice(4).map(tabButton)}</div>}
        <div className="grid grid-cols-5 gap-1">
          {NAV_ITEMS.slice(0, 4).map(tabButton)}
          <button onClick={() => setMore(!more)} aria-expanded={more} className="flex flex-col items-center gap-1 py-1.5 text-[11px] text-slate-500">
            <Menu className="h-5 w-5" />Lainnya
          </button>
        </div>
      </nav>
    </div>
  );
}
