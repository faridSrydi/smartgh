"""One-Click GitHub OTA Server Updater + Built-in Authenticated Web Terminal for Raspberry Pi 5.

Supports:
1. Reading current local Git commit / branch / timestamp.
2. Checking remote GitHub (`origin/main`) for new commits without interactive prompts.
3. Pulling latest code, verifying Python syntax (auto-rollback if broken so server NEVER 502s!),
   updating Python dependencies, rebuilding React PWA (`frontend/dist`), and triggering a
   non-blocking systemd restart (`--no-block`) while preserving SQLite DB (`data/`).
4. Executing shell commands directly from the authenticated web dashboard (no SSH password needed).
"""

from __future__ import annotations

import asyncio
import getpass
import logging
import os
import platform
import shutil
import signal
import socket
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from .config import BASE_DIR

logger = logging.getLogger("system_updater")


def _utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _git_env() -> Dict[str, str]:
    env = dict(os.environ)
    env["GIT_TERMINAL_PROMPT"] = "0"
    env["GCM_INTERACTIVE"] = "never"
    return env


def _run_git_sync(args: List[str], timeout: float = 15.0) -> subprocess.CompletedProcess[str]:
    git_exe = shutil.which("git") or "git"
    return subprocess.run(
        [git_exe, *args],
        cwd=str(BASE_DIR),
        env=_git_env(),
        capture_output=True,
        text=True,
        timeout=timeout,
    )


def get_git_version_info() -> Dict[str, Any]:
    """Return current local git commit metadata for UI display."""
    if not (BASE_DIR / ".git").exists():
        return {
            "git_available": False,
            "branch": None,
            "commit": None,
            "subject": "Bukan direktori Git",
            "committed_at": None,
        }
    try:
        commit = _run_git_sync(["rev-parse", "--short", "HEAD"], timeout=5.0).stdout.strip()
        branch = _run_git_sync(["rev-parse", "--abbrev-ref", "HEAD"], timeout=5.0).stdout.strip()
        log_line = _run_git_sync(["log", "-1", "--format=%s|||%ci"], timeout=5.0).stdout.strip()
        subject, _, committed_at = log_line.partition("|||")
        return {
            "git_available": bool(commit),
            "branch": branch or "main",
            "commit": commit or None,
            "subject": subject or "",
            "committed_at": committed_at or None,
        }
    except Exception as exc:
        return {
            "git_available": False,
            "branch": None,
            "commit": None,
            "subject": f"Gagal membaca status Git: {exc}",
            "committed_at": None,
        }


def get_terminal_info() -> Dict[str, Any]:
    """Return prompt metadata (user, host, default cwd, OS) for the built-in web terminal."""
    try:
        user = getpass.getuser()
    except Exception:
        user = "pi"
    try:
        host = socket.gethostname()
    except Exception:
        host = "smartgh"
    return {
        "user": user,
        "host": host,
        "default_cwd": str(BASE_DIR),
        "platform": platform.system().lower(),
        "is_linux": sys.platform.startswith("linux"),
    }


async def run_terminal_command(
    command: str,
    cwd: Optional[str] = None,
    timeout_s: int = 30,
) -> Dict[str, Any]:
    """Execute one shell command in cwd (supports persistent `cd`) with timeout protection."""
    cmd_text = command.strip()
    work_dir = Path(cwd).expanduser() if cwd else BASE_DIR
    if not work_dir.is_dir():
        work_dir = BASE_DIR

    started = time.monotonic()

    # Handle pure `cd` or `cd <path>` directly so working directory persists cleanly across commands
    if cmd_text == "cd" or cmd_text.startswith("cd "):
        target_arg = cmd_text[2:].strip().strip('"').strip("'")
        if not target_arg or target_arg == "~":
            next_dir = Path.home()
        elif target_arg.startswith("~/"):
            next_dir = Path.home() / target_arg[2:]
        else:
            p = Path(target_arg)
            next_dir = p if p.is_absolute() else (work_dir / p)
        try:
            resolved = next_dir.resolve()
            if not resolved.is_dir():
                return {
                    "stdout": "",
                    "stderr": f"Direktori tidak ditemukan: {target_arg}",
                    "returncode": 1,
                    "cwd": str(work_dir),
                    "duration_ms": int((time.monotonic() - started) * 1000),
                }
            return {
                "stdout": "",
                "stderr": "",
                "returncode": 0,
                "cwd": str(resolved),
                "duration_ms": int((time.monotonic() - started) * 1000),
            }
        except Exception as exc:
            return {
                "stdout": "",
                "stderr": str(exc),
                "returncode": 1,
                "cwd": str(work_dir),
                "duration_ms": int((time.monotonic() - started) * 1000),
            }

    if sys.platform.startswith("linux"):
        shell_cmd = ["/bin/bash", "-lc", cmd_text]
    else:
        ps = shutil.which("powershell") or "powershell"
        shell_cmd = [ps, "-NoProfile", "-Command", cmd_text]

    env = _git_env()
    env.setdefault("TERM", "dumb")

    proc = await asyncio.create_subprocess_exec(
        *shell_cmd,
        cwd=str(work_dir),
        env=env,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        raw_out, raw_err = await asyncio.wait_for(proc.communicate(), timeout=float(timeout_s))
        rc = int(proc.returncode or 0)
    except asyncio.TimeoutError:
        try:
            proc.kill()
        except Exception:
            pass
        return {
            "stdout": "",
            "stderr": f"Perintah dihentikan otomatis karena melebihi batas waktu {timeout_s} detik.",
            "returncode": 124,
            "cwd": str(work_dir),
            "duration_ms": int((time.monotonic() - started) * 1000),
        }

    def _trim(raw: bytes) -> str:
        txt = raw.decode("utf-8", errors="replace")
        if len(txt) > 24000:
            return txt[:24000] + "\n... (output dipotong > 24 KB)"
        return txt

    return {
        "stdout": _trim(raw_out),
        "stderr": _trim(raw_err),
        "returncode": rc,
        "cwd": str(work_dir),
        "duration_ms": int((time.monotonic() - started) * 1000),
    }


class SystemUpdateManager:
    """Manages one background OTA update job with pre-restart syntax safety & live logs."""

    def __init__(self) -> None:
        self._task: Optional[asyncio.Task] = None
        self.last_check: Optional[Dict[str, Any]] = None
        self.job: Dict[str, Any] = {
            "status": "idle",
            "step": None,
            "progress": 0,
            "logs": [],
            "started_at": None,
            "finished_at": None,
            "old_commit": None,
            "new_commit": None,
            "will_restart": False,
            "error": None,
        }

    def is_running(self) -> bool:
        return self.job["status"] == "running"

    def _log(self, text: str) -> None:
        for raw in text.splitlines():
            line = raw.rstrip("\r\n")
            if not line:
                continue
            logs: List[str] = self.job["logs"]
            logs.append(line)
            if len(logs) > 300:
                del logs[: len(logs) - 300]

    def get_status(self) -> Dict[str, Any]:
        return {
            "version": get_git_version_info(),
            "last_check": self.last_check,
            "job": self.job,
        }

    async def check_remote(self, branch: str = "main") -> Dict[str, Any]:
        if not (BASE_DIR / ".git").exists():
            raise RuntimeError("Folder server ini tidak memiliki repositori Git (.git).")

        def _do_check() -> Dict[str, Any]:
            fetch = _run_git_sync(["fetch", "origin", branch], timeout=25.0)
            if fetch.returncode != 0:
                err = (fetch.stderr or fetch.stdout or "Gagal menghubungi GitHub.").strip()
                raise RuntimeError(f"Gagal cek GitHub: {err}")

            local_sha = _run_git_sync(["rev-parse", "--short", "HEAD"], timeout=5.0).stdout.strip()
            remote_sha = _run_git_sync(
                ["rev-parse", "--short", f"origin/{branch}"], timeout=5.0
            ).stdout.strip()
            cnt_out = _run_git_sync(
                ["rev-list", "--count", f"HEAD..origin/{branch}"], timeout=5.0
            ).stdout.strip()
            behind = int(cnt_out) if cnt_out.isdigit() else 0

            pending_raw = _run_git_sync(
                ["log", "--oneline", f"HEAD..origin/{branch}", "-n", "8"], timeout=5.0
            ).stdout.strip()
            pending = [ln.strip() for ln in pending_raw.splitlines() if ln.strip()]

            return {
                "checked_at": _utc_now(),
                "branch": branch,
                "local_commit": local_sha,
                "remote_commit": remote_sha,
                "behind_count": behind,
                "up_to_date": behind == 0 and local_sha == remote_sha,
                "pending_commits": pending,
            }

        res = await asyncio.to_thread(_do_check)
        self.last_check = res
        return res

    async def start_update(self, branch: str = "main") -> Dict[str, Any]:
        if self.is_running():
            raise RuntimeError("Proses update server masih sedang berjalan.")
        if not (BASE_DIR / ".git").exists():
            raise RuntimeError("Folder server ini bukan repositori Git (.git tidak ditemukan).")

        ver = get_git_version_info()
        is_linux = sys.platform.startswith("linux")
        self.job = {
            "status": "running",
            "step": "Menghubungi GitHub...",
            "progress": 5,
            "logs": [f"=== Mulai Update Server dari GitHub (origin/{branch}) ==="],
            "started_at": _utc_now(),
            "finished_at": None,
            "old_commit": ver.get("commit"),
            "new_commit": None,
            "will_restart": is_linux,
            "error": None,
        }
        self._task = asyncio.create_task(self._run_update_pipeline(branch=branch, is_linux=is_linux))
        return self.job

    async def _exec_step(self, cmd: List[str], cwd: Path, env: Optional[Dict[str, str]] = None) -> int:
        self._log(f"$ {' '.join(cmd)}")
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            cwd=str(cwd),
            env=env or _git_env(),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.STDOUT,
        )
        assert proc.stdout is not None
        while True:
            raw = await proc.stdout.readline()
            if not raw:
                break
            self._log(raw.decode("utf-8", errors="replace"))
        return await proc.wait()

    async def _run_update_pipeline(self, branch: str, is_linux: bool) -> None:
        git_exe = shutil.which("git") or "git"
        npm_exe = shutil.which("npm.cmd" if os.name == "nt" else "npm") or (
            "npm.cmd" if os.name == "nt" else "npm"
        )
        old_full = ""
        try:
            old_full = _run_git_sync(["rev-parse", "HEAD"], timeout=5.0).stdout.strip()

            # 1. Fetch latest commits from GitHub
            self.job["step"] = "Mengunduh pembaruan dari GitHub..."
            self.job["progress"] = 15
            rc = await self._exec_step([git_exe, "fetch", "origin", branch], cwd=BASE_DIR)
            if rc != 0:
                raise RuntimeError("Gagal mengunduh kode dari GitHub. Pastikan server terhubung ke internet.")

            # 2. Apply git update (conflict-proof reset on headless Linux Pi; safe ff-only on Windows dev if dirty)
            self.job["step"] = "Menerapkan kode terbaru..."
            self.job["progress"] = 30
            if is_linux:
                rc = await self._exec_step(
                    [git_exe, "reset", "--hard", f"origin/{branch}"], cwd=BASE_DIR
                )
            else:
                dirty = _run_git_sync(["status", "--porcelain"], timeout=5.0).stdout.strip()
                if dirty:
                    rc = await self._exec_step(
                        [git_exe, "pull", "--ff-only", "origin", branch], cwd=BASE_DIR
                    )
                else:
                    rc = await self._exec_step(
                        [git_exe, "reset", "--hard", f"origin/{branch}"], cwd=BASE_DIR
                    )
            if rc != 0:
                raise RuntimeError("Gagal memperbarui file repositori Git.")

            # 2b. ANTI-502 GUARD: Verifikasi syntax seluruh file Python backend sebelum restart!
            # Jika ada SyntaxError di repo, otomatis rollback ke commit sebelumnya agar server tetap hidup!
            self.job["step"] = "Memverifikasi integritas kode Python backend..."
            self.job["progress"] = 40
            py_files = [str(p) for p in sorted((BASE_DIR / "backend" / "app").glob("*.py"))]
            if py_files:
                rc_py = await self._exec_step([sys.executable, "-m", "py_compile", *py_files], cwd=BASE_DIR)
                if rc_py != 0:
                    if old_full and is_linux:
                        self._log("!!! Terdeteksi error syntax Python — membatalkan update (auto-rollback) agar web tidak 502 !!!")
                        await self._exec_step([git_exe, "reset", "--hard", old_full], cwd=BASE_DIR)
                    raise RuntimeError(
                        "Kode Python terbaru memiliki error syntax. Update dibatalkan otomatis (rollback) agar server tetap berjalan."
                    )

            new_short = _run_git_sync(["rev-parse", "--short", "HEAD"], timeout=5.0).stdout.strip()
            new_full = _run_git_sync(["rev-parse", "HEAD"], timeout=5.0).stdout.strip()
            self.job["new_commit"] = new_short

            changed_files: List[str] = []
            if old_full and new_full and old_full != new_full:
                diff_out = _run_git_sync(
                    ["diff", "--name-only", old_full, new_full], timeout=8.0
                ).stdout.strip()
                changed_files = [f.strip() for f in diff_out.splitlines() if f.strip()]

            # 3. Sync Python backend requirements if requirements.txt changed
            req_file = BASE_DIR / "backend" / "requirements.txt"
            if req_file.is_file() and (
                not changed_files or any("requirements.txt" in f for f in changed_files)
            ):
                self.job["step"] = "Memeriksa paket Python backend..."
                self.job["progress"] = 50
                rc = await self._exec_step(
                    [sys.executable, "-m", "pip", "install", "-r", str(req_file), "--quiet"],
                    cwd=BASE_DIR,
                )
                if rc != 0:
                    raise RuntimeError("Gagal memasang paket Python backend.")

            # 4. Rebuild Frontend React PWA
            frontend_dir = BASE_DIR / "frontend"
            if (frontend_dir / "package.json").is_file():
                need_npm_install = not (frontend_dir / "node_modules").is_dir() or any(
                    f.startswith("frontend/package") for f in changed_files
                )
                if need_npm_install:
                    self.job["step"] = "Memasang dependensi frontend (npm install)..."
                    self.job["progress"] = 62
                    rc = await self._exec_step(
                        [npm_exe, "install", "--no-audit", "--no-fund"], cwd=frontend_dir
                    )
                    if rc != 0:
                        raise RuntimeError("npm install gagal di folder frontend.")

                self.job["step"] = "Membangun ulang tampilan web (npm run build)..."
                self.job["progress"] = 78
                rc = await self._exec_step([npm_exe, "run", "build"], cwd=frontend_dir)
                if rc != 0:
                    raise RuntimeError("Build tampilan web (npm run build) gagal.")

            # 5. Final import smoke-test in subprocess BEFORE restarting systemd service
            self.job["step"] = "Uji muat modul backend (anti-502)..."
            self.job["progress"] = 92
            smoke_env = _git_env()
            smoke_env["PYTHONPATH"] = str(BASE_DIR / "backend")
            rc_smoke = await self._exec_step(
                [sys.executable, "-c", "import app.main; print('IMPORT_OK')"],
                cwd=BASE_DIR,
                env=smoke_env,
            )
            if rc_smoke != 0:
                if old_full and is_linux:
                    self._log("!!! Uji import backend gagal — auto-rollback agar server tidak 502 !!!")
                    await self._exec_step([git_exe, "reset", "--hard", old_full], cwd=BASE_DIR)
                raise RuntimeError(
                    "Backend gagal dimuat saat uji pra-restart. Update dibatalkan otomatis agar server tidak 502."
                )

            self.job["progress"] = 100
            self.job["status"] = "success"
            self.job["finished_at"] = _utc_now()
            if is_linux:
                udev_src = BASE_DIR / "deploy" / "raspberry-pi" / "99-esp32-no-reset.rules"
                if udev_src.is_file():
                    try:
                        subprocess.run(
                            ["sudo", "-n", "cp", str(udev_src), "/etc/udev/rules.d/99-esp32-no-reset.rules"],
                            capture_output=True,
                            timeout=5.0,
                        )
                        subprocess.run(
                            ["sudo", "-n", "udevadm", "control", "--reload-rules"],
                            capture_output=True,
                            timeout=5.0,
                        )
                        self._log("Aturan udev anti-reset USB ESP32 diterapkan.")
                    except Exception:
                        pass

                # Pasang / perbarui service Auto-Hotspot Fallback SmartGreenhouse otomatis saat OTA update
                fallback_svc = BASE_DIR / "deploy" / "raspberry-pi" / "smartgh-wifi-fallback.service"
                fallback_sh = BASE_DIR / "deploy" / "raspberry-pi" / "wifi-hotspot-fallback.sh"
                if fallback_svc.is_file() and fallback_sh.is_file():
                    try:
                        # Pastikan dnsmasq tersedia di /usr/sbin/dnsmasq agar DHCP Hotspot pasti berjalan
                        subprocess.run(
                            [
                                "sudo",
                                "-n",
                                "bash",
                                "-c",
                                "if [ ! -x /usr/sbin/dnsmasq ] && ! command -v dnsmasq >/dev/null 2>&1; then "
                                "apt-get update -qq && apt-get install -y -qq dnsmasq-base; fi",
                            ],
                            capture_output=True,
                            timeout=60.0,
                        )
                        svc_content = fallback_svc.read_text(encoding="utf-8").replace("__REPO_DIR__", str(BASE_DIR))
                        subprocess.run(["chmod", "+x", str(fallback_sh)], capture_output=True, timeout=5.0)
                        subprocess.run(
                            ["sudo", "-n", "tee", "/etc/systemd/system/smartgh-wifi-fallback.service"],
                            input=svc_content,
                            text=True,
                            capture_output=True,
                            timeout=5.0,
                        )
                        # Sinkronkan konfigurasi DNS Hotspot offline (termasuk opt-out DoH agar smartgh.web.id tembus lokal)
                        hotspot_dns = (
                            "address=/smartgh.web.id/10.42.0.1\n"
                            "address=/www.smartgh.web.id/10.42.0.1\n"
                            "address=/smartgh.local/10.42.0.1\n"
                            "address=/smartgh/10.42.0.1\n"
                            "address=/use-application-dns.net/\n"
                            "address=/mask.icloud.com/\n"
                            "address=/mask-h2.icloud.com/\n"
                            "local-ttl=5\n"
                        )
                        subprocess.run(
                            [
                                "sudo",
                                "-n",
                                "bash",
                                "-c",
                                "mkdir -p /etc/NetworkManager/dnsmasq-shared.d && cat > /etc/NetworkManager/dnsmasq-shared.d/smartgh-hotspot.conf",
                            ],
                            input=hotspot_dns,
                            text=True,
                            capture_output=True,
                            timeout=5.0,
                        )
                        # Tambahkan blok HTTP lokal (10.42.0.1 & smartgh.local) ke Caddyfile jika belum ada
                        subprocess.run(
                            [
                                "sudo",
                                "-n",
                                "bash",
                                "-c",
                                "if [ -f /etc/caddy/Caddyfile ] && ! grep -q '10.42.0.1' /etc/caddy/Caddyfile; then "
                                "printf '\\nhttp://10.42.0.1, http://smartgh.local, http://smartgh {\\n    reverse_proxy 127.0.0.1:8000\\n}\\n' >> /etc/caddy/Caddyfile && "
                                "systemctl reload caddy 2>/dev/null || systemctl restart caddy 2>/dev/null || true; fi",
                            ],
                            capture_output=True,
                            timeout=10.0,
                        )
                        # Jika firewall UFW aktif, izinkan DHCP (67/udp), DNS (53), HTTP/HTTPS/8000, dan subnet Hotspot 10.42.0.0/24
                        subprocess.run(
                            [
                                "sudo",
                                "-n",
                                "bash",
                                "-c",
                                "if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -qi 'Status: active'; then "
                                "ufw allow in on wlan0 to any port 67 proto udp >/dev/null 2>&1 || true; "
                                "ufw allow in on wlan0 to any port 53 >/dev/null 2>&1 || true; "
                                "ufw allow from 10.42.0.0/24 >/dev/null 2>&1 || true; "
                                "ufw allow 80/tcp >/dev/null 2>&1 || true; "
                                "ufw allow 443/tcp >/dev/null 2>&1 || true; "
                                "ufw allow 8000/tcp >/dev/null 2>&1 || true; fi",
                            ],
                            capture_output=True,
                            timeout=15.0,
                        )
                        subprocess.run(["sudo", "-n", "systemctl", "daemon-reload"], capture_output=True, timeout=8.0)
                        subprocess.run(
                            ["sudo", "-n", "systemctl", "enable", "smartgh-wifi-fallback.service"],
                            capture_output=True,
                            timeout=8.0,
                        )
                        subprocess.run(
                            ["sudo", "-n", "systemctl", "restart", "--no-block", "smartgh-wifi-fallback.service"],
                            capture_output=True,
                            timeout=8.0,
                        )
                        self._log("Service Auto-Hotspot & DNS Lokal (SmartGreenhouse) diperbarui.")
                    except Exception:
                        pass

                self.job["step"] = "Update selesai! Merestart service secara halus..."
                self._log(
                    f"=== UPDATE BERHASIL KE COMMIT {new_short} — MERESTART SERVICE (--no-block) ==="
                )
                await asyncio.sleep(1.5)
                self._trigger_linux_restart()
            else:
                self.job["step"] = f"Update selesai (commit {new_short})."
                self._log(f"=== UPDATE BERHASIL KE COMMIT {new_short} ===")
        except Exception as exc:
            logger.warning("System update failed: %s", exc)
            self.job["status"] = "error"
            self.job["step"] = "Update gagal"
            self.job["error"] = str(exc)
            self.job["finished_at"] = _utc_now()
            self._log(f"=== GAGAL: {exc} ===")

    def _trigger_linux_restart(self) -> None:
        """Non-blocking systemd restart so uvicorn never deadlocks on its own event loop."""
        try:
            subprocess.Popen(
                [
                    "sudo",
                    "-n",
                    "systemctl",
                    "restart",
                    "--no-block",
                    "smart-greenhouse-backend.service",
                ],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            return
        except Exception:
            pass
        os.kill(os.getpid(), signal.SIGTERM)
