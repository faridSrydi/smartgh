"""ESP32 Firmware Flasher backend (COM port scanner + esptool / PlatformIO / arduino-cli runner).

Mendukung:
1. Scan otomatis port serial USB (COM* di Windows, /dev/ttyUSB* & /dev/ttyACM* di Raspberry Pi 5).
2. Uji koneksi chip ESP32 (esptool chip_id / MAC).
3. Flash langsung file .bin via esptool (dari firmware/builds/, hasil build .pio/, atau upload web).
4. Compile + Flash otomatis jika PlatformIO CLI (pio) atau arduino-cli terpasang.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from serial.tools import list_ports

from .config import BASE_DIR

FIRMWARE_DIR = BASE_DIR / "firmware"
BUILDS_DIR = FIRMWARE_DIR / "builds"
BUILDS_DIR.mkdir(parents=True, exist_ok=True)

ESP_USB_KEYWORDS = (
    "cp210",
    "ch340",
    "ch341",
    "ch9102",
    "ftdi",
    "silicon labs",
    "usb serial",
    "usb-serial",
    "uart",
    "esp32",
    "jtag",
)

FIRMWARE_TARGETS: Dict[str, Dict[str, Any]] = {
    "esp32_1_water_dosing": {
        "id": "esp32_1_water_dosing",
        "name": "ESP32 #1 — Kualitas Air, Flow & Dosing",
        "description": "pH (GPIO34), TDS 1 (GPIO35), TDS 2 (GPIO32), AM2301 (GPIO27), Flow YF-S201 (GPIO14), 3x MOSFET D4184 (GPIO25/26/33), 3x Pilot Lamp IRLZ44N (GPIO13/19/23), LCD I2C (21/22), Buzzer Nokia (GPIO18).",
        "board": "ESP32 DevKit V1 (30-pin)",
        "pio_dir": FIRMWARE_DIR / "esp32_1_water_dosing",
        "ino_dir": FIRMWARE_DIR / "arduino_ide" / "esp32_1_water_dosing",
        "pio_bin_rel": Path(".pio/build/esp32_1_water_dosing/firmware.bin"),
    },
    "esp32_2_pzem_electric": {
        "id": "esp32_2_pzem_electric",
        "name": "ESP32 #2 — Monitoring Listrik PZEM-004T",
        "description": "PZEM-004T V4.0 UART2 (GPIO16/17), LCD I2C 16x2 (GPIO21/22), Buzzer (GPIO18). Tanpa kendali pompa.",
        "board": "ESP32 DevKit V1",
        "pio_dir": FIRMWARE_DIR / "esp32_2_pzem_electric",
        "ino_dir": FIRMWARE_DIR / "arduino_ide" / "esp32_2_pzem_electric",
        "pio_bin_rel": Path(".pio/build/esp32_2_pzem_electric/firmware.bin"),
    },
}

PROGRESS_RE = re.compile(r"\((\d{1,3})\s*%\)")


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def list_serial_ports() -> List[Dict[str, Any]]:
    """Scan all connected COM / USB serial ports and flag likely ESP32 boards."""
    result: List[Dict[str, Any]] = []
    for p in list_ports.comports():
        desc = f"{p.description or ''} {p.manufacturer or ''} {p.hwid or ''}".lower()
        is_esp = any(kw in desc for kw in ESP_USB_KEYWORDS) or (
            sys.platform.startswith("linux")
            and (p.device.startswith("/dev/ttyUSB") or p.device.startswith("/dev/ttyACM"))
        )
        result.append(
            {
                "device": p.device,
                "description": p.description or p.device,
                "manufacturer": p.manufacturer or "",
                "hwid": p.hwid or "",
                "vid": f"0x{p.vid:04X}" if p.vid is not None else None,
                "pid": f"0x{p.pid:04X}" if p.pid is not None else None,
                "is_likely_esp32": is_esp,
            }
        )
    # Sort likely ESP32 adapters first, then by device name
    result.sort(key=lambda x: (not x["is_likely_esp32"], x["device"]))
    return result


def _find_esptool_cmd() -> Optional[List[str]]:
    exe = shutil.which("esptool") or shutil.which("esptool.exe") or shutil.which("esptool.py")
    if exe:
        return [exe]
    # Check inside current Python environment
    venv_esptool = Path(sys.executable).parent / ("esptool.exe" if os.name == "nt" else "esptool")
    if venv_esptool.exists():
        return [str(venv_esptool)]
    return None


def _find_tool(name: str) -> Optional[str]:
    found = shutil.which(name) or shutil.which(f"{name}.exe")
    if found:
        return found
    if name == "arduino-cli" and os.name == "nt":
        local_app = os.getenv("LOCALAPPDATA", "")
        candidates = [
            Path(local_app) / "Programs/arduino-ide/resources/app/lib/backend/resources/arduino-cli.exe",
            Path(local_app) / "Programs/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe",
            Path("C:/Program Files/Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe"),
        ]
        for c in candidates:
            if c.is_file():
                return str(c)
    return None


def _get_meta_path(target_id: str) -> Path:
    return BUILDS_DIR / f"{target_id}.meta.json"


def _find_target_binary(target_id: str) -> Optional[Dict[str, Any]]:
    spec = FIRMWARE_TARGETS.get(target_id)
    if not spec:
        return None

    uploaded_bin = BUILDS_DIR / f"{target_id}.bin"
    if uploaded_bin.is_file():
        meta: Dict[str, Any] = {}
        meta_file = _get_meta_path(target_id)
        if meta_file.is_file():
            try:
                meta = json.loads(meta_file.read_text(encoding="utf-8"))
            except Exception:
                meta = {}
        return {
            "path": str(uploaded_bin),
            "filename": meta.get("filename", uploaded_bin.name),
            "size_bytes": uploaded_bin.stat().st_size,
            "flash_offset": meta.get("flash_offset", "0x0"),
            "source": "uploaded",
            "updated_at": meta.get("updated_at"),
        }

    pio_bin = spec["pio_dir"] / spec["pio_bin_rel"]
    if pio_bin.is_file():
        return {
            "path": str(pio_bin),
            "filename": pio_bin.name,
            "size_bytes": pio_bin.stat().st_size,
            "flash_offset": "0x10000",
            "source": "platformio_build",
            "updated_at": None,
        }

    # Also check Arduino IDE "Export Compiled Binary" output in build/ folder
    ino_build = spec["ino_dir"] / "build"
    if ino_build.is_dir():
        merged = list(ino_build.rglob("*.merged.bin"))
        if merged:
            b = merged[0]
            return {
                "path": str(b),
                "filename": b.name,
                "size_bytes": b.stat().st_size,
                "flash_offset": "0x0",
                "source": "arduino_export",
                "updated_at": None,
            }
        bins = list(ino_build.rglob("*.ino.bin"))
        if bins:
            b = bins[0]
            return {
                "path": str(b),
                "filename": b.name,
                "size_bytes": b.stat().st_size,
                "flash_offset": "0x10000",
                "source": "arduino_export",
                "updated_at": None,
            }

    return None


def detect_tools() -> Dict[str, Any]:
    esptool_cmd = _find_esptool_cmd()
    pio_path = _find_tool("pio")
    arduino_cli = _find_tool("arduino-cli")
    return {
        "esptool_available": esptool_cmd is not None,
        "esptool_path": esptool_cmd[0] if esptool_cmd else None,
        "pio_available": pio_path is not None,
        "pio_path": pio_path,
        "arduino_cli_available": arduino_cli is not None,
        "arduino_cli_path": arduino_cli,
    }


def get_targets_status() -> List[Dict[str, Any]]:
    items: List[Dict[str, Any]] = []
    for tid, spec in FIRMWARE_TARGETS.items():
        bin_info = _find_target_binary(tid)
        items.append(
            {
                "id": tid,
                "name": spec["name"],
                "description": spec["description"],
                "board": spec["board"],
                "binary": bin_info,
                "ino_path": str(spec["ino_dir"] / f"{tid}.ino"),
            }
        )
    return items


def save_uploaded_binary(
    target_id: str,
    filename: str,
    raw_bytes: bytes,
    flash_offset: str = "0x0",
) -> Dict[str, Any]:
    if target_id not in FIRMWARE_TARGETS:
        raise ValueError(f"Target firmware tidak dikenal: {target_id}")
    if not filename.lower().endswith(".bin"):
        raise ValueError("File firmware harus berekstensi .bin")
    if len(raw_bytes) < 1024:
        raise ValueError("Ukuran file .bin terlalu kecil / tidak valid (< 1 KB).")
    if len(raw_bytes) > 8 * 1024 * 1024:
        raise ValueError("Ukuran file .bin melebihi batas maksimum 8 MB.")
    if flash_offset not in ("0x0", "0x1000", "0x10000"):
        raise ValueError("Flash offset tidak valid (gunakan 0x0 atau 0x10000).")

    BUILDS_DIR.mkdir(parents=True, exist_ok=True)
    dest = BUILDS_DIR / f"{target_id}.bin"
    dest.write_bytes(raw_bytes)

    meta = {
        "filename": filename,
        "flash_offset": flash_offset,
        "size_bytes": len(raw_bytes),
        "updated_at": _utc_now(),
    }
    _get_meta_path(target_id).write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return _find_target_binary(target_id) or meta


class FirmwareFlashManager:
    """Runs one background ESP32 probe or flash subprocess with live log streaming."""

    def __init__(self, on_job_finished: Optional[Callable[[Optional[str]], None]] = None) -> None:
        self._proc: Optional[asyncio.subprocess.Process] = None
        self._task: Optional[asyncio.Task] = None
        self._on_job_finished = on_job_finished
        self.job: Dict[str, Any] = {
            "status": "idle",
            "action": None,
            "target": None,
            "port": None,
            "progress": 0,
            "logs": [],
            "started_at": None,
            "finished_at": None,
            "error": None,
        }

    def is_running(self) -> bool:
        return self.job["status"] == "running"

    def _append_log(self, line: str) -> None:
        clean = line.rstrip("\r\n")
        if not clean:
            return
        logs: List[str] = self.job["logs"]
        logs.append(clean)
        if len(logs) > 250:
            del logs[: len(logs) - 250]

        m = PROGRESS_RE.search(clean)
        if m:
            pct = int(m.group(1))
            self.job["progress"] = max(self.job["progress"], min(pct, 99))

    async def start_probe(self, port: str) -> Dict[str, Any]:
        if self.is_running():
            raise RuntimeError("Masih ada proses flashing/cek port yang sedang berjalan.")
        esptool_cmd = _find_esptool_cmd()
        if not esptool_cmd:
            raise RuntimeError("esptool tidak ditemukan di server ini.")

        cmd = [*esptool_cmd, "--chip", "esp32", "--port", port, "chip_id"]
        return await self._launch_job(action="probe", target=None, port=port, cmd=cmd, cwd=BASE_DIR)

    async def start_flash(
        self,
        target_id: str,
        port: str,
        baud: int = 460800,
        mode: str = "auto",
        flash_offset: Optional[str] = None,
    ) -> Dict[str, Any]:
        if self.is_running():
            raise RuntimeError("Masih ada proses flashing yang sedang berjalan.")
        if target_id not in FIRMWARE_TARGETS:
            raise ValueError(f"Target firmware tidak dikenal: {target_id}")
        if not port.strip():
            raise ValueError("Port COM/USB wajib dipilih terlebih dahulu.")

        spec = FIRMWARE_TARGETS[target_id]
        tools = detect_tools()
        bin_info = _find_target_binary(target_id)

        cmd: Optional[List[str]] = None
        cwd = BASE_DIR
        chosen_mode = mode

        if mode == "auto":
            if bin_info and tools["esptool_available"]:
                chosen_mode = "bin"
            elif tools["pio_available"]:
                chosen_mode = "pio"
            elif tools["arduino_cli_available"]:
                chosen_mode = "arduino_cli"
            else:
                raise RuntimeError(
                    "Belum ada file firmware .bin untuk target ini dan PlatformIO/arduino-cli belum terpasang. "
                    "Upload file .bin hasil 'Sketch -> Export Compiled Binary' dari Arduino IDE di panel ini, "
                    "atau pasang PlatformIO CLI agar bisa compile & flash langsung."
                )

        if chosen_mode == "bin":
            esptool_cmd = _find_esptool_cmd()
            if not esptool_cmd:
                raise RuntimeError("esptool tidak ditemukan di server.")
            if not bin_info:
                raise RuntimeError(
                    f"File .bin untuk {spec['name']} belum tersedia. Upload file .bin terlebih dahulu."
                )
            offset = flash_offset or bin_info["flash_offset"] or "0x0"
            cmd = [
                *esptool_cmd,
                "--chip",
                "esp32",
                "--port",
                port,
                "--baud",
                str(baud),
                "--before",
                "default_reset",
                "--after",
                "hard_reset",
                "write_flash",
                "-z",
                offset,
                bin_info["path"],
            ]
        elif chosen_mode == "pio":
            pio_path = _find_tool("pio")
            if not pio_path:
                raise RuntimeError("PlatformIO CLI (pio) belum terpasang di server ini.")
            cmd = [pio_path, "run", "--target", "upload", "--upload-port", port]
            cwd = spec["pio_dir"]
        elif chosen_mode == "arduino_cli":
            acli = _find_tool("arduino-cli")
            if not acli:
                raise RuntimeError("arduino-cli belum terpasang di server ini.")
            cmd = [
                acli,
                "compile",
                "--upload",
                "-p",
                port,
                "--fqbn",
                "esp32:esp32:esp32doit-devkit-v1",
                str(spec["ino_dir"]),
            ]
            cwd = spec["ino_dir"]
        else:
            raise ValueError(f"Mode flash tidak dikenal: {chosen_mode}")

        return await self._launch_job(
            action=f"flash_{chosen_mode}",
            target=target_id,
            port=port,
            cmd=cmd,
            cwd=cwd,
        )

    async def _launch_job(
        self,
        action: str,
        target: Optional[str],
        port: str,
        cmd: List[str],
        cwd: Path,
    ) -> Dict[str, Any]:
        self.job = {
            "status": "running",
            "action": action,
            "target": target,
            "port": port,
            "progress": 5,
            "logs": [f"$ {' '.join(cmd)}"],
            "started_at": _utc_now(),
            "finished_at": None,
            "error": None,
        }
        self._task = asyncio.create_task(self._run_subprocess(cmd, cwd))
        return self.job

    async def _run_subprocess(self, cmd: List[str], cwd: Path) -> None:
        try:
            self._proc = await asyncio.create_subprocess_exec(
                *cmd,
                cwd=str(cwd),
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.STDOUT,
            )
            assert self._proc.stdout is not None
            while True:
                raw = await self._proc.stdout.readline()
                if not raw:
                    break
                self._append_log(raw.decode("utf-8", errors="replace"))

            rc = await self._proc.wait()
            if rc == 0:
                self.job["progress"] = 100
                self.job["status"] = "success"
                self._append_log("=== SELESAI BERHASIL (exit code 0) ===")
            else:
                self.job["status"] = "error"
                self.job["error"] = f"Proses berhenti dengan kode {rc}. Pastikan port tidak dipakai aplikasi lain & tahan tombol BOOT ESP32 jika diminta."
                self._append_log(f"=== GAGAL (exit code {rc}) ===")
        except asyncio.CancelledError:
            if self._proc and self._proc.returncode is None:
                self._proc.terminate()
            self.job["status"] = "cancelled"
            self.job["error"] = "Proses dibatalkan oleh operator."
            self._append_log("=== DIBATALKAN ===")
        except Exception as exc:
            self.job["status"] = "error"
            self.job["error"] = str(exc)
            self._append_log(f"ERROR: {exc}")
        finally:
            finished_port = self.job.get("port")
            self.job["finished_at"] = _utc_now()
            self._proc = None
            if self._on_job_finished:
                try:
                    self._on_job_finished(finished_port)
                except Exception:
                    pass

    async def cancel(self) -> Dict[str, Any]:
        if self._proc and self._proc.returncode is None:
            self._proc.terminate()
        if self._task and not self._task.done():
            self._task.cancel()
        return self.job
