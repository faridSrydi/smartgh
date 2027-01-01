import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  Plug,
  RefreshCw,
  Send,
  Square,
  Terminal,
  Trash2,
  Unplug,
  Upload,
  Usb,
  Wifi,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type {
  ConnectionStatusResponse,
  Esp1PinMap,
  FirmwareJob,
  FirmwareStatusResponse,
  SystemUpdateJob,
  SystemUpdateStatusResponse,
  TerminalInfoResponse,
} from "../types";

interface TerminalEntry {
  id: number;
  prompt: string;
  command: string;
  stdout: string;
  stderr: string;
  returncode: number;
  duration_ms: number;
}

const DEFAULT_PIN_MAP: Esp1PinMap = {
  pump_nutrient_a: 25,
  pump_nutrient_b: 26,
  pump_ph_down: 33,
  lamp_red: 13,
  lamp_yellow: 19,
  lamp_green: 23,
};

export function FirmwarePage({ onResetDb }: { onResetDb?: () => void }) {
  const [section, setSection] = useState<"connect" | "flash" | "terminal">("connect");
  const [confirmClearDb, setConfirmClearDb] = useState(false);
  const [clearingDb, setClearingDb] = useState(false);
  const [sysUpdate, setSysUpdate] = useState<SystemUpdateStatusResponse | null>(null);
  const [updateJob, setUpdateJob] = useState<SystemUpdateJob | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [restartingWait, setRestartingWait] = useState(false);
  const [pinMap, setPinMap] = useState<Esp1PinMap>(DEFAULT_PIN_MAP);
  const [savingPins, setSavingPins] = useState(false);
  const [testingLamps, setTestingLamps] = useState(false);

  // Built-in Web Terminal Raspberry Pi state
  const [termInfo, setTermInfo] = useState<TerminalInfoResponse | null>(null);
  const [termCwd, setTermCwd] = useState<string>("");
  const [termCmd, setTermCmd] = useState<string>("");
  const [termRunning, setTermRunning] = useState(false);
  const [termEntries, setTermEntries] = useState<TerminalEntry[]>([]);
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistIdx, setTermHistIdx] = useState<number>(-1);
  const termEndRef = useRef<HTMLDivElement | null>(null);
  const [connStatus, setConnStatus] = useState<ConnectionStatusResponse | null>(null);
  const [status, setStatus] = useState<FirmwareStatusResponse | null>(null);
  const [selectedPort, setSelectedPort] = useState<string>("");
  const [selectedTarget, setSelectedTarget] = useState<
    "esp32_1_water_dosing" | "esp32_2_pzem_electric"
  >("esp32_1_water_dosing");
  const [baud, setBaud] = useState<115200 | 460800>(460800);
  const [uploadOffset, setUploadOffset] = useState<"0x0" | "0x10000">("0x0");
  const [job, setJob] = useState<FirmwareJob | null>(null);
  const [scanning, setScanning] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busyPort, setBusyPort] = useState<string | null>(null);
  const [pushingCfg, setPushingCfg] = useState(false);
  const [notice, setNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Wi-Fi / Mode Config form (disimpan ke NVS Preferences ESP32 tanpa compile ulang)
  const [cfgMode, setCfgMode] = useState<"usb" | "wifi" | "auto">("auto");
  const [cfgVia, setCfgVia] = useState<"usb" | "mqtt">("usb");
  const [cfgPort, setCfgPort] = useState<string>("");
  const [cfgNode, setCfgNode] = useState<"esp32_1" | "esp32_2">("esp32_1");
  const [cfgSsid, setCfgSsid] = useState("");
  const [cfgPass, setCfgPass] = useState("");
  const [cfgHost, setCfgHost] = useState("");
  const [cfgMqttPort, setCfgMqttPort] = useState(1883);

  const logEndRef = useRef<HTMLDivElement | null>(null);

  const loadAll = useCallback(async () => {
    setScanning(true);
    try {
      const [fw, conn, upd, pins, tInfo] = await Promise.all([
        api.getFirmwareStatus(),
        api.getConnectionsStatus(),
        api.getSystemUpdateStatus().catch(() => null),
        api.getEsp1Pins().catch(() => null),
        api.getTerminalInfo().catch(() => null),
      ]);
      setStatus(fw);
      setConnStatus(conn);
      setJob(fw.job);
      if (upd) {
        setSysUpdate(upd);
        setUpdateJob(upd.job);
      }
      if (pins?.pin_map) {
        setPinMap(pins.pin_map);
      }
      if (tInfo) {
        setTermInfo(tInfo);
        setTermCwd((prev) => prev || tInfo.default_cwd);
      }

      const firstPort = conn.ports[0]?.device || fw.ports[0]?.device || "";
      setSelectedPort((prev) =>
        prev && fw.ports.some((p) => p.device === prev) ? prev : firstPort
      );
      setCfgPort((prev) =>
        prev && conn.ports.some((p) => p.device === prev) ? prev : firstPort
      );
      setCfgHost((prev) => prev || conn.lan_ips[0] || "192.168.1.50");
      setCfgMqttPort(conn.mqtt_port || 1883);
    } catch (err) {
      setNotice({ type: "err", text: `Gagal memuat status perangkat: ${(err as Error).message}` });
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
    const id = window.setInterval(() => {
      api.getConnectionsStatus().then(setConnStatus).catch(() => {});
    }, 4000);
    return () => window.clearInterval(id);
  }, [loadAll]);

  // Poll live logs while flashing / probing
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const id = window.setInterval(async () => {
      try {
        const next = await api.getFirmwareJob();
        setJob(next);
        if (next.status !== "running") {
          loadAll();
        }
      } catch {
        // ignore transient poll error
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [job?.status, loadAll]);

  useEffect(() => {
    logEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [job?.logs.length]);

  // Poll OTA GitHub update progress & handle smooth anti-502 systemd restart recovery
  useEffect(() => {
    if (!updateJob || (updateJob.status !== "running" && !restartingWait)) return;
    let sawDown = false;
    let readyTicks = 0;
    const id = window.setInterval(async () => {
      try {
        if (restartingWait) {
          const healthRes = await fetch("/api/health", { cache: "no-store" });
          if (!healthRes.ok) {
            sawDown = true;
            readyTicks = 0;
            return;
          }
          const st = await api.getSystemUpdateStatus();
          setSysUpdate(st);
          setUpdateJob(st.job);
          if (sawDown || st.job.status === "idle") {
            readyTicks += 1;
            if (readyTicks >= 1) {
              window.clearInterval(id);
              window.location.reload();
            }
          }
          return;
        }
        const st = await api.getSystemUpdateStatus();
        setSysUpdate(st);
        setUpdateJob(st.job);
        if (st.job.status === "success" && st.job.will_restart) {
          setRestartingWait(true);
        }
      } catch {
        // Backend is restarting via systemd (transient 502/network error expected for ~2-4s)
        sawDown = true;
        readyTicks = 0;
        setRestartingWait(true);
      }
    }, 1500);
    return () => window.clearInterval(id);
  }, [updateJob?.status, restartingWait]);

  useEffect(() => {
    termEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [termEntries.length]);

  const executeTerminalCmd = async (rawCommand: string) => {
    const cmd = rawCommand.trim();
    if (!cmd || termRunning) return;
    if (cmd === "clear" || cmd === "cls") {
      setTermEntries([]);
      setTermCmd("");
      return;
    }
    setTermRunning(true);
    setTermCmd("");
    setTermHistIdx(-1);
    setTermHistory((prev) => [cmd, ...prev.filter((c) => c !== cmd)].slice(0, 50));

    const promptLabel = `${termInfo?.user || "pi"}@${termInfo?.host || "smartgh"}:${termCwd || "~"}$`;
    try {
      const res = await api.execTerminalCommand({ command: cmd, cwd: termCwd || null, timeout_s: 45 });
      setTermCwd(res.cwd);
      setTermEntries((prev) => [
        ...prev.slice(-80),
        {
          id: Date.now() + Math.random(),
          prompt: promptLabel,
          command: cmd,
          stdout: res.stdout,
          stderr: res.stderr,
          returncode: res.returncode,
          duration_ms: res.duration_ms,
        },
      ]);
    } catch (e) {
      setTermEntries((prev) => [
        ...prev.slice(-80),
        {
          id: Date.now() + Math.random(),
          prompt: promptLabel,
          command: cmd,
          stdout: "",
          stderr: (e as Error).message,
          returncode: 1,
          duration_ms: 0,
        },
      ]);
    } finally {
      setTermRunning(false);
    }
  };

  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    setNotice(null);
    try {
      const res = await api.checkSystemUpdate();
      setSysUpdate(res);
      setUpdateJob(res.job);
      if (res.last_check?.up_to_date) {
        setNotice({
          type: "ok",
          text: `Server sudah menggunakan versi paling baru dari GitHub (commit ${res.last_check.local_commit}).`,
        });
      } else if (res.last_check) {
        setNotice({
          type: "ok",
          text: `Tersedia ${res.last_check.behind_count} pembaruan baru di GitHub (${res.last_check.local_commit} → ${res.last_check.remote_commit}). Klik "Update Server Sekarang" untuk memasang.`,
        });
      }
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleRunSystemUpdate = async () => {
    setNotice(null);
    try {
      const nextJob = await api.runSystemUpdate();
      setUpdateJob(nextJob);
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    }
  };

  // Auto-swap pin helper so all 3 pins in a group always remain unique with zero conflict errors
  const handleSwapPumpPin = (
    key: "pump_nutrient_a" | "pump_nutrient_b" | "pump_ph_down",
    nextPin: 25 | 26 | 33
  ) => {
    setPinMap((prev) => {
      const currentPin = prev[key];
      if (currentPin === nextPin) return prev;
      const updated = { ...prev };
      const keys: ("pump_nutrient_a" | "pump_nutrient_b" | "pump_ph_down")[] = [
        "pump_nutrient_a",
        "pump_nutrient_b",
        "pump_ph_down",
      ];
      for (const k of keys) {
        if (k !== key && prev[k] === nextPin) {
          updated[k] = currentPin;
        }
      }
      updated[key] = nextPin;
      return updated;
    });
  };

  const handleSwapLampPin = (
    key: "lamp_red" | "lamp_yellow" | "lamp_green",
    nextPin: 13 | 19 | 23
  ) => {
    setPinMap((prev) => {
      const currentPin = prev[key];
      if (currentPin === nextPin) return prev;
      const updated = { ...prev };
      const keys: ("lamp_red" | "lamp_yellow" | "lamp_green")[] = [
        "lamp_red",
        "lamp_yellow",
        "lamp_green",
      ];
      for (const k of keys) {
        if (k !== key && prev[k] === nextPin) {
          updated[k] = currentPin;
        }
      }
      updated[key] = nextPin;
      return updated;
    });
  };

  const handleSavePins = async () => {
    setSavingPins(true);
    setNotice(null);
    try {
      const res = await api.saveEsp1Pins(pinMap);
      setPinMap(res.pin_map);
      if (res.ack && res.ack.saved) {
        setNotice({
          type: "ok",
          text: `Mapping pin tersimpan permanen di ESP32 #1 (${res.via})! Lampu akan berkedip berurutan Merah → Kuning → Hijau untuk verifikasi.`,
        });
      } else {
        setNotice({
          type: res.sent ? "ok" : "err",
          text: res.note || "Pengaturan pin dikirim ke ESP32 #1.",
        });
      }
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setSavingPins(false);
    }
  };

  const handleTestLamps = async () => {
    setTestingLamps(true);
    setNotice(null);
    try {
      const res = await api.testEsp1Lamps();
      setNotice({
        type: res.sent ? "ok" : "err",
        text: res.ack
          ? "Tes urutan pilot lamp dijalankan: perhatikan kedipan Merah → Kuning → Hijau pada panel."
          : res.note || "Perintah tes lampu dikirim ke ESP32 #1.",
      });
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setTestingLamps(false);
    }
  };

  const handleConnectUsb = async (port: string) => {
    setBusyPort(port);
    setNotice(null);
    try {
      const res = await api.connectUsbPort(port, 115200);
      setNotice({
        type: "ok",
        text: res.node_id
          ? `Port ${port} berhasil terhubung dan terdeteksi sebagai ${res.node_id.toUpperCase()}!`
          : `Port ${port} terhubung! Menunggu paket identifikasi dari ESP32...`,
      });
      await loadAll();
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    } finally {
      setBusyPort(null);
    }
  };

  const handleDisconnectUsb = async (port: string) => {
    setBusyPort(port);
    setNotice(null);
    try {
      await api.disconnectUsbPort(port);
      setNotice({ type: "ok", text: `Koneksi USB ${port} diputuskan.` });
      await loadAll();
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    } finally {
      setBusyPort(null);
    }
  };

  const handlePushConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setPushingCfg(true);
    setNotice(null);
    try {
      const res = await api.pushEspConfig({
        mode: cfgMode,
        wifi_ssid: cfgSsid,
        wifi_pass: cfgPass,
        mqtt_host: cfgHost,
        mqtt_port: cfgMqttPort,
        port: cfgVia === "usb" ? cfgPort : null,
        target_node: cfgVia === "mqtt" ? cfgNode : null,
      });
      setNotice({
        type: "ok",
        text: res.ack
          ? `Tersimpan permanen di ESP32 (${res.via})! Mode sekarang: ${String(res.ack.mode).toUpperCase()}.`
          : res.note || `Pengaturan dikirim lewat ${res.via}.`,
      });
      await loadAll();
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    } finally {
      setPushingCfg(false);
    }
  };

  const handleProbe = async () => {
    if (!selectedPort) {
      setNotice({ type: "err", text: "Pilih port COM / USB terlebih dahulu." });
      return;
    }
    setNotice(null);
    try {
      const next = await api.probeEsp32Port(selectedPort);
      setJob(next);
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    }
  };

  const handleFlash = async () => {
    if (!selectedPort) {
      setNotice({ type: "err", text: "Pilih port COM / USB terlebih dahulu." });
      return;
    }
    setNotice(null);
    try {
      const next = await api.flashFirmware({
        target: selectedTarget,
        port: selectedPort,
        baud,
        mode: "auto",
      });
      setJob(next);
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    }
  };

  const handleCancel = async () => {
    try {
      const next = await api.cancelFirmwareJob();
      setJob(next);
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    }
  };

  const handleUploadBin = async (
    targetId: "esp32_1_water_dosing" | "esp32_2_pzem_electric",
    file: File | undefined
  ) => {
    if (!file) return;
    setUploading(true);
    setNotice(null);
    try {
      const res = await api.uploadFirmwareBin(targetId, file, uploadOffset);
      setNotice({
        type: "ok",
        text: `File ${res.binary.filename} (${Math.round(res.binary.size_bytes / 1024)} KB, offset ${res.binary.flash_offset}) siap di-flash ke ${targetId}.`,
      });
      await loadAll();
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    } finally {
      setUploading(false);
    }
  };

  const handleClearAllDb = async () => {
    setClearingDb(true);
    setNotice(null);
    try {
      await api.resetDatabase();
      setConfirmClearDb(false);
      setNotice({
        type: "ok",
        text: "Semua data database berhasil dibersihkan (riwayat sensor, listrik, dosing, alarm, tanaman, dan siklus LCA kembali kosong).",
      });
      await loadAll();
      onResetDb?.();
    } catch (e) {
      setNotice({ type: "err", text: `Gagal membersihkan database: ${(e as Error).message}` });
    } finally {
      setClearingDb(false);
    }
  };

  const isRunning = job?.status === "running";

  return (
    <div className="space-y-6">
      {/* Sub-tab Switcher: Koneksi USB & Wi-Fi | Install Firmware */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1 shadow-sm">
          <button
            onClick={() => setSection("connect")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              section === "connect"
                ? "bg-teal-700 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Usb className="h-4 w-4" /> Koneksi Kabel USB & Wi-Fi
          </button>
          <button
            onClick={() => setSection("flash")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              section === "flash"
                ? "bg-teal-700 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Download className="h-4 w-4" /> Install Firmware (.bin)
          </button>
          <button
            onClick={() => setSection("terminal")}
            className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-bold transition ${
              section === "terminal"
                ? "bg-teal-700 text-white"
                : "text-slate-600 hover:bg-slate-100"
            }`}
          >
            <Terminal className="h-4 w-4" /> Terminal Raspberry Pi
          </button>
        </div>

        <button
          onClick={loadAll}
          disabled={scanning || isRunning}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} /> Scan Ulang Port COM
        </button>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-900"
              : "border-red-200 bg-red-50 text-red-800"
          }`}
        >
          {notice.type === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
          )}
          <span>{notice.text}</span>
        </div>
      )}

      {/* ==================== SECTION 1: KONEKSI USB & WI-FI ==================== */}
      {section === "connect" && (
        <div className="space-y-6">
          {/* Panel A: Live USB COM Port Connection */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Usb className="h-4 w-4 text-teal-700" /> Koneksi via Kabel Data USB (Port COM)
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Colok ESP32 #1 dan/atau ESP32 #2 lewat kabel data USB, lalu klik <strong>Hubungkan</strong>. Sistem otomatis mengenali mana ESP32 #1 dan ESP32 #2.
                </p>
              </div>
              <span className="rounded-full bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700">
                Terhubung: {connStatus?.connected_ports.length ?? 0} port
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {!connStatus || connStatus.ports.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                  Belum ada port COM / USB terdeteksi. Colok kabel data ESP32 lalu klik <strong>Scan Ulang Port COM</strong>.
                </div>
              ) : (
                connStatus.ports.map((p) => (
                  <div
                    key={p.device}
                    className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 ${
                      p.connected
                        ? "border-emerald-200 bg-emerald-50/70"
                        : "border-slate-200 bg-slate-50/60"
                    }`}
                  >
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-sm font-bold text-slate-900">
                          {p.device}
                        </span>
                        {p.is_likely_esp32 && (
                          <span className="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-bold text-teal-800">
                            ESP32 / USB-UART
                          </span>
                        )}
                        {p.node_id ? (
                          <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                            {p.node_id}
                          </span>
                        ) : p.connected ? (
                          <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            Menunggu respons ESP32...
                          </span>
                        ) : null}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        {p.description}
                        {p.connected ? ` • Paket diterima: ${p.rx_count}` : ""}
                      </div>
                    </div>

                    {p.connected ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          disabled={busyPort === p.device}
                          onClick={() => handleConnectUsb(p.device)}
                          title="Reset & hubungkan ulang port ini tanpa mereset ESP32"
                          className="inline-flex items-center gap-1.5 rounded-xl border border-teal-600 bg-white px-3 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                        >
                          <RefreshCw className={`h-3.5 w-3.5 ${busyPort === p.device ? "animate-spin" : ""}`} /> Hubungkan Ulang
                        </button>
                        <button
                          disabled={busyPort === p.device}
                          onClick={() => handleDisconnectUsb(p.device)}
                          className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                        >
                          <Unplug className="h-3.5 w-3.5" /> Putuskan
                        </button>
                      </div>
                    ) : (
                      <button
                        disabled={busyPort === p.device}
                        onClick={() => handleConnectUsb(p.device)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50"
                      >
                        <Plug className="h-3.5 w-3.5" /> Hubungkan USB
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Panel B: Wi-Fi & MQTT Server Info + Push Config to ESP32 NVS */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Wifi className="h-4 w-4 text-teal-700" /> Alamat Server Wi-Fi (MQTT)
              </h3>
              <p className="text-xs text-slate-500">
                ESP32 yang memakai mode <strong>Wi-Fi</strong> atau <strong>Auto</strong> mengirim data ke broker MQTT di server ini:
              </p>

              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 text-xs">
                  <span className="text-slate-500">Status Broker MQTT</span>
                  <span
                    className={`font-bold ${
                      connStatus?.mqtt_connected ? "text-emerald-700" : "text-amber-700"
                    }`}
                  >
                    {connStatus?.mqtt_connected ? `AKTIF (Port ${connStatus.mqtt_port})` : "OFFLINE"}
                  </span>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 text-xs">
                  <div className="text-[11px] font-semibold text-slate-500">
                    IP LAN Server (klik untuk isi otomatis):
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {(connStatus?.lan_ips || []).length === 0 ? (
                      <span className="text-slate-400">Tidak terdeteksi</span>
                    ) : (
                      connStatus!.lan_ips.map((ip) => (
                        <button
                          key={ip}
                          type="button"
                          onClick={() => setCfgHost(ip)}
                          className="rounded-lg border border-teal-200 bg-white px-2.5 py-1 font-mono text-xs font-bold text-teal-800 hover:bg-teal-50"
                        >
                          {ip}
                        </button>
                      ))
                    )}
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3">
                <div className="text-[11px] font-bold uppercase text-slate-500">Node Terdeteksi</div>
                <div className="mt-2 space-y-1.5 text-xs">
                  {(connStatus?.devices || []).length === 0 ? (
                    <div className="text-slate-400">Belum ada ESP32 online.</div>
                  ) : (
                    connStatus!.devices.map((d) => (
                      <div
                        key={d.node_id}
                        className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-1.5"
                      >
                        <div>
                          <span className="font-semibold text-slate-800">{d.node_id}</span>
                          {d.firmware && (
                            <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                              v{d.firmware}
                            </span>
                          )}
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                            d.online
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-red-100 text-red-700"
                          }`}
                        >
                          {d.online ? `${d.transport} • ON` : "OFF"}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            {/* Push Wi-Fi / Mode Config Form */}
            <form
              onSubmit={handlePushConfig}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 lg:col-span-2"
            >
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Atur Mode Koneksi (USB / Wi-Fi / Auto) ke ESP32 — Tanpa Compile Ulang
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Pengaturan disimpan permanen di memori flash (NVS) ESP32. Setelah disetel ke <strong>Wi-Fi</strong> atau <strong>Auto</strong>, kabel USB boleh dicabut dan ESP32 langsung kirim data lewat Wi-Fi.
                </p>
              </div>

              {/* Mode Selector */}
              <div className="grid gap-2 sm:grid-cols-3">
                {[
                  { id: "usb", label: "Kabel USB saja", desc: "Paling stabil, Wi-Fi dimatikan" },
                  { id: "wifi", label: "Wi-Fi MQTT saja", desc: "Tanpa kabel data ke server" },
                  { id: "auto", label: "Auto (USB + Wi-Fi)", desc: "Keduanya aktif bersamaan" },
                ].map((m) => (
                  <button
                    type="button"
                    key={m.id}
                    onClick={() => setCfgMode(m.id as "usb" | "wifi" | "auto")}
                    className={`rounded-xl border p-3 text-left transition ${
                      cfgMode === m.id
                        ? "border-teal-600 bg-teal-50 ring-2 ring-teal-200"
                        : "border-slate-200 bg-white hover:bg-slate-50"
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">{m.label}</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">{m.desc}</div>
                  </button>
                ))}
              </div>

              {/* Target delivery: via USB COM port or via MQTT */}
              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <label className="block font-semibold text-slate-600">Kirim Pengaturan Lewat</label>
                  <select
                    value={cfgVia}
                    onChange={(e) => setCfgVia(e.target.value as "usb" | "mqtt")}
                    className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-medium"
                  >
                    <option value="usb">Kabel USB (Port COM)</option>
                    <option value="mqtt">Wi-Fi MQTT (Node sudah online)</option>
                  </select>
                </div>

                {cfgVia === "usb" ? (
                  <div>
                    <label className="block font-semibold text-slate-600">Pilih Port COM ESP32</label>
                    <select
                      value={cfgPort}
                      onChange={(e) => setCfgPort(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-medium"
                    >
                      {!connStatus || connStatus.ports.length === 0 ? (
                        <option value="">Tidak ada port COM terdeteksi</option>
                      ) : (
                        connStatus.ports.map((p) => (
                          <option key={p.device} value={p.device}>
                            {p.device} — {p.node_id ? p.node_id.toUpperCase() : p.description}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-600">Pilih Node Target</label>
                    <select
                      value={cfgNode}
                      onChange={(e) => setCfgNode(e.target.value as "esp32_1" | "esp32_2")}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-medium"
                    >
                      <option value="esp32_1">ESP32 #1 (Kualitas Air & Dosing)</option>
                      <option value="esp32_2">ESP32 #2 (Listrik AC PZEM)</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Wi-Fi & MQTT fields (shown when wifi or auto) */}
              {cfgMode !== "usb" && (
                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-600">Nama Wi-Fi (SSID) 2.4 GHz</label>
                    <input
                      required
                      type="text"
                      placeholder="Contoh: WiFi_Greenhouse"
                      value={cfgSsid}
                      onChange={(e) => setCfgSsid(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600">Password Wi-Fi</label>
                    <input
                      type="password"
                      placeholder="Password Wi-Fi"
                      value={cfgPass}
                      onChange={(e) => setCfgPass(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600">IP Server MQTT (Laptop / Pi 5)</label>
                    <input
                      required
                      type="text"
                      placeholder="192.168.1.50"
                      value={cfgHost}
                      onChange={(e) => setCfgHost(e.target.value)}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600">Port MQTT</label>
                    <input
                      required
                      type="number"
                      value={cfgMqttPort}
                      onChange={(e) => setCfgMqttPort(Number(e.target.value))}
                      className="mt-1 w-full rounded-xl border border-slate-200 px-3 py-2 font-mono"
                    />
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={pushingCfg || (cfgVia === "usb" && !cfgPort)}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:bg-slate-300"
                >
                  <Send className="h-4 w-4" />
                  {pushingCfg ? "Mengirim..." : "Kirim & Simpan ke ESP32"}
                </button>
              </div>
            </form>
          </div>

          {/* Panel C: Tukar Pin GPIO Pompa Dosing & Pilot Lamp (Tanpa Solder Ulang) */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Cpu className="h-4 w-4 text-teal-700" /> Tukar Pin Pompa Dosing &amp; Lampu Pilot (Tanpa Solder Ulang)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Jika kabel pompa atau warna lampu pilot terbalik setelah disolder, cukup tukar pinnya di sini. Pengaturan disimpan permanen di memori ESP32 #1 (tidak hilang saat listrik mati).
                </p>
              </div>
              <button
                type="button"
                disabled={savingPins || testingLamps}
                onClick={() => setPinMap(DEFAULT_PIN_MAP)}
                className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Reset Bawaan
              </button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              {/* 3 Pompa Dosing */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Mapping 3 Pompa Dosing (GPIO 25 / 26 / 33)
                </div>
                {(
                  [
                    { key: "pump_nutrient_a", label: "Pompa Nutrisi A", hint: "Bawaan: GPIO 25" },
                    { key: "pump_nutrient_b", label: "Pompa Nutrisi B", hint: "Bawaan: GPIO 26" },
                    { key: "pump_ph_down", label: "Pompa pH Down", hint: "Bawaan: GPIO 33" },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 border border-slate-200/80"
                  >
                    <div>
                      <div className="text-xs font-bold text-slate-800">{item.label}</div>
                      <div className="text-[11px] text-slate-400">{item.hint}</div>
                    </div>
                    <select
                      value={pinMap[item.key]}
                      onChange={(e) =>
                        handleSwapPumpPin(item.key, Number(e.target.value) as 25 | 26 | 33)
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-bold text-slate-800"
                    >
                      <option value={25}>GPIO 25</option>
                      <option value={26}>GPIO 26</option>
                      <option value={33}>GPIO 33</option>
                    </select>
                  </div>
                ))}
              </div>

              {/* 3 Pilot Lamp */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="text-xs font-bold uppercase tracking-wide text-slate-600">
                  Mapping 3 Lampu Pilot (GPIO 13 / 19 / 23)
                </div>
                {(
                  [
                    {
                      key: "lamp_red",
                      label: "Lampu Merah (Indikator pH Down)",
                      dot: "bg-red-500",
                      hint: "Bawaan: GPIO 13",
                    },
                    {
                      key: "lamp_yellow",
                      label: "Lampu Kuning (Indikator Nutrisi A)",
                      dot: "bg-amber-400",
                      hint: "Bawaan: GPIO 19",
                    },
                    {
                      key: "lamp_green",
                      label: "Lampu Hijau (Indikator Nutrisi B)",
                      dot: "bg-emerald-500",
                      hint: "Bawaan: GPIO 23",
                    },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex items-center justify-between gap-3 rounded-xl bg-white px-3 py-2 border border-slate-200/80"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className={`h-3 w-3 shrink-0 rounded-full ${item.dot} ring-2 ring-slate-200`} />
                      <div>
                        <div className="text-xs font-bold text-slate-800">{item.label}</div>
                        <div className="text-[11px] text-slate-400">{item.hint}</div>
                      </div>
                    </div>
                    <select
                      value={pinMap[item.key]}
                      onChange={(e) =>
                        handleSwapLampPin(item.key, Number(e.target.value) as 13 | 19 | 23)
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs font-bold text-slate-800"
                    >
                      <option value={13}>GPIO 13</option>
                      <option value={19}>GPIO 19</option>
                      <option value={23}>GPIO 23</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={savingPins || testingLamps}
                onClick={handleTestLamps}
                className="inline-flex items-center gap-1.5 rounded-xl border border-teal-600 bg-teal-50 px-4 py-2.5 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-50"
              >
                {testingLamps ? "Mengetes..." : "Tes Urutan Lampu (M → K → H)"}
              </button>
              <button
                type="button"
                disabled={savingPins || testingLamps}
                onClick={handleSavePins}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-800 disabled:bg-slate-300"
              >
                <Send className="h-4 w-4" />
                {savingPins ? "Menyimpan..." : "Simpan & Terapkan ke ESP32 #1"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== SECTION 2: INSTALL FIRMWARE (.BIN) ==================== */}
      {section === "flash" && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-base font-bold text-slate-900">
                  <Cpu className="h-5 w-5 text-teal-700" /> Installer Firmware ESP32 via Port COM
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Pilih Port COM, pilih ESP32 #1 atau #2, lalu klik Install. Jika port sedang terhubung di live monitor, sistem otomatis melepasnya dulu sebelum flashing.
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <ToolBadge label="esptool" ok={Boolean(status?.tools.esptool_available)} />
                <ToolBadge label="arduino-cli" ok={Boolean(status?.tools.arduino_cli_available)} />
                <ToolBadge label="PlatformIO" ok={Boolean(status?.tools.pio_available)} />
              </div>
            </div>
          </div>

          {/* Step 1: Select COM Port */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800">
              <Usb className="h-4 w-4 text-teal-600" /> 1. Pilih Port COM / USB ESP32
            </h3>
            <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
              <select
                value={selectedPort}
                onChange={(e) => setSelectedPort(e.target.value)}
                disabled={isRunning}
                className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900"
              >
                {!status || status.ports.length === 0 ? (
                  <option value="">Tidak ada port COM / USB terdeteksi</option>
                ) : (
                  status.ports.map((p) => (
                    <option key={p.device} value={p.device}>
                      {p.device} — {p.description} {p.is_likely_esp32 ? "★ (ESP32/USB-UART)" : ""}
                    </option>
                  ))
                )}
              </select>

              <button
                onClick={handleProbe}
                disabled={!selectedPort || isRunning || !status?.tools.esptool_available}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-teal-600 bg-teal-50 px-4 py-2.5 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-50"
              >
                <Cpu className="h-4 w-4" /> Cek Chip ESP32
              </button>
            </div>
          </div>

          {/* Step 2: Select Target Firmware */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-sm font-bold text-slate-800">2. Pilih Target Firmware</h3>
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span>Offset upload kustom:</span>
                <select
                  value={uploadOffset}
                  onChange={(e) => setUploadOffset(e.target.value as "0x0" | "0x10000")}
                  className="rounded-lg border border-slate-200 px-2 py-1 text-xs font-semibold"
                >
                  <option value="0x0">0x0 (Merged .bin)</option>
                  <option value="0x10000">0x10000 (App .bin)</option>
                </select>
              </div>
            </div>

            <div className="mt-4 grid gap-4 md:grid-cols-2">
              {(status?.targets || []).map((t) => {
                const active = selectedTarget === t.id;
                return (
                  <div
                    key={t.id}
                    onClick={() => setSelectedTarget(t.id)}
                    className={`cursor-pointer rounded-2xl border p-4 transition ${
                      active
                        ? "border-teal-600 bg-teal-50/60 ring-2 ring-teal-200"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900">{t.name}</div>
                        <div className="text-[11px] text-slate-500">{t.board}</div>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          t.binary
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {t.binary ? "BIN SIAP" : "BELUM ADA .BIN"}
                      </span>
                    </div>
                    <p className="mt-2 text-xs text-slate-600">{t.description}</p>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                      <div className="text-[11px] text-slate-500">
                        {t.binary
                          ? `${t.binary.filename} • ${Math.round(t.binary.size_bytes / 1024)} KB • offset ${t.binary.flash_offset}`
                          : "Belum ada file .bin"}
                      </div>
                      <label
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Upload className="h-3.5 w-3.5 text-teal-700" />
                        {uploading ? "Mengunggah..." : "Ganti .bin"}
                        <input
                          type="file"
                          accept=".bin"
                          disabled={uploading || isRunning}
                          className="hidden"
                          onChange={(e) => handleUploadBin(t.id, e.target.files?.[0])}
                        />
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Step 3: Flash + Progress + Console */}
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-sm font-bold text-slate-800">3. Jalankan Instalasi</h3>
                <select
                  value={baud}
                  onChange={(e) => setBaud(Number(e.target.value) as 115200 | 460800)}
                  disabled={isRunning}
                  className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700"
                >
                  <option value={460800}>Baud 460800 (Cepat)</option>
                  <option value={115200}>Baud 115200 (Stabil)</option>
                </select>
              </div>
              <div className="flex gap-2">
                {isRunning && (
                  <button
                    onClick={handleCancel}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-red-700"
                  >
                    <Square className="h-4 w-4" /> Batalkan
                  </button>
                )}
                <button
                  onClick={handleFlash}
                  disabled={!selectedPort || isRunning}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:bg-slate-300"
                >
                  <Download className="h-4 w-4" />
                  {isRunning ? "Sedang Menginstall..." : "Install Firmware ke ESP32"}
                </button>
              </div>
            </div>

            {job && job.status !== "idle" && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="flex items-center gap-1.5">
                    {job.status === "success" && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                    {job.status === "error" && <XCircle className="h-4 w-4 text-red-600" />}
                    Status: <span className="uppercase">{job.status} {job.port ? `(${job.port})` : ""}</span>
                  </span>
                  <span>{job.progress}%</span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${
                      job.status === "error"
                        ? "bg-red-500"
                        : job.status === "success"
                        ? "bg-emerald-500"
                        : "bg-teal-600"
                    }`}
                    style={{ width: `${job.progress}%` }}
                  />
                </div>
                {job.error && <p className="text-xs font-medium text-red-700">{job.error}</p>}
              </div>
            )}

            <div>
              <div className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <Terminal className="h-3.5 w-3.5" /> Log Output Flasher
              </div>
              <div className="h-56 overflow-y-auto rounded-xl bg-slate-950 p-3.5 font-mono text-[11px] leading-relaxed text-emerald-300">
                {!job || job.logs.length === 0 ? (
                  <div className="text-slate-500">
                    Siap. Pilih port COM dan klik &quot;Cek Chip ESP32&quot; atau &quot;Install Firmware ke ESP32&quot;.
                  </div>
                ) : (
                  job.logs.map((line, i) => (
                    <div key={i} className="whitespace-pre-wrap break-all">
                      {line}
                    </div>
                  ))
                )}
                <div ref={logEndRef} />
              </div>
            </div>
          </div>
        </div>
      )}
      {/* ==================== SECTION 3: TERMINAL RASPBERRY PI (TANPA PASSWORD SSH) ==================== */}
      {section === "terminal" && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Terminal className="h-4 w-4 text-teal-700" /> Terminal Server ({termInfo?.user || "pi"}@{termInfo?.host || "smartgh"})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Jalankan perintah langsung di Raspberry Pi tanpa SSH dan tanpa password tambahan (hanya aktif saat sudah login dashboard).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setTermEntries([])}
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50"
            >
              Bersihkan Layar
            </button>
          </div>

          {/* Quick-action preset commands */}
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {(termInfo?.is_linux
              ? [
                  { label: "Status Service", cmd: "sudo systemctl status smart-greenhouse-backend --no-pager -l | head -n 20" },
                  { label: "Log Backend (30 baris)", cmd: "sudo journalctl -u smart-greenhouse-backend -n 30 --no-pager" },
                  { label: "Cek Port USB", cmd: "ls -la /dev/ttyUSB* /dev/ttyACM* 2>/dev/null || echo 'Tidak ada USB serial'" },
                  { label: "Suhu CPU & RAM", cmd: "vcgencmd measure_temp 2>/dev/null; free -h; df -h /" },
                  { label: "Cek IP & Wi-Fi", cmd: "hostname -I; iwconfig 2>/dev/null | head -n 6" },
                  { label: "Cek Git Commit", cmd: "git log --oneline -n 5" },
                  { label: "Restart Backend", cmd: "sudo systemctl restart --no-block smart-greenhouse-backend && echo 'Restart dijadwalkan...'" },
                ]
              : [
                  { label: "Cek Git Commit", cmd: "git log --oneline -n 5" },
                  { label: "Cek Status Git", cmd: "git status --short" },
                  { label: "Cek IP", cmd: "ipconfig" },
                ]
            ).map((preset) => (
              <button
                key={preset.label}
                type="button"
                disabled={termRunning}
                onClick={() => executeTerminalCmd(preset.cmd)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700 hover:border-teal-400 hover:bg-teal-50 hover:text-teal-800 disabled:opacity-50"
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Terminal console output */}
          <div className="h-80 overflow-y-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
            {termEntries.length === 0 ? (
              <div className="text-slate-400">
                Siap. Ketik perintah Linux di bawah (misal <code>ls -la</code>, <code>git status</code>, <code>htop</code>/<code>free -h</code>) atau klik tombol cepat di atas.
              </div>
            ) : (
              termEntries.map((entry) => (
                <div key={entry.id} className="mb-3">
                  <div className="flex flex-wrap items-center gap-1.5 text-emerald-400">
                    <span className="font-bold">{entry.prompt}</span>
                    <span className="text-white">{entry.command}</span>
                    <span className="ml-auto text-[10px] text-slate-500">
                      exit {entry.returncode} • {entry.duration_ms} ms
                    </span>
                  </div>
                  {entry.stdout && (
                    <pre className="mt-1 whitespace-pre-wrap break-words text-slate-200">
                      {entry.stdout}
                    </pre>
                  )}
                  {entry.stderr && (
                    <pre className="mt-1 whitespace-pre-wrap break-words text-amber-300">
                      {entry.stderr}
                    </pre>
                  )}
                </div>
              ))
            )}
            <div ref={termEndRef} />
          </div>

          {/* Command input line */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeTerminalCmd(termCmd);
            }}
            className="flex items-center gap-2"
          >
            <div className="flex flex-1 items-center gap-2 rounded-xl border border-slate-300 bg-slate-950 px-3 py-2 font-mono text-xs text-white">
              <span className="shrink-0 font-bold text-emerald-400">
                {termInfo?.user || "pi"}@{termInfo?.host || "smartgh"}$
              </span>
              <input
                type="text"
                value={termCmd}
                disabled={termRunning}
                placeholder="Ketik perintah lalu tekan Enter (Panah Atas/Bawah untuk riwayat)..."
                onChange={(e) => setTermCmd(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowUp" && termHistory.length > 0) {
                    e.preventDefault();
                    const nextIdx = Math.min(termHistIdx + 1, termHistory.length - 1);
                    setTermHistIdx(nextIdx);
                    setTermCmd(termHistory[nextIdx]);
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    const nextIdx = termHistIdx - 1;
                    if (nextIdx < 0) {
                      setTermHistIdx(-1);
                      setTermCmd("");
                    } else {
                      setTermHistIdx(nextIdx);
                      setTermCmd(termHistory[nextIdx]);
                    }
                  }
                }}
                className="w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={termRunning || !termCmd.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:bg-slate-300"
            >
              <Send className="h-3.5 w-3.5" /> {termRunning ? "Menjalankan..." : "Jalankan"}
            </button>
          </form>
        </div>
      )}

      {/* ==================== UPDATE SERVER DARI GITHUB (OTA TANPA SSH/LAYAR) ==================== */}
      <div className="rounded-2xl border border-teal-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Download className="h-4 w-4 text-teal-700" /> Update Server dari GitHub (Tanpa Layar / SSH)
            </h3>
            <p className="mt-1 text-xs text-slate-500">
              Menarik kode &amp; file firmware <code>.bin</code> terbaru dari GitHub, membangun ulang tampilan web, lalu merestart service Raspberry Pi otomatis. Data database tetap aman.
            </p>
            {sysUpdate?.version?.commit && (
              <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-mono font-bold text-slate-800">
                  Versi aktif: {sysUpdate.version.commit} ({sysUpdate.version.branch || "main"})
                </span>
                {sysUpdate.version.subject && (
                  <span className="text-slate-500">{sysUpdate.version.subject}</span>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={checkingUpdate || updateJob?.status === "running" || restartingWait}
              onClick={handleCheckUpdate}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
              {checkingUpdate ? "Mengecek..." : "Cek Pembaruan"}
            </button>
            <button
              type="button"
              disabled={updateJob?.status === "running" || restartingWait}
              onClick={handleRunSystemUpdate}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-800 disabled:bg-slate-300"
            >
              <Download className="h-4 w-4" />
              {restartingWait
                ? "Merestart Server..."
                : updateJob?.status === "running"
                ? "Sedang Mengupdate..."
                : "Update Server Sekarang"}
            </button>
          </div>
        </div>

        {sysUpdate?.last_check && sysUpdate.last_check.pending_commits.length > 0 && (
          <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs">
            <div className="font-bold text-teal-900">
              Pembaruan tersedia di GitHub ({sysUpdate.last_check.behind_count} commit):
            </div>
            <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-teal-800">
              {sysUpdate.last_check.pending_commits.map((c, idx) => (
                <li key={idx}>• {c}</li>
              ))}
            </ul>
          </div>
        )}

        {updateJob && updateJob.status !== "idle" && (
          <div className="space-y-2 border-t border-slate-100 pt-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="text-slate-800">
                {restartingWait
                  ? "Merestart service Raspberry Pi... halaman akan dimuat ulang otomatis."
                  : updateJob.step || updateJob.status.toUpperCase()}
              </span>
              <span>{updateJob.progress}%</span>
            </div>
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  updateJob.status === "error"
                    ? "bg-red-500"
                    : updateJob.status === "success"
                    ? "bg-emerald-500"
                    : "bg-teal-600"
                }`}
                style={{ width: `${updateJob.progress}%` }}
              />
            </div>
            {updateJob.error && (
              <p className="text-xs font-medium text-red-700">{updateJob.error}</p>
            )}
            {updateJob.logs.length > 0 && (
              <div className="max-h-44 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
                {updateJob.logs.map((ln, idx) => (
                  <div key={idx} className="whitespace-pre-wrap break-all">
                    {ln}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================== ZONA PEMELIHARAAN: BERSIHKAN DATABASE ==================== */}
      <div className="rounded-2xl border border-red-200 bg-red-50/60 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-sm font-bold text-red-900">
              <Trash2 className="h-4 w-4 text-red-600" /> Bersihkan Semua Database
            </h3>
            <p className="mt-1 text-xs text-red-800/85">
              Menghapus seluruh riwayat sensor, listrik, log dosing, alarm, tanaman, catatan pengamatan, dan siklus LCA untuk memulai ulang dari bersih.
            </p>
          </div>
          {!confirmClearDb ? (
            <button
              type="button"
              disabled={clearingDb}
              onClick={() => setConfirmClearDb(true)}
              className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-red-700 disabled:opacity-50"
            >
              <Trash2 className="h-4 w-4" /> Bersihkan Semua DB
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-red-900">Yakin hapus semua data?</span>
              <button
                type="button"
                disabled={clearingDb}
                onClick={handleClearAllDb}
                className="rounded-xl bg-red-700 px-4 py-2 text-xs font-bold text-white hover:bg-red-800 disabled:opacity-50"
              >
                {clearingDb ? "Membersihkan..." : "Ya, Hapus Semua"}
              </button>
              <button
                type="button"
                disabled={clearingDb}
                onClick={() => setConfirmClearDb(false)}
                className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Batal
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function ToolBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold ${
        ok ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
      }`}
    >
      {ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
      {label}
    </span>
  );
}
