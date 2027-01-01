"""Lightweight HMAC-SHA256 session authentication for Smart Greenhouse."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from typing import Optional

from fastapi import Request, WebSocket

from .database import Database

COOKIE_NAME = "smartgh_session"
SESSION_TTL_S = 365 * 24 * 3600  # 1 year (sliding refresh keeps active devices logged in)

ADMIN_USERNAME = os.getenv("ADMIN_USERNAME", "admin")
ADMIN_PASSWORD = os.getenv("ADMIN_PASSWORD", "smartgh423")


def get_or_create_secret(db: Database) -> str:
    env_secret = os.getenv("AUTH_SECRET")
    if env_secret:
        return env_secret
    with db.connect() as conn:
        row = conn.execute(
            "SELECT value FROM system_settings WHERE key = 'auth_secret'"
        ).fetchone()
        if row and row["value"]:
            return str(row["value"])
        new_secret = secrets.token_hex(32)
        conn.execute(
            "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('auth_secret', ?)",
            (new_secret,),
        )
        return new_secret


def verify_credentials(username: str, password: str) -> bool:
    u_ok = hmac.compare_digest(username.strip(), ADMIN_USERNAME)
    p_ok = hmac.compare_digest(password, ADMIN_PASSWORD)
    return u_ok and p_ok


def create_session_token(username: str, secret: str) -> str:
    payload = {
        "u": username,
        "exp": int(time.time()) + SESSION_TTL_S,
    }
    raw = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(secret.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_session_token(token: Optional[str], secret: str) -> Optional[str]:
    if not token or "." not in token:
        return None
    parts = token.split(".", 1)
    if len(parts) != 2:
        return None
    b64, sig = parts
    expected = hmac.new(secret.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        padded = b64 + "=" * (-len(b64) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded).decode("utf-8"))
        if int(data.get("exp", 0)) < int(time.time()):
            return None
        return str(data.get("u") or "")
    except Exception:
        return None


def extract_token_from_request(request: Request) -> Optional[str]:
    cookie_tok = request.cookies.get(COOKIE_NAME)
    if cookie_tok:
        return cookie_tok
    auth_hdr = request.headers.get("authorization") or ""
    if auth_hdr.lower().startswith("bearer "):
        return auth_hdr[7:].strip()
    return None


def verify_request_user(request: Request, secret: str) -> Optional[str]:
    """Authenticate using either session cookie or Bearer header (prevents stale cookie shadowing)."""
    candidates = []
    cookie_tok = request.cookies.get(COOKIE_NAME)
    if cookie_tok:
        candidates.append(cookie_tok)
    auth_hdr = request.headers.get("authorization") or ""
    if auth_hdr.lower().startswith("bearer "):
        bearer_tok = auth_hdr[7:].strip()
        if bearer_tok and bearer_tok not in candidates:
            candidates.append(bearer_tok)
    for tok in candidates:
        user = verify_session_token(tok, secret)
        if user:
            return user
    return None


def extract_token_from_websocket(ws: WebSocket) -> Optional[str]:
    cookie_tok = ws.cookies.get(COOKIE_NAME)
    if cookie_tok:
        return cookie_tok
    qp = ws.query_params.get("token")
    if qp:
        return qp
    return None


def verify_websocket_user(ws: WebSocket, secret: str) -> Optional[str]:
    """Authenticate WebSocket using either session cookie or ?token= query param."""
    candidates = []
    cookie_tok = ws.cookies.get(COOKIE_NAME)
    if cookie_tok:
        candidates.append(cookie_tok)
    qp = ws.query_params.get("token")
    if qp and qp not in candidates:
        candidates.append(qp)
    for tok in candidates:
        user = verify_session_token(tok, secret)
        if user:
            return user
    return None
