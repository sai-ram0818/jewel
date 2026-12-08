"""Request dependencies: JSON body, client IP, and the two session cookies.

  sj_sid   - the store admin session (store_sessions table). The only sign-in the UI uses.
  igii_sid - a lab user session (Postgres), from POST /api/auth/login.

One sign-in opens both halves: a request with a valid store cookie but no lab
cookie is mapped to the lab user with the same email (created on first use)."""
from __future__ import annotations

import json
import secrets
import time
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl

from fastapi import Depends, Request, Response

from . import db
from .config import PROD, SESSION_DAYS, SESSION_REFRESH_SECONDS
from .errors import forbidden, unauthorized
from .security import hash_lab_password, new_token, sha256
from .store_db import now_iso, store

STORE_COOKIE = "sj_sid"
LAB_COOKIE = "igii_sid"


# ------------------------------------------------------------------ body
async def body(request: Request) -> dict:
    """The request body as a dict: JSON or urlencoded; {} when empty or invalid."""
    raw = await request.body()
    if not raw:
        return {}
    ctype = request.headers.get("content-type", "")
    try:
        if "application/x-www-form-urlencoded" in ctype:
            return dict(parse_qsl(raw.decode()))
        data = json.loads(raw)
    except (ValueError, UnicodeDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def client_ip(request: Request) -> str:
    fwd = request.headers.get("x-forwarded-for")
    if fwd:
        return fwd.split(",")[0].strip()
    return request.client.host if request.client else "anon"


def _set_cookie(response: Response, name: str, token: str) -> None:
    response.set_cookie(
        name, token, max_age=SESSION_DAYS * 86400, path="/",
        httponly=True, samesite="lax", secure=PROD,
    )


# ----------------------------------------------------------- store side
def _expiry_ms() -> int:
    return int(time.time() * 1000) + SESSION_DAYS * 86_400_000


def create_store_session(request: Request, response: Response, admin_id: int) -> None:
    """A new signed-in device. It stays signed in until its user signs out or an admin removes it."""
    token = new_token()
    now = now_iso()
    store.run(
        """INSERT INTO store_sessions (token_hash, role, subject_id, created_at, expires_ms, user_agent, ip, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
        sha256(token), "admin", admin_id, now, _expiry_ms(),
        (request.headers.get("user-agent") or "")[:300], client_ip(request), now,
    )
    _set_cookie(response, STORE_COOKIE, token)


def destroy_store_session(request: Request, response: Response) -> None:
    token = request.cookies.get(STORE_COOKIE)
    if token:
        store.run("DELETE FROM store_sessions WHERE token_hash = ?", sha256(token))
    response.delete_cookie(STORE_COOKIE, path="/")


def store_principal(request: Request) -> dict | None:
    """The signed-in store admin, or None. Cached on request.state (with the session row)."""
    if hasattr(request.state, "store_admin"):
        return request.state.store_admin
    admin = None
    token = request.cookies.get(STORE_COOKIE)
    if token:
        s = store.get("SELECT * FROM store_sessions WHERE token_hash = ?", sha256(token))
        if s:
            if s["expires_ms"] < time.time() * 1000 or s["role"] != "admin":
                store.run("DELETE FROM store_sessions WHERE token_hash = ?", s["token_hash"])
            else:
                a = store.get("SELECT id, email, name, created_at, last_login_at FROM admins WHERE id = ?", s["subject_id"])
                admin = {"role": "admin", **a} if a else None
                if admin:
                    request.state.store_session = s
    request.state.store_admin = admin
    return admin


def _keep_alive(request: Request, response: Response) -> None:
    """Slide the session forward (server expiry + cookie), at most every few hours, so a device
    that keeps being used is never signed out. Also records when/where it was last seen."""
    s = getattr(request.state, "store_session", None)
    token = request.cookies.get(STORE_COOKIE)
    if not s or not token:
        return
    last = s.get("last_seen_at") or s.get("created_at") or ""
    try:
        age = time.time() - datetime.fromisoformat(last.replace("Z", "+00:00")).timestamp()
    except ValueError:
        age = SESSION_REFRESH_SECONDS
    if age < SESSION_REFRESH_SECONDS:
        return
    store.run("UPDATE store_sessions SET expires_ms = ?, last_seen_at = ?, ip = ?, user_agent = COALESCE(NULLIF(?, ''), user_agent) "
              "WHERE token_hash = ?", _expiry_ms(), now_iso(), client_ip(request),
              (request.headers.get("user-agent") or "")[:300], s["token_hash"])
    _set_cookie(response, STORE_COOKIE, token)


def current_session_id(request: Request) -> int | None:
    s = getattr(request.state, "store_session", None)
    return s["id"] if s else None


def require_store_admin(request: Request, response: Response) -> dict:
    p = store_principal(request)
    if not p:
        raise unauthorized("Please sign in to continue.")
    _keep_alive(request, response)
    return p


# ------------------------------------------------------------- lab side
def create_lab_session(response: Response, user: dict) -> None:
    token = new_token()
    db.execute(
        "INSERT INTO sessions (token_hash, user_id, lab_id, expires_at) VALUES (%s,%s,%s,%s)",
        [sha256(token), user["id"], user["lab_id"], datetime.now(timezone.utc) + timedelta(days=SESSION_DAYS)],
    )
    _set_cookie(response, LAB_COOKIE, token)


def destroy_lab_session(request: Request, response: Response) -> None:
    token = request.cookies.get(LAB_COOKIE)
    if token:
        db.execute("DELETE FROM sessions WHERE token_hash = %s", [sha256(token)])
    response.delete_cookie(LAB_COOKIE, path="/")


def _lab_user_for_store_admin(admin: dict) -> dict | None:
    email = str(admin.get("email") or "").lower()
    if not email:
        return None
    found = db.one(
        """SELECT id, lab_id, username, display_name, role, is_active
             FROM users WHERE lower(email) = %s AND is_active LIMIT 1""", [email],
    )
    if found:
        return found
    lab = db.one("SELECT id FROM labs ORDER BY id LIMIT 1")
    if not lab:
        return None
    return db.one(
        """INSERT INTO users (lab_id, username, display_name, email, password_hash, role)
           VALUES (%s,%s,%s,%s,%s,'admin')
           ON CONFLICT (lab_id, username) DO UPDATE SET email = EXCLUDED.email
           RETURNING id, lab_id, username, display_name, role, is_active""",
        [lab["id"], email, admin.get("name") or email, email, hash_lab_password(secrets.token_hex(24))],
    )


def lab_user(request: Request) -> dict | None:
    """The lab user for this request, or None. Never raises."""
    if hasattr(request.state, "lab_user"):
        return request.state.lab_user
    user = None
    try:
        token = request.cookies.get(LAB_COOKIE)
        if token:
            row = db.one(
                """SELECT u.id, u.lab_id, u.username, u.display_name, u.role, u.is_active
                     FROM sessions s JOIN users u ON u.id = s.user_id
                    WHERE s.token_hash = %s AND s.expires_at > now()""", [sha256(token)],
            )
            if row and row["is_active"]:
                user = row
        if not user:
            admin = store_principal(request)
            if admin:
                user = _lab_user_for_store_admin(admin)
    except Exception as err:  # noqa: BLE001 - a lookup failure means "not signed in"
        print("auth lookup failed:", err)
        user = None
    request.state.lab_user = user
    return user


def require_auth(request: Request) -> dict:
    user = lab_user(request)
    if not user:
        raise unauthorized()
    return user


def require_admin(user: dict = Depends(require_auth)) -> dict:
    if user["role"] != "admin":
        raise forbidden("Requires role: admin")
    return user


def audit(user: dict | None, entity: str, entity_id, action: str, diff=None) -> None:
    """Best-effort audit entry; a failure never breaks the response."""
    lab_id = user and user.get("lab_id")
    if not lab_id:
        return
    try:
        db.execute(
            "INSERT INTO audit_log (lab_id, user_id, entity, entity_id, action, diff) VALUES (%s,%s,%s,%s,%s,%s)",
            [lab_id, user.get("id"), entity, str(entity_id), action, json.dumps(diff, default=str) if diff is not None else None],
        )
    except Exception as err:  # noqa: BLE001
        print("audit write failed:", err)
