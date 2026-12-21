"""Store sign-in and the store dashboard (/api/store/*)."""
from __future__ import annotations

import secrets
import time
from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Request, Response

from ..config import DEFAULT_CC, GOLD_RATES
from ..deps import (STORE_COOKIE, body, client_ip, create_store_session, current_session_id, destroy_store_session,
                    require_admin, require_store_admin)
from ..errors import HttpError, bad_request, not_found
from ..security import DUMMY_STORE_HASH, SlidingWindow, sha256, verify_store_password
from ..lib import totp as totp_lib
from ..services import twofactor
from ..services.mailer import MailError, send_login_code
from ..store_db import now_iso, store, today

router = APIRouter(prefix="/api/store")
_limiter = SlidingWindow()


def product_price(p: dict) -> int:
    rate = GOLD_RATES.get(p["purity"]) or GOLD_RATES.get("22K") or 0
    return round(p["weight_g"] * rate * 1.14 + p["stone_value"])  # 14% making charges


def log_event(request: Request, identifier: str, success: bool, detail: str | None = None, method: str = "password") -> None:
    store.run(
        "INSERT INTO login_events (role, identifier, method, success, detail, ip, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        "admin", identifier, method, 1 if success else 0, detail, client_ip(request), today(), now_iso(),
    )


@router.get("/config")
def store_config():
    return {"defaultCountryCode": DEFAULT_CC, "staffOnly": True}


def _second_factor_gate(request: Request, email: str, admin: dict, code) -> dict | None:
    """None when the admin has no authenticator app or gave a valid code. Otherwise {needTotp} (no code yet)
    or a 401. Call it only after the first factor (password / email code) has been checked."""
    full = twofactor.row(admin["id"])
    if not twofactor.is_enabled(full):
        return None
    if not str(code or "").strip():
        return {"ok": False, "needTotp": True}
    if not _limiter.allow("totp:" + email, 6, 5 * 60) or not _limiter.allow("totp-ip:" + client_ip(request), 20, 5 * 60):
        raise HttpError(429, "Too many attempts. Please wait 5 minutes.")
    if not twofactor.check(full, code):
        log_event(request, email, False, "wrong authenticator code")
        raise HttpError(401, "Invalid authenticator code. Try again, or use a recovery code.")
    return None


@router.post("/auth/admin")
def admin_login(request: Request, response: Response, b: dict = Depends(body)):
    if not _limiter.allow("admin:" + client_ip(request), 6, 5 * 60):
        raise HttpError(429, "Too many sign-in attempts. Please wait 5 minutes.")
    email = str(b.get("email") or "").strip().lower()
    password = str(b.get("password") or "")
    if not email or not password:
        raise bad_request("Enter your admin email and password.")

    admin = store.get("SELECT * FROM admins WHERE email = ?", email)
    if admin and admin["password_hash"]:
        ok = verify_store_password(password, admin["password_hash"])
    else:
        verify_store_password(password, DUMMY_STORE_HASH)  # same timing whether or not the account exists
        ok = False
    if not ok:
        detail = "not an admin" if not admin else ("password sign-in not enabled" if not admin["password_hash"] else "wrong password")
        log_event(request, email, False, detail)
        raise HttpError(401, "Invalid credentials. Only authorised admin accounts can sign in here.")
    gate = _second_factor_gate(request, email, admin, b.get("totp"))
    if gate:
        return gate
    store.run("UPDATE admins SET last_login_at = ? WHERE id = ?", now_iso(), admin["id"])
    log_event(request, email, True)
    create_store_session(request, response, admin["id"])
    return {"ok": True, "redirect": "/dashboard"}


# ----------------------------------------------------------- email codes (OTP)
OTP_MINUTES = 10
OTP_MAX_ATTEMPTS = 5
OTP_RESEND_SECONDS = 30


@router.post("/auth/otp/request")
def otp_request(request: Request, b: dict = Depends(body)):
    email = str(b.get("email") or "").strip().lower()
    if not email or "@" not in email:
        raise bad_request("Enter your admin email.")
    if not _limiter.allow("otp-req:" + client_ip(request), 5, 15 * 60) or not _limiter.allow("otp-req:" + email, 5, 60 * 60):
        raise HttpError(429, "Too many code requests. Please wait a few minutes.")
    reply = {"ok": True, "resendIn": OTP_RESEND_SECONDS,
             "message": "If this email belongs to a staff account, a 6-digit code is on its way."}

    admin = store.get("SELECT id, email, name FROM admins WHERE email = ?", email)
    if not admin:
        log_event(request, email, False, "code requested: not an admin", "otp")
        return reply  # same answer, so the form can't be used to find accounts
    now_ms = int(time.time() * 1000)
    prev = store.get("SELECT sent_ms FROM login_codes WHERE email = ?", email)
    if prev and now_ms - prev["sent_ms"] < OTP_RESEND_SECONDS * 1000:
        return reply

    code = f"{secrets.randbelow(1_000_000):06d}"
    try:
        send_login_code(email, admin["name"], code, OTP_MINUTES)
    except MailError as err:
        print("login code email failed:", err)
        log_event(request, email, False, "code email failed", "otp")
        raise HttpError(502, "We couldn't send the code right now. Please try again shortly.")
    store.run(
        "INSERT INTO login_codes (email, code_hash, expires_ms, attempts, sent_ms) VALUES (?, ?, ?, 0, ?) "
        "ON CONFLICT(email) DO UPDATE SET code_hash = excluded.code_hash, expires_ms = excluded.expires_ms, "
        "attempts = 0, sent_ms = excluded.sent_ms",
        email, sha256(email + ":" + code), now_ms + OTP_MINUTES * 60_000, now_ms,
    )
    return reply


@router.post("/auth/otp/verify")
def otp_verify(request: Request, response: Response, b: dict = Depends(body)):
    if not _limiter.allow("otp-ver:" + client_ip(request), 10, 5 * 60):
        raise HttpError(429, "Too many attempts. Please wait 5 minutes.")
    email = str(b.get("email") or "").strip().lower()
    code = "".join(ch for ch in str(b.get("code") or "") if ch.isdigit())
    if not email or len(code) != 6:
        raise bad_request("Enter the 6-digit code from your email.")

    row = store.get("SELECT * FROM login_codes WHERE email = ?", email)
    now_ms = int(time.time() * 1000)
    if not row or row["expires_ms"] < now_ms or row["attempts"] >= OTP_MAX_ATTEMPTS:
        if row:
            store.run("DELETE FROM login_codes WHERE email = ?", email)
        log_event(request, email, False, "code expired or missing", "otp")
        raise HttpError(401, "This code has expired. Request a new one.")
    if not secrets.compare_digest(row["code_hash"], sha256(email + ":" + code)):
        store.run("UPDATE login_codes SET attempts = attempts + 1 WHERE email = ?", email)
        left = OTP_MAX_ATTEMPTS - row["attempts"] - 1
        log_event(request, email, False, "wrong code", "otp")
        raise HttpError(401, f"Incorrect code. {left} attempt{'' if left == 1 else 's'} left." if left > 0
                        else "Too many wrong codes. Request a new one.")

    admin = store.get("SELECT id FROM admins WHERE email = ?", email)
    if not admin:  # account removed after the code was sent
        store.run("DELETE FROM login_codes WHERE email = ?", email)
        raise HttpError(401, "This account no longer has access.")
    # With an authenticator app, the email code stays valid until the app code is also right.
    gate = _second_factor_gate(request, email, admin, b.get("totp"))
    if gate:
        return gate
    store.run("DELETE FROM login_codes WHERE email = ?", email)
    store.run("UPDATE admins SET last_login_at = ? WHERE id = ?", now_iso(), admin["id"])
    log_event(request, email, True, None, "otp")
    create_store_session(request, response, admin["id"])
    return {"ok": True, "redirect": "/dashboard"}


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    destroy_store_session(request, response)
    return {"ok": True}


@router.get("/me")
def me(admin: dict = Depends(require_store_admin)):
    return {"me": admin}


# ---------------------------------------------------------------- devices
# Every sign-in is a "device". It stays signed in until its user signs out here (or from the
# device itself), or an administrator removes it.
DEVICE_COLS = "s.id, s.user_agent, s.ip, s.created_at, s.last_seen_at"


def _devices(where: str, *args) -> list[dict]:
    return store.all(f"""SELECT {DEVICE_COLS}, a.id AS admin_id, a.name AS admin_name, a.email AS admin_email
                           FROM store_sessions s JOIN admins a ON a.id = s.subject_id
                          WHERE s.role = 'admin' AND {where}
                          ORDER BY COALESCE(s.last_seen_at, s.created_at) DESC""", *args)


def _mark(rows: list[dict], request: Request) -> list[dict]:
    cur = current_session_id(request)
    return [{**r, "current": r["id"] == cur} for r in rows]


def _sign_out_device(request: Request, response: Response, device_id: int, where: str = "1=1", *args) -> dict:
    gone = store.run(f"DELETE FROM store_sessions WHERE id = ? AND {where}", device_id, *args)
    if not gone:
        raise not_found("That device is not signed in.")
    current = device_id == current_session_id(request)
    if current:
        response.delete_cookie(STORE_COOKIE, path="/")
    return {"ok": True, "signedOutThisDevice": current}


@router.get("/devices")
def my_devices(request: Request, admin: dict = Depends(require_store_admin)):
    return {"devices": _mark(_devices("s.subject_id = ?", admin["id"]), request)}


@router.delete("/devices/{device_id}")
def sign_out_my_device(device_id: int, request: Request, response: Response, admin: dict = Depends(require_store_admin)):
    return _sign_out_device(request, response, device_id, "subject_id = ?", admin["id"])


# Administrators (lab role "admin") see and can remove every staff member's devices.
@router.get("/admin/devices")
def all_devices(request: Request, admin: dict = Depends(require_store_admin), _lab_admin: dict = Depends(require_admin)):
    return {"devices": _mark(_devices("1=1"), request)}


@router.delete("/admin/devices/{device_id}")
def remove_device(device_id: int, request: Request, response: Response, admin: dict = Depends(require_store_admin),
                  _lab_admin: dict = Depends(require_admin)):
    return _sign_out_device(request, response, device_id)


@router.post("/admin/admins/{admin_id}/sign-out-all")
def sign_out_everywhere(admin_id: int, request: Request, admin: dict = Depends(require_store_admin),
                        _lab_admin: dict = Depends(require_admin)):
    """Remove every device of one staff member, except the one making this request."""
    n = store.run("DELETE FROM store_sessions WHERE subject_id = ? AND id <> ?", admin_id, current_session_id(request) or 0)
    return {"ok": True, "removed": n}


@router.get("/dashboard")
def dashboard(admin: dict = Depends(require_store_admin)):
    d = today()
    products = [{**p, "price": product_price(p)} for p in store.all("SELECT * FROM products ORDER BY id")]
    days = [(datetime.now() - timedelta(days=i)).strftime("%Y-%m-%d") for i in range(6, -1, -1)]
    per_day = {r["day"]: r["n"] for r in store.all(
        """SELECT created_day AS day, COUNT(*) AS n FROM rc_documents
            WHERE archived_at IS NULL AND created_day >= ? GROUP BY created_day""", days[0])}
    last7 = [{"day": k, "docs": per_day.get(k, 0)} for k in days]

    # One round trip for all the counters (Neon is a network hop away).
    stats = store.get("""
        SELECT
          (SELECT COUNT(*) FROM rc_documents WHERE archived_at IS NULL) AS "docsTotal",
          (SELECT COUNT(*) FROM rc_documents WHERE archived_at IS NULL AND created_day = ?) AS "docsToday",
          (SELECT COUNT(*) FROM rc_documents WHERE archived_at IS NULL AND status = 'pending') AS "pending",
          (SELECT COUNT(*) FROM rc_documents WHERE archived_at IS NULL AND status = 'delivered') AS "delivered",
          (SELECT COUNT(*) FROM rc_documents WHERE archived_at IS NULL AND status = 'pending'
              AND delivery_date IS NOT NULL AND delivery_date < ?) AS "overdue",
          (SELECT COALESCE(SUM(total_amount),0) FROM rc_documents WHERE archived_at IS NULL AND status = 'pending') AS "pendingValue",
          (SELECT COUNT(*) FROM rc_customers) AS "customers",
          (SELECT COUNT(*) FROM rc_customers WHERE substr(created_at,1,10) = ?) AS "newCustomersToday",
          (SELECT COUNT(*) FROM showcase WHERE status = 'active') AS "showcaseLive",
          (SELECT COUNT(*) FROM showcase) AS "showcaseTotal",
          (SELECT COUNT(*) FROM uploads) AS "photos",
          (SELECT COUNT(*) FROM login_events WHERE day = ? AND success = 1) AS "loginsToday",
          (SELECT COUNT(*) FROM login_events WHERE day = ? AND success = 0) AS "failedToday"
        """, d, d, d, d, d)

    return {
        "me": admin,
        "goldRates": GOLD_RATES,
        "products": products,
        "stats": {
            **stats,
            "inventoryValue": sum(p["price"] * p["stock"] for p in products),
            "pieces": sum(p["stock"] for p in products),
            "last7": last7,
        },
        "recentDocs": store.all("""SELECT d.id, d.doc_no, d.doc_type, d.status, d.total_amount, d.created_at, d.delivery_date,
                c.name AS customer_name, c.phone AS customer_phone
              FROM rc_documents d JOIN rc_customers c ON c.id = d.customer_id
              WHERE d.archived_at IS NULL ORDER BY d.id DESC LIMIT 8"""),
        "customers": store.all("""SELECT c.id, c.name, c.phone, c.email, c.address, c.notes, c.created_at,
                (SELECT COUNT(*) FROM rc_documents x WHERE x.customer_id = c.id) AS doc_count,
                (SELECT COALESCE(SUM(x.total_amount),0) FROM rc_documents x WHERE x.customer_id = c.id) AS total_value,
                (SELECT MAX(x.created_at) FROM rc_documents x WHERE x.customer_id = c.id) AS last_doc_at
              FROM rc_customers c ORDER BY c.id DESC LIMIT 500"""),
        "activity": store.all("SELECT role, identifier, method, success, detail, created_at FROM login_events ORDER BY id DESC LIMIT 50"),
        "admins": store.all("SELECT email, name, created_at, last_login_at FROM admins ORDER BY id"),
    }


# ------------------------------------------------------ authenticator app (2FA)
@router.get("/2fa")
def twofa_status(admin: dict = Depends(require_store_admin)):
    a = twofactor.row(admin["id"])
    return {"enabled": twofactor.is_enabled(a), "recoveryLeft": len(twofactor.recovery_hashes(a)) if twofactor.is_enabled(a) else 0}


@router.post("/2fa/setup")
def twofa_setup(admin: dict = Depends(require_store_admin)):
    """Start (or restart) setup. Nothing changes at sign-in until /2fa/enable succeeds."""
    if twofactor.is_enabled(twofactor.row(admin["id"])):
        raise bad_request("The authenticator app is already on. Turn it off first to set up a new one.")
    secret = totp_lib.new_secret()
    store.run("UPDATE admins SET totp_secret = ?, totp_enabled = 0, totp_last_step = NULL WHERE id = ?", twofactor.seal(secret), admin["id"])
    return {"secret": secret, "uri": totp_lib.otpauth_uri(secret, admin["email"])}


@router.post("/2fa/enable")
def twofa_enable(request: Request, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    if not _limiter.allow("totp-setup:" + str(admin["id"]), 8, 10 * 60):
        raise HttpError(429, "Too many attempts. Please wait a few minutes.")
    a = twofactor.row(admin["id"])
    secret = twofactor.unseal(a.get("totp_secret")) if a else None
    if twofactor.is_enabled(a) or not secret:
        raise bad_request("Start the setup first.")
    step = totp_lib.verify(secret, b.get("code"))
    if step is None:
        raise bad_request("That code is not right. Check the app and try again.")
    store.run("UPDATE admins SET totp_enabled = 1, totp_last_step = ? WHERE id = ?", step, admin["id"])
    codes = twofactor.issue_recovery(admin["id"])
    log_event(request, admin["email"], True, "authenticator app turned on")
    return {"ok": True, "recoveryCodes": codes}


def _need_valid_code(admin: dict, code) -> dict:
    if not _limiter.allow("totp-manage:" + str(admin["id"]), 8, 10 * 60):
        raise HttpError(429, "Too many attempts. Please wait a few minutes.")
    a = twofactor.row(admin["id"])
    if not twofactor.is_enabled(a):
        raise bad_request("The authenticator app is not on.")
    if not twofactor.check(a, code):
        raise bad_request("That code is not right.")
    return a


@router.post("/2fa/disable")
def twofa_disable(request: Request, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    _need_valid_code(admin, b.get("code"))
    store.run("UPDATE admins SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, totp_recovery = NULL WHERE id = ?", admin["id"])
    log_event(request, admin["email"], True, "authenticator app turned off")
    return {"ok": True}


@router.post("/2fa/recovery")
def twofa_new_recovery(b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    _need_valid_code(admin, b.get("code"))
    return {"recoveryCodes": twofactor.issue_recovery(admin["id"])}


@router.post("/admin/admins/{admin_id}/reset-2fa")
def twofa_reset(admin_id: int, request: Request, admin: dict = Depends(require_store_admin),
                _lab_admin: dict = Depends(require_admin)):
    """For a staff member who lost their phone and recovery codes: an administrator turns it off for them."""
    target = store.get("SELECT email FROM admins WHERE id = ?", admin_id)
    if not target:
        raise not_found("No such staff member.")
    store.run("UPDATE admins SET totp_enabled = 0, totp_secret = NULL, totp_last_step = NULL, totp_recovery = NULL WHERE id = ?", admin_id)
    store.run("DELETE FROM store_sessions WHERE subject_id = ?", admin_id)
    log_event(request, target["email"], True, f"authenticator app reset by {admin['email']}")
    return {"ok": True}
