import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Plug,
  Radio,
  RefreshCw,
  Send,
  Settings,
  Square,
  Terminal,
  Trash2,
  Unplug,
  Upload,
  Usb,
  Volume2,
  Wifi,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import type {
  BuzzerConfig,
  BuzzerMelodyOption,
  ConnectionStatusResponse,
  Esp1PinMap,
  FirmwareJob,
  FirmwareStatusResponse,
  PiWifiNetwork,
  PiWifiStatusResponse,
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
  const [section, setSection] = useState<"connect" | "flash" | "terminal" | "system">("connect");
  const [confirmClearDb, setConfirmClearDb] = useState(false);
  const [clearingDb, setClearingDb] = useState(false);
  const [showEspWifiForm, setShowEspWifiForm] = useState(false);

  // Raspberry Pi Wi-Fi & Auto-Hotspot state
  const [piWifi, setPiWifi] = useState<PiWifiStatusResponse | null>(null);
  const [wifiNetworks, setWifiNetworks] = useState<PiWifiNetwork[]>([]);
  const [scanningWifi, setScanningWifi] = useState(false);
  const [wifiSsidInput, setWifiSsidInput] = useState("");
  const [wifiPassInput, setWifiPassInput] = useState("");
  const [connectingWifi, setConnectingWifi] = useState(false);
  const [togglingHotspot, setTogglingHotspot] = useState(false);

  // OTA GitHub update state
  const [sysUpdate, setSysUpdate] = useState<SystemUpdateStatusResponse | null>(null);
  const [updateJob, setUpdateJob] = useState<SystemUpdateJob | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [restartingWait, setRestartingWait] = useState(false);

  // ESP32 #1 GPIO Pin Map state
  const [pinMap, setPinMap] = useState<Esp1PinMap>(DEFAULT_PIN_MAP);
  const [savingPins, setSavingPins] = useState(false);
  const [testingLamps, setTestingLamps] = useState(false);

  // ESP32 #1 Buzzer & Startup Melody state
  const [buzzerCfg, setBuzzerCfg] = useState<BuzzerConfig>({
    startup_melody: "nokia",
    alarm_buzzer_enabled: true,
    dosing_done_beep: true,
  });
  const [melodyOptions, setMelodyOptions] = useState<BuzzerMelodyOption[]>([
    { id: "nokia", label: "Nokia Klasik", desc: "Nada dering Nokia (default) + lampu Merah–Kuning–Hijau" },
    { id: "mario", label: "Super Mario", desc: "Intro Super Mario ceria + pilot lamp menari mengikuti irama" },
    { id: "chime", label: "Smart Chime Modern", desc: "Arpeggio kristal modern + gelombang lampu Hijau–Kuning–Merah" },
    { id: "silent", label: "Senyap (Tanpa Suara)", desc: "Hanya cek lampu indikator tanpa bunyi saat boot" },
  ]);
  const [savingBuzzer, setSavingBuzzer] = useState(false);
  const [testingBuzzer, setTestingBuzzer] = useState<string | null>(null);

  // Built-in Web Terminal Raspberry Pi state
  const [termInfo, setTermInfo] = useState<TerminalInfoResponse | null>(null);
  const [termCwd, setTermCwd] = useState<string>("");
  const [termCmd, setTermCmd] = useState<string>("");
  const [termRunning, setTermRunning] = useState(false);
  const [termEntries, setTermEntries] = useState<TerminalEntry[]>([]);
  const [termHistory, setTermHistory] = useState<string[]>([]);
  const [termHistIdx, setTermHistIdx] = useState<number>(-1);
  const termEndRef = useRef<HTMLDivElement | null>(null);

  // USB Serial & Firmware Flasher state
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

  // Optional ESP32 Wi-Fi/MQTT push form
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
      const [fw, conn, upd, pins, buzz, tInfo, wInfo] = await Promise.all([
        api.getFirmwareStatus(),
        api.getConnectionsStatus(),
        api.getSystemUpdateStatus().catch(() => null),
        api.getEsp1Pins().catch(() => null),
        api.getEsp1Buzzer().catch(() => null),
        api.getTerminalInfo().catch(() => null),
        api.getPiWifiStatus().catch(() => null),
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
      if (buzz?.config) {
        setBuzzerCfg(buzz.config);
        if (buzz.melodies?.length) setMelodyOptions(buzz.melodies);
      }
      if (tInfo) {
        setTermInfo(tInfo);
        setTermCwd((prev) => prev || tInfo.default_cwd);
      }
      if (wInfo) {
        setPiWifi(wInfo);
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

  // ---------- Raspberry Pi Wi-Fi & Hotspot Handlers ----------
  const handleScanWifi = async () => {
    setScanningWifi(true);
    setNotice(null);
    try {
      const res = await api.scanPiWifi();
      setWifiNetworks(res.networks);
      if (res.networks.length === 0) {
        setNotice({ type: "err", text: "Belum ada jaringan Wi-Fi terdeteksi di sekitar Raspberry Pi." });
      }
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setScanningWifi(false);
    }
  };

  const handleConnectPiWifi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!wifiSsidInput.trim()) return;
    setConnectingWifi(true);
    setNotice(null);
    try {
      const res = await api.connectPiWifi(wifiSsidInput.trim(), wifiPassInput);
      setPiWifi(res.status);
      setWifiPassInput("");
      setNotice({
        type: "ok",
        text: `Raspberry Pi berhasil terhubung ke Wi-Fi "${res.ssid}" (IP: ${res.status.ip_address || "-"}).`,
      });
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    } finally {
      setConnectingWifi(false);
    }
  };

  const handleToggleHotspot = async (enable: boolean) => {
    setTogglingHotspot(true);
    setNotice(null);
    try {
      const res = await api.togglePiHotspot(enable);
      setPiWifi(res.status);
      setNotice({
        type: "ok",
        text: enable
          ? `Mode Hotspot "${res.status.hotspot_ssid}" aktif! Sambungkan HP/laptop ke Wi-Fi "${res.status.hotspot_ssid}" lalu buka https://smartgh.web.id.`
          : "Mode Hotspot dimatikan — Raspberry Pi kembali menyambung ke Wi-Fi tersimpan.",
      });
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    } finally {
      setTogglingHotspot(false);
    }
  };

  const handleForgetWifi = async (name: string) => {
    setNotice(null);
    try {
      const res = await api.forgetPiWifi(name);
      setPiWifi(res.status);
      setNotice({ type: "ok", text: `Wi-Fi "${name}" dihapus dari daftar tersimpan.` });
    } catch (err) {
      setNotice({ type: "err", text: (err as Error).message });
    }
  };

  // ---------- Terminal Handler ----------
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

  // ---------- System Update Handlers ----------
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
          text: `Server sudah menggunakan versi paling baru (commit ${res.last_check.local_commit}).`,
        });
      } else if (res.last_check) {
        setNotice({
          type: "ok",
          text: `Tersedia ${res.last_check.behind_count} pembaruan baru di GitHub (${res.last_check.local_commit} → ${res.last_check.remote_commit}).`,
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

  // ---------- Pin Swap Handlers ----------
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
          text: `Mapping pin tersimpan permanen di ESP32 #1 (${res.via})! Lampu akan berkedip berurutan Merah → Kuning → Hijau.`,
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
          ? "Tes urutan lampu dijalankan: perhatikan kedipan Merah → Kuning → Hijau pada panel."
          : res.note || "Perintah tes lampu dikirim ke ESP32 #1.",
      });
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setTestingLamps(false);
    }
  };

  const handleTestBuzzerMelody = async (melodyId: BuzzerConfig["startup_melody"]) => {
    setTestingBuzzer(melodyId);
    setNotice(null);
    try {
      const res = await api.testEsp1Buzzer({ startup_melody: melodyId });
      setNotice({
        type: res.sent ? "ok" : "err",
        text: res.sent
          ? `Tes nada "${melodyId}" dikirim ke ESP32 #1 (${res.via}). Dengarkan buzzer & lihat nyala lampu! (Belum disimpan)`
          : "ESP32 #1 sedang tidak terhubung — tidak bisa memutar tes nada.",
      });
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setTestingBuzzer(null);
    }
  };

  const handleTestBuzzerPattern = async (
    pattern: "hotspot_on" | "alarm_flow" | "alarm_ph" | "dosing_done"
  ) => {
    setTestingBuzzer(pattern);
    setNotice(null);
    try {
      const res = await api.testEsp1Buzzer({ pattern });
      setNotice({
        type: res.sent ? "ok" : "err",
        text: res.sent
          ? `Tes suara dikirim ke ESP32 #1 (${res.via}).`
          : "ESP32 #1 sedang tidak terhubung.",
      });
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setTestingBuzzer(null);
    }
  };

  const handleSaveBuzzer = async () => {
    setSavingBuzzer(true);
    setNotice(null);
    try {
      const res = await api.saveEsp1Buzzer(buzzerCfg);
      setBuzzerCfg(res.config);
      setNotice({
        type: res.sent ? "ok" : "err",
        text: res.sent
          ? `Pengaturan buzzer & nada startup (${res.config.startup_melody}) tersimpan permanen di ESP32 #1 (${res.via}).`
          : "Tersimpan di server, tetapi ESP32 #1 belum terhubung. Sambungkan ESP32 #1 lalu klik Simpan lagi.",
      });
    } catch (e) {
      setNotice({ type: "err", text: (e as Error).message });
    } finally {
      setSavingBuzzer(false);
    }
  };

  // ---------- USB & Firmware Handlers ----------
  const handleConnectUsb = async (port: string) => {
    setBusyPort(port);
    setNotice(null);
    try {
      const res = await api.connectUsbPort(port, 115200);
      setNotice({
        type: "ok",
        text: res.node_id
          ? `Port ${port} terhubung sebagai ${res.node_id.toUpperCase()}!`
          : `Port ${port} terhubung! Menunggu respons ESP32...`,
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
      setNotice({ type: "err", text: "Pilih port USB terlebih dahulu." });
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
      setNotice({ type: "err", text: "Pilih port USB terlebih dahulu." });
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
        text: `File ${res.binary.filename} (${Math.round(res.binary.size_bytes / 1024)} KB) siap di-flash.`,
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
        text: "Semua data database berhasil dibersihkan.",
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

  // Map setiap port USB ke identitas ESP32 #1 / ESP32 #2 agar tidak pernah terbalik saat flash
  const portNodeMap: Record<string, string | null> = {};
  for (const p of connStatus?.ports || []) {
    portNodeMap[p.device] = p.node_id ?? null;
  }
  const esp1Port = Object.entries(portNodeMap).find(([, n]) => n === "esp32_1")?.[0] || null;
  const esp2Port = Object.entries(portNodeMap).find(([, n]) => n === "esp32_2")?.[0] || null;
  const expectedNodeForTarget = selectedTarget === "esp32_1_water_dosing" ? "esp32_1" : "esp32_2";
  const selectedPortNode = selectedPort ? portNodeMap[selectedPort] || null : null;
  const isPortMismatched = Boolean(selectedPortNode && selectedPortNode !== expectedNodeForTarget);
  const matchedPortForTarget = expectedNodeForTarget === "esp32_1" ? esp1Port : esp2Port;

  const formatNodeTag = (nodeId: string | null | undefined) => {
    if (nodeId === "esp32_1") return "ESP32 #1 (Air & Dosing)";
    if (nodeId === "esp32_2") return "ESP32 #2 (Listrik AC)";
    return "Belum dikenali";
  };

  const handleSelectTarget = (targetId: "esp32_1_water_dosing" | "esp32_2_pzem_electric") => {
    setSelectedTarget(targetId);
    const autoPort = targetId === "esp32_1_water_dosing" ? esp1Port : esp2Port;
    if (autoPort) {
      setSelectedPort(autoPort);
    }
  };

  const SUB_TABS = [
    { id: "connect", label: "Wi-Fi & USB", icon: Wifi },
    { id: "flash", label: "Pin & Firmware", icon: Cpu },
    { id: "terminal", label: "Terminal Pi", icon: Terminal },
    { id: "system", label: "Sistem & Update", icon: Settings },
  ] as const;

  return (
    <div className="min-w-0 max-w-full space-y-4 sm:space-y-5">
      {/* 4 Clean Sub-Tabs (2x2 grid on mobile, single row on desktop) */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="grid w-full grid-cols-2 gap-1.5 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-sm sm:inline-flex sm:w-auto">
          {SUB_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setSection(id)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold transition sm:px-3.5 ${
                section === id
                  ? "bg-pine text-white shadow-sm"
                  : "text-slate-600 hover:bg-slate-100"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{label}</span>
            </button>
          ))}
        </div>

        <button
          onClick={loadAll}
          disabled={scanning || isRunning}
          className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:w-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} /> Refresh Status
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

      {/* ==================== TAB 1: WI-FI RASPBERRY PI & KONEKSI USB ==================== */}
      {section === "connect" && (
        <div className="min-w-0 space-y-5">
          {/* Card 1: Wi-Fi & Hotspot */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Wifi className="h-4 w-4 text-teal-700" /> Wi-Fi &amp; Hotspot
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Atur jaringan Wi-Fi atau gunakan Hotspot <strong>{piWifi?.hotspot_ssid || "SmartGreenhouse"}</strong> saat offline.
                </p>
              </div>
              <span
                className={`rounded-full px-3 py-1 text-xs font-bold ${
                  piWifi?.mode === "wifi"
                    ? "bg-emerald-100 text-emerald-800"
                    : piWifi?.mode === "hotspot"
                    ? "bg-amber-100 text-amber-900"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {piWifi?.mode === "wifi"
                  ? `Wi-Fi: ${piWifi.current_ssid || "Terhubung"}`
                  : piWifi?.mode === "hotspot"
                  ? `Hotspot: ${piWifi.hotspot_ssid}`
                  : piWifi?.available
                  ? "Belum Tersambung"
                  : "Tidak Tersedia"}
              </span>
            </div>

            {piWifi && !piWifi.available ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-500">
                {piWifi.note}
              </div>
            ) : (
              <div className="grid gap-4 lg:grid-cols-2">
                {/* Left: Scan & Connect New Wi-Fi */}
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-800">Sambungkan ke Wi-Fi Baru</span>
                    <button
                      type="button"
                      disabled={scanningWifi || connectingWifi}
                      onClick={handleScanWifi}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600 bg-white px-3 py-1.5 text-[11px] font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${scanningWifi ? "animate-spin" : ""}`} />
                      {scanningWifi ? "Memindai..." : "Scan Wi-Fi"}
                    </button>
                  </div>

                  {wifiNetworks.length > 0 && (
                    <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                      {wifiNetworks.map((net) => (
                        <button
                          key={net.ssid}
                          type="button"
                          onClick={() => setWifiSsidInput(net.ssid)}
                          className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs transition ${
                            wifiSsidInput === net.ssid
                              ? "border-teal-600 bg-teal-50 font-bold text-teal-900"
                              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                          }`}
                        >
                          <span className="truncate">
                            {net.ssid} {net.in_use ? "✓" : ""}
                          </span>
                          <span className="ml-2 shrink-0 text-[11px] text-slate-400">
                            {net.signal}% • {net.security}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <form onSubmit={handleConnectPiWifi} className="space-y-2.5 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-600">Nama Wi-Fi (SSID)</label>
                      <input
                        required
                        type="text"
                        placeholder="Klik hasil scan atau ketik nama Wi-Fi"
                        value={wifiSsidInput}
                        onChange={(e) => setWifiSsidInput(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600">Password Wi-Fi</label>
                      <input
                        type="password"
                        placeholder="Kosongkan jika Wi-Fi tanpa password"
                        value={wifiPassInput}
                        onChange={(e) => setWifiPassInput(e.target.value)}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={connectingWifi || !wifiSsidInput.trim()}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:bg-slate-300"
                    >
                      <Wifi className="h-3.5 w-3.5" />
                      {connectingWifi ? "Menyambungkan..." : "Simpan & Hubungkan Wi-Fi"}
                    </button>
                  </form>
                </div>

                {/* Right: Hotspot Controls & Saved Wi-Fi List */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                  <div className="space-y-3">
                    <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 font-bold text-amber-900">
                          <Radio className="h-3.5 w-3.5" /> Hotspot Offline Otomatis
                        </span>
                        <span className="font-mono text-[11px] font-bold text-amber-800">
                          {piWifi?.ip_address || piWifi?.hotspot_ip || "10.42.0.1"}
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-amber-800/90">
                        SSID: <strong>{piWifi?.hotspot_ssid || "SmartGreenhouse"}</strong> • Pass: <strong>{piWifi?.hotspot_pass || "smartgh423"}</strong>
                      </p>
                      <div className="mt-2.5 flex gap-2">
                        {piWifi?.mode === "hotspot" ? (
                          <button
                            type="button"
                            disabled={togglingHotspot}
                            onClick={() => handleToggleHotspot(false)}
                            className="rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-50"
                          >
                            {togglingHotspot ? "Memproses..." : "Matikan Hotspot & Cari Wi-Fi"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={togglingHotspot}
                            onClick={() => handleToggleHotspot(true)}
                            className="rounded-lg bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                          >
                            {togglingHotspot ? "Menyalakan..." : "Aktifkan Mode Hotspot Sekarang"}
                          </button>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="text-[11px] font-bold uppercase text-slate-500">
                        Wi-Fi Tersimpan ({piWifi?.saved_networks.length || 0})
                      </div>
                      <div className="mt-2 max-h-36 space-y-1.5 overflow-y-auto">
                        {!piWifi || piWifi.saved_networks.length === 0 ? (
                          <div className="text-xs text-slate-400">Belum ada Wi-Fi tersimpan.</div>
                        ) : (
                          piWifi.saved_networks.map((s) => (
                            <div
                              key={s.name}
                              className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs"
                            >
                              <span className="font-semibold text-slate-800">
                                {s.name}{" "}
                                {s.active && (
                                  <span className="ml-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                                    Aktif
                                  </span>
                                )}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleForgetWifi(s.name)}
                                className="text-[11px] font-semibold text-red-600 hover:underline"
                              >
                                Hapus
                              </button>
                            </div>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Card 2: Koneksi USB */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Usb className="h-4 w-4 text-teal-700" /> Koneksi USB
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Hubungkan kontroler air dan monitor listrik melalui kabel USB.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {(connStatus?.devices || []).map((d) => (
                  <span
                    key={d.node_id}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                      d.online ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {d.node_id} {d.firmware ? `v${d.firmware}` : ""} • {d.online ? "ON" : "OFF"}
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              {!connStatus || connStatus.ports.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-5 text-center text-xs text-slate-500">
                  Belum ada port USB terdeteksi. Colok kabel data ESP32 lalu klik <strong>Refresh Status</strong>.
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
                        <span className="font-mono text-sm font-bold text-slate-900">{p.device}</span>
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

            {/* Collapsible Optional Advanced ESP32 Wi-Fi MQTT Config */}
            <div className="border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setShowEspWifiForm(!showEspWifiForm)}
                className="flex w-full items-center justify-between text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                <span>Pengaturan Wi-Fi Kontroler (Opsional)</span>
                {showEspWifiForm ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>

              {showEspWifiForm && (
                <form onSubmit={handlePushConfig} className="mt-4 space-y-4 rounded-xl bg-slate-50 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-slate-600">
                      IP Server MQTT: <strong>{connStatus?.lan_ips.join(", ") || "-"}</strong> (Port {connStatus?.mqtt_port || 1883})
                    </span>
                    <span className={connStatus?.mqtt_connected ? "font-bold text-emerald-700" : "font-bold text-amber-700"}>
                      Broker MQTT: {connStatus?.mqtt_connected ? "AKTIF" : "OFFLINE"}
                    </span>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-3">
                    {[
                      { id: "usb", label: "Kabel USB saja", desc: "Paling stabil" },
                      { id: "wifi", label: "Wi-Fi MQTT saja", desc: "Tanpa kabel data" },
                      { id: "auto", label: "Auto (USB + Wi-Fi)", desc: "Keduanya aktif" },
                    ].map((m) => (
                      <button
                        type="button"
                        key={m.id}
                        onClick={() => setCfgMode(m.id as "usb" | "wifi" | "auto")}
                        className={`rounded-xl border p-2.5 text-left transition ${
                          cfgMode === m.id
                            ? "border-teal-600 bg-teal-50 ring-2 ring-teal-200"
                            : "border-slate-200 bg-white"
                        }`}
                      >
                        <div className="text-xs font-bold text-slate-900">{m.label}</div>
                        <div className="text-[11px] text-slate-500">{m.desc}</div>
                      </button>
                    ))}
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2 text-xs">
                    <div>
                      <label className="block font-semibold text-slate-600">Kirim Lewat</label>
                      <select
                        value={cfgVia}
                        onChange={(e) => setCfgVia(e.target.value as "usb" | "mqtt")}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2"
                      >
                        <option value="usb">Kabel USB</option>
                        <option value="mqtt">Wi-Fi MQTT</option>
                      </select>
                    </div>
                    {cfgVia === "usb" ? (
                      <div>
                        <label className="block font-semibold text-slate-600">Port USB ESP32</label>
                        <select
                          value={cfgPort}
                          onChange={(e) => setCfgPort(e.target.value)}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2"
                        >
                          {!connStatus || connStatus.ports.length === 0 ? (
                            <option value="">Tidak ada port</option>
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
                        <label className="block font-semibold text-slate-600">Node Target</label>
                        <select
                          value={cfgNode}
                          onChange={(e) => setCfgNode(e.target.value as "esp32_1" | "esp32_2")}
                          className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-3 py-2"
                        >
                          <option value="esp32_1">ESP32 #1 (Air &amp; Dosing)</option>
                          <option value="esp32_2">ESP32 #2 (Listrik AC)</option>
                        </select>
                      </div>
                    )}
                  </div>

                  {cfgMode !== "usb" && (
                    <div className="grid gap-3 sm:grid-cols-2 text-xs">
                      <input
                        required
                        type="text"
                        placeholder="Nama Wi-Fi (SSID) 2.4 GHz"
                        value={cfgSsid}
                        onChange={(e) => setCfgSsid(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      />
                      <input
                        type="password"
                        placeholder="Password Wi-Fi"
                        value={cfgPass}
                        onChange={(e) => setCfgPass(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2"
                      />
                      <input
                        required
                        type="text"
                        placeholder="IP Server MQTT"
                        value={cfgHost}
                        onChange={(e) => setCfgHost(e.target.value)}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono"
                      />
                      <input
                        required
                        type="number"
                        value={cfgMqttPort}
                        onChange={(e) => setCfgMqttPort(Number(e.target.value))}
                        className="rounded-xl border border-slate-200 bg-white px-3 py-2 font-mono"
                      />
                    </div>
                  )}

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={pushingCfg || (cfgVia === "usb" && !cfgPort)}
                      className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white hover:bg-teal-800 disabled:bg-slate-300"
                    >
                      <Send className="h-3.5 w-3.5" />
                      {pushingCfg ? "Mengirim..." : "Simpan ke ESP32"}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 2: TUKAR PIN & INSTALL FIRMWARE ==================== */}
      {section === "flash" && (
        <div className="min-w-0 space-y-5">
          {/* Card 1: Pengaturan Pin Pompa & Lampu */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Cpu className="h-4 w-4 shrink-0 text-teal-700" /> Pengaturan Pin Pompa &amp; Lampu
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Sesuaikan posisi pin pompa dan warna lampu indikator.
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

            <div className="grid min-w-0 gap-4 md:grid-cols-2">
              <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 sm:p-4">
                <div className="text-xs font-bold uppercase text-slate-600">
                  Pompa Dosing
                </div>
                {(
                  [
                    { key: "pump_nutrient_a", label: "Pompa Nutrisi A", hint: "Default: GPIO 25" },
                    { key: "pump_nutrient_b", label: "Pompa Nutrisi B", hint: "Default: GPIO 26" },
                    { key: "pump_ph_down", label: "Pompa pH Down", hint: "Default: GPIO 33" },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-bold text-slate-800">{item.label}</div>
                      <div className="text-[11px] text-slate-400">{item.hint}</div>
                    </div>
                    <select
                      value={pinMap[item.key]}
                      onChange={(e) =>
                        handleSwapPumpPin(item.key, Number(e.target.value) as 25 | 26 | 33)
                      }
                      className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-slate-800 sm:px-3"
                    >
                      <option value={25}>GPIO 25</option>
                      <option value={26}>GPIO 26</option>
                      <option value={33}>GPIO 33</option>
                    </select>
                  </div>
                ))}
              </div>

              <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 sm:p-4">
                <div className="text-xs font-bold uppercase text-slate-600">
                  Lampu Indikator
                </div>
                {(
                  [
                    { key: "lamp_red", label: "Merah (pH Down)", dot: "bg-red-500", hint: "Default: GPIO 13" },
                    { key: "lamp_yellow", label: "Kuning (Nutrisi A)", dot: "bg-amber-400", hint: "Default: GPIO 19" },
                    { key: "lamp_green", label: "Hijau (Nutrisi B)", dot: "bg-emerald-500", hint: "Default: GPIO 23" },
                  ] as const
                ).map((item) => (
                  <div
                    key={item.key}
                    className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className={`h-3 w-3 shrink-0 rounded-full ${item.dot} ring-2 ring-slate-200`} />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-bold text-slate-800">{item.label}</div>
                        <div className="text-[11px] text-slate-400">{item.hint}</div>
                      </div>
                    </div>
                    <select
                      value={pinMap[item.key]}
                      onChange={(e) =>
                        handleSwapLampPin(item.key, Number(e.target.value) as 13 | 19 | 23)
                      }
                      className="shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs font-bold text-slate-800 sm:px-3"
                    >
                      <option value={13}>GPIO 13</option>
                      <option value={19}>GPIO 19</option>
                      <option value={23}>GPIO 23</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
              <button
                type="button"
                disabled={savingPins || testingLamps}
                onClick={handleTestLamps}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl border border-teal-600 bg-teal-50 px-4 py-2.5 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-50 sm:w-auto sm:py-2"
              >
                {testingLamps ? "Mengetes..." : "Tes Lampu (M → K → H)"}
              </button>
              <button
                type="button"
                disabled={savingPins || testingLamps}
                onClick={handleSavePins}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-800 disabled:bg-slate-300 sm:w-auto sm:py-2"
              >
                <Send className="h-3.5 w-3.5" />
                {savingPins ? "Menyimpan..." : "Simpan & Terapkan ke ESP32 #1"}
              </button>
            </div>
          </div>

          {/* Card 1b: Pengaturan Buzzer & Variasi Nada Startup */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Volume2 className="h-4 w-4 shrink-0 text-teal-700" /> Buzzer &amp; Nada Startup
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Pilih variasi melodi saat alat dinyalakan (mengikuti pilot lamp), tes dulu sebelum disimpan.
                </p>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              {melodyOptions.map((m) => {
                const selected = buzzerCfg.startup_melody === m.id;
                return (
                  <div
                    key={m.id}
                    onClick={() => setBuzzerCfg({ ...buzzerCfg, startup_melody: m.id })}
                    className={`cursor-pointer rounded-xl border p-3 transition ${
                      selected
                        ? "border-teal-600 bg-teal-50/70 ring-2 ring-teal-200"
                        : "border-slate-200 bg-slate-50/60 hover:border-slate-300"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{m.label}</span>
                      <button
                        type="button"
                        disabled={testingBuzzer !== null}
                        onClick={(e) => {
                          e.stopPropagation();
                          setBuzzerCfg({ ...buzzerCfg, startup_melody: m.id });
                          handleTestBuzzerMelody(m.id);
                        }}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-teal-600 bg-white px-2.5 py-1 text-[11px] font-bold text-teal-800 hover:bg-teal-50 disabled:opacity-50"
                      >
                        <Volume2 className="h-3 w-3" />
                        {testingBuzzer === m.id ? "..." : "Tes"}
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">{m.desc}</p>
                  </div>
                );
              })}
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 text-xs">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div>
                  <div className="font-bold text-slate-800">Suara Alarm (Aliran Mati &amp; pH Kritis)</div>
                  <div className="text-[11px] text-slate-500">Bip peringatan saat aliran berhenti atau pH di luar batas.</div>
                </div>
                <input
                  type="checkbox"
                  checked={buzzerCfg.alarm_buzzer_enabled}
                  onChange={(e) =>
                    setBuzzerCfg({ ...buzzerCfg, alarm_buzzer_enabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-teal-700"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div>
                  <div className="font-bold text-slate-800">Bip Selesai Dosing</div>
                  <div className="text-[11px] text-slate-500">1 bip singkat halus saat pompa selesai menyuntikkan nutrisi.</div>
                </div>
                <input
                  type="checkbox"
                  checked={buzzerCfg.dosing_done_beep}
                  onChange={(e) =>
                    setBuzzerCfg({ ...buzzerCfg, dosing_done_beep: e.target.checked })
                  }
                  className="h-4 w-4 accent-teal-700"
                />
              </label>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={testingBuzzer !== null}
                  onClick={() => handleTestBuzzerPattern("hotspot_on")}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  Tes Hotspot
                </button>
                <button
                  type="button"
                  disabled={testingBuzzer !== null}
                  onClick={() => handleTestBuzzerPattern("alarm_flow")}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  Tes Alarm Aliran
                </button>
                <button
                  type="button"
                  disabled={testingBuzzer !== null}
                  onClick={() => handleTestBuzzerPattern("alarm_ph")}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                >
                  Tes Alarm pH
                </button>
              </div>
              <button
                type="button"
                disabled={savingBuzzer}
                onClick={handleSaveBuzzer}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-800 disabled:bg-slate-300 sm:w-auto sm:py-2"
              >
                <Send className="h-3.5 w-3.5" />
                {savingBuzzer ? "Menyimpan..." : "Simpan Pengaturan Buzzer"}
              </button>
            </div>
          </div>

          {/* Card 2: Install Firmware */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Download className="h-4 w-4 shrink-0 text-teal-700" /> Firmware Perangkat
                </h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Pasang firmware terbaru ke perangkat melalui USB.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <ToolBadge label="esptool" ok={Boolean(status?.tools.esptool_available)} />
                <ToolBadge label="arduino-cli" ok={Boolean(status?.tools.arduino_cli_available)} />
              </div>
            </div>

            {/* Info cepat posisi port USB ESP32 #1 & ESP32 #2 */}
            <div className="grid gap-2 sm:grid-cols-2 text-xs">
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleSelectTarget("esp32_1_water_dosing")}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                  selectedTarget === "esp32_1_water_dosing"
                    ? "border-teal-600 bg-teal-50/70"
                    : "border-slate-200 bg-slate-50/70 hover:bg-slate-100/70"
                }`}
              >
                <span className="font-bold text-slate-800">ESP32 #1 (Air &amp; Dosing)</span>
                <span
                  className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
                    esp1Port ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {esp1Port || "Belum terdeteksi"}
                </span>
              </button>
              <button
                type="button"
                disabled={isRunning}
                onClick={() => handleSelectTarget("esp32_2_pzem_electric")}
                className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition ${
                  selectedTarget === "esp32_2_pzem_electric"
                    ? "border-teal-600 bg-teal-50/70"
                    : "border-slate-200 bg-slate-50/70 hover:bg-slate-100/70"
                }`}
              >
                <span className="font-bold text-slate-800">ESP32 #2 (Listrik AC)</span>
                <span
                  className={`rounded-lg px-2 py-0.5 font-mono text-[11px] font-bold ${
                    esp2Port ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"
                  }`}
                >
                  {esp2Port || "Belum terdeteksi"}
                </span>
              </button>
            </div>

            <div className="flex min-w-0 flex-col gap-2.5 sm:flex-row sm:items-center">
              <select
                value={selectedPort}
                onChange={(e) => setSelectedPort(e.target.value)}
                disabled={isRunning}
                className="w-full min-w-0 flex-1 truncate rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900"
              >
                {!status || status.ports.length === 0 ? (
                  <option value="">Tidak ada port USB terdeteksi</option>
                ) : (
                  status.ports.map((p) => {
                    const nodeTag = formatNodeTag(portNodeMap[p.device]);
                    return (
                      <option key={p.device} value={p.device}>
                        {p.device} — {nodeTag} ({p.description})
                      </option>
                    );
                  })
                )}
              </select>
              <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
                <button
                  onClick={handleProbe}
                  disabled={!selectedPort || isRunning || !status?.tools.esptool_available}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-teal-600 bg-teal-50 px-3.5 py-2 text-xs font-bold text-teal-800 hover:bg-teal-100 disabled:opacity-50"
                >
                  <Cpu className="h-3.5 w-3.5" /> Cek Chip
                </button>
                <select
                  value={baud}
                  onChange={(e) => setBaud(Number(e.target.value) as 115200 | 460800)}
                  disabled={isRunning}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 sm:w-auto"
                >
                  <option value={460800}>460800 bps</option>
                  <option value={115200}>115200 bps</option>
                </select>
              </div>
            </div>

            {isPortMismatched && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>
                    <strong>Port USB terbalik!</strong>{" "}
                    <span className="font-mono font-bold">{selectedPort}</span> terdeteksi sebagai{" "}
                    <strong>{formatNodeTag(selectedPortNode)}</strong>, bukan{" "}
                    <strong>{formatNodeTag(expectedNodeForTarget)}</strong>.
                  </span>
                </div>
                {matchedPortForTarget && (
                  <button
                    type="button"
                    onClick={() => setSelectedPort(matchedPortForTarget)}
                    className="shrink-0 rounded-lg bg-red-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-red-700"
                  >
                    Pindah ke {matchedPortForTarget}
                  </button>
                )}
              </div>
            )}

            <div className="grid min-w-0 gap-3 md:grid-cols-2">
              {(status?.targets || []).map((t) => {
                const active = selectedTarget === t.id;
                const detectedPort = t.id === "esp32_1_water_dosing" ? esp1Port : esp2Port;
                return (
                  <div
                    key={t.id}
                    onClick={() => handleSelectTarget(t.id)}
                    className={`min-w-0 cursor-pointer overflow-hidden rounded-xl border p-4 transition ${
                      active
                        ? "border-teal-600 bg-teal-50/60 ring-2 ring-teal-200"
                        : "border-slate-200 bg-white hover:border-slate-300"
                    }`}
                  >
                    <div className="flex min-w-0 items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900">{t.name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          Port USB:{" "}
                          <span className="font-mono font-semibold text-teal-800">
                            {detectedPort || "Belum terdeteksi"}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          t.binary ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {t.binary ? "SIAP" : "KOSONG"}
                      </span>
                    </div>
                    <div className="mt-2 flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span className="min-w-0 flex-1 break-all">
                        {t.binary ? t.binary.filename : "Belum ada file .bin"}
                      </span>
                      <label
                        onClick={(e) => e.stopPropagation()}
                        className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Upload className="h-3 w-3 text-teal-700" />
                        {uploading ? "..." : "Ganti .bin"}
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

            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 sm:justify-start">
                <span>Offset upload kustom:</span>
                <select
                  value={uploadOffset}
                  onChange={(e) => setUploadOffset(e.target.value as "0x0" | "0x10000")}
                  className="rounded-lg border border-slate-200 px-2 py-1 font-semibold"
                >
                  <option value="0x0">0x0 (Merged)</option>
                  <option value="0x10000">0x10000 (App)</option>
                </select>
              </div>
              <div className="flex flex-col gap-2 sm:flex-row">
                {isRunning && (
                  <button
                    onClick={handleCancel}
                    className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-red-700 sm:w-auto sm:py-2"
                  >
                    <Square className="h-3.5 w-3.5" /> Batalkan
                  </button>
                )}
                <button
                  onClick={handleFlash}
                  disabled={!selectedPort || isRunning}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-teal-800 disabled:bg-slate-300 sm:w-auto"
                >
                  <Download className="h-4 w-4" />
                  {isRunning
                    ? "Menginstall..."
                    : selectedPort
                    ? `Install ${expectedNodeForTarget === "esp32_1" ? "ESP32 #1" : "ESP32 #2"} ke ${selectedPort}`
                    : "Install Firmware ke ESP32"}
                </button>
              </div>
            </div>

            {job && job.status !== "idle" && (
              <div className="space-y-2 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="flex items-center gap-1.5">
                    {job.status === "success" && <CheckCircle2 className="h-4 w-4 text-emerald-600" />}
                    {job.status === "error" && <XCircle className="h-4 w-4 text-red-600" />}
                    Status: <span className="uppercase">{job.status}</span>
                  </span>
                  <span>{job.progress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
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
                <div className="h-48 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
                  {job.logs.map((line, i) => (
                    <div key={i} className="whitespace-pre-wrap break-all">
                      {line}
                    </div>
                  ))}
                  <div ref={logEndRef} />
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 3: TERMINAL RASPBERRY PI ==================== */}
      {section === "terminal" && (
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                <Terminal className="h-4 w-4 text-teal-700" /> Terminal ({termInfo?.user || "pi"}@{termInfo?.host || "smartgh"})
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Jalankan perintah sistem secara langsung.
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

          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {(termInfo?.is_linux
              ? [
                  { label: "Status Service", cmd: "sudo systemctl status smart-greenhouse-backend --no-pager -l | head -n 20" },
                  { label: "Log Backend", cmd: "sudo journalctl -u smart-greenhouse-backend -n 30 --no-pager" },
                  { label: "Cek Port USB", cmd: "ls -la /dev/ttyUSB* /dev/ttyACM* 2>/dev/null || echo 'Tidak ada USB serial'" },
                  { label: "Suhu CPU & RAM", cmd: "vcgencmd measure_temp 2>/dev/null; free -h; df -h /" },
                  { label: "Cek Wi-Fi", cmd: "nmcli dev status; hostname -I" },
                  { label: "Restart Backend", cmd: "sudo systemctl restart --no-block smart-greenhouse-backend && echo 'Restart dijadwalkan...'" },
                ]
              : [
                  { label: "Git Log", cmd: "git log --oneline -n 5" },
                  { label: "Git Status", cmd: "git status --short" },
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

          <div className="h-80 overflow-y-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-100">
            {termEntries.length === 0 ? (
              <div className="text-slate-400">
                Siap. Ketik perintah Linux di bawah atau klik tombol cepat di atas.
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

          <form
            onSubmit={(e) => {
              e.preventDefault();
              executeTerminalCmd(termCmd);
            }}
            className="flex flex-col gap-2 sm:flex-row sm:items-center"
          >
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-slate-300 bg-slate-950 px-3 py-2 font-mono text-xs text-white">
              <span className="shrink-0 font-bold text-emerald-400">
                {termInfo?.user || "pi"}@{termInfo?.host || "smartgh"}$
              </span>
              <input
                type="text"
                value={termCmd}
                disabled={termRunning}
                placeholder="Ketik perintah lalu tekan Enter..."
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
                className="min-w-0 w-full bg-transparent text-xs text-white placeholder-slate-500 focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={termRunning || !termCmd.trim()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-xs font-bold text-white hover:bg-teal-800 disabled:bg-slate-300 sm:w-auto"
            >
              <Send className="h-3.5 w-3.5" /> {termRunning ? "Jalan..." : "Jalankan"}
            </button>
          </form>
        </div>
      )}

      {/* ==================== TAB 4: SISTEM, UPDATE GITHUB & RESET DB ==================== */}
      {section === "system" && (
        <div className="min-w-0 space-y-5">
          {/* Card 1: Pembaruan Sistem */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-teal-200 bg-white p-4 shadow-sm space-y-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
                  <Download className="h-4 w-4 text-teal-700" /> Pembaruan Sistem
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Perbarui aplikasi dan firmware ke versi terbaru dari GitHub.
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
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingUpdate ? "animate-spin" : ""}`} />
                  {checkingUpdate ? "Mengecek..." : "Cek Pembaruan"}
                </button>
                <button
                  type="button"
                  disabled={updateJob?.status === "running" || restartingWait}
                  onClick={handleRunSystemUpdate}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-teal-800 disabled:bg-slate-300"
                >
                  <Download className="h-4 w-4" />
                  {restartingWait
                    ? "Merestart Server..."
                    : updateJob?.status === "running"
                    ? "Mengupdate..."
                    : "Update Server Sekarang"}
                </button>
              </div>
            </div>

            {sysUpdate?.last_check && sysUpdate.last_check.pending_commits.length > 0 && (
              <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 text-xs">
                <div className="font-bold text-teal-900">
                  Pembaruan tersedia ({sysUpdate.last_check.behind_count} commit):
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
                      ? "Merestart service Raspberry Pi... menunggu server siap lalu muat ulang otomatis."
                      : updateJob.step || updateJob.status.toUpperCase()}
                  </span>
                  <span>{updateJob.progress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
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
                {updateJob.error && <p className="text-xs font-medium text-red-700">{updateJob.error}</p>}
                {updateJob.logs.length > 0 && (
                  <div className="max-h-48 overflow-y-auto rounded-xl bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-emerald-300">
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

          {/* Card 2: Reset Data */}
          <div className="rounded-2xl border border-red-200 bg-red-50/60 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="flex items-center gap-2 text-sm font-bold text-red-900">
                  <Trash2 className="h-4 w-4 text-red-600" /> Reset Data
                </h3>
                <p className="mt-1 text-xs text-red-800/85">
                  Hapus seluruh riwayat sensor, listrik, dosing, alarm, dan data tanaman.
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
      )}
    </div>
  );
}

function ToolBadge({ label, ok }: { label: string; ok: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-semibold ${
        ok ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-500"
      }`}
    >
      {ok ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
      {label}
    </span>
  );
}
