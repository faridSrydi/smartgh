"""One-Click GitHub OTA Server Updater for headless Raspberry Pi 5 deployments.

Supports:
1. Reading current local Git commit / branch / timestamp.
2. Checking remote GitHub (`origin/main`) for new commits without interactive prompts.
3. Pulling latest code, updating Python dependencies, rebuilding React PWA (`frontend/dist`),
   and cleanly restarting `smart-greenhouse-backend.service` while preserving SQLite DB (`data/`).
"""

from __future__ import annotations

import asyncio
import logging
import os
import shutil
import signal
import subprocess
import sys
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


class SystemUpdateManager:
    """Manages one background OTA update job with live console log streaming."""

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
                # Untracked/ignored files (SQLite DB in data/, .venv/, node_modules/) remain 100% untouched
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

            new_short = _run_git_sync(["rev-parse", "--short", "HEAD"], timeout=5.0).stdout.strip()
            new_full = _run_git_sync(["rev-parse", "HEAD"], timeout=5.0).stdout.strip()
            self.job["new_commit"] = new_short

            changed_files: List[str] = []
            if old_full and new_full and old_full != new_full:
                diff_out = _run_git_sync(
                    ["diff", "--name-only", old_full, new_full], timeout=8.0
                ).stdout.strip()
                changed_files = [f.strip() for f in diff_out.splitlines() if f.strip()]

            # 3. Sync Python backend requirements if requirements.txt exists
            req_file = BASE_DIR / "backend" / "requirements.txt"
            if req_file.is_file() and (
                not changed_files or any("requirements.txt" in f for f in changed_files)
            ):
                self.job["step"] = "Memeriksa paket Python backend..."
                self.job["progress"] = 45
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
                    self.job["progress"] = 60
                    rc = await self._exec_step(
                        [npm_exe, "install", "--no-audit", "--no-fund"], cwd=frontend_dir
                    )
                    if rc != 0:
                        raise RuntimeError("npm install gagal di folder frontend.")

                self.job["step"] = "Membangun ulang tampilan web (npm run build)..."
                self.job["progress"] = 75
                rc = await self._exec_step([npm_exe, "run", "build"], cwd=frontend_dir)
                if rc != 0:
                    raise RuntimeError("Build tampilan web (npm run build) gagal.")

            self.job["progress"] = 100
            self.job["status"] = "success"
            self.job["finished_at"] = _utc_now()
            if is_linux:
                # Pasang aturan udev anti-reset ESP32 bila tersedia (cegah ModemManager & HUPCL)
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

                self.job["step"] = "Update selesai! Merestart service Raspberry Pi..."
                self._log(
                    f"=== UPDATE BERHASIL KE COMMIT {new_short} — MERESTART SERVICE DALAM 2 DETIK ==="
                )
                await asyncio.sleep(1.8)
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
        """Restart systemd service cleanly; falls back to SIGTERM (systemd Restart=always revives in 3s)."""
        try:
            res = subprocess.run(
                ["sudo", "-n", "systemctl", "restart", "smart-greenhouse-backend.service"],
                capture_output=True,
                timeout=5.0,
            )
            if res.returncode == 0:
                return
        except Exception:
            pass
        os.kill(os.getpid(), signal.SIGTERM)
