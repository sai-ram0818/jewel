"""Store sign-in and the store dashboard (/api/store/*)."""
from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, Request, Response

from ..config import DEFAULT_CC, GOLD_RATES
from ..deps import body, client_ip, create_store_session, destroy_store_session, require_store_admin
from ..errors import HttpError, bad_request
from ..security import DUMMY_STORE_HASH, SlidingWindow, verify_store_password
from ..store_db import now_iso, store, today

router = APIRouter(prefix="/api/store")
_limiter = SlidingWindow()


def product_price(p: dict) -> int:
    rate = GOLD_RATES.get(p["purity"]) or GOLD_RATES.get("22K") or 0
    return round(p["weight_g"] * rate * 1.14 + p["stone_value"])  # 14% making charges


def log_event(request: Request, identifier: str, success: bool, detail: str | None = None) -> None:
    store.run(
        "INSERT INTO login_events (role, identifier, method, success, detail, ip, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        "admin", identifier, "password", 1 if success else 0, detail, client_ip(request), today(), now_iso(),
    )


@router.get("/config")
def store_config():
    return {"defaultCountryCode": DEFAULT_CC, "staffOnly": True}


@router.post("/auth/admin")
def admin_login(request: Request, response: Response, b: dict = Depends(body)):
    if not _limiter.allow("admin:" + client_ip(request), 6, 5 * 60):
        raise HttpError(429, "Too many sign-in attempts. Please wait 5 minutes.")
    email = str(b.get("email") or "").strip().lower()
    password = str(b.get("password") or "")
    if not email or not password:
        raise bad_request("Enter your admin email and password.")

    admin = store.get("SELECT * FROM admins WHERE email = ?", email)
    if admin:
        ok = verify_store_password(password, admin["password_hash"])
    else:
        verify_store_password(password, DUMMY_STORE_HASH)  # same timing whether or not the account exists
        ok = False
    if not ok:
        log_event(request, email, False, "wrong password" if admin else "not an admin")
        raise HttpError(401, "Invalid credentials. Only authorised admin accounts can sign in here.")
    store.run("UPDATE admins SET last_login_at = ? WHERE id = ?", now_iso(), admin["id"])
    log_event(request, email, True)
    create_store_session(response, admin["id"])
    return {"ok": True, "redirect": "/dashboard"}


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    destroy_store_session(request, response)
    return {"ok": True}


@router.get("/me")
def me(admin: dict = Depends(require_store_admin)):
    return {"me": admin}


@router.get("/dashboard")
def dashboard(admin: dict = Depends(require_store_admin)):
    d = today()
    products = [{**p, "price": product_price(p)} for p in store.all("SELECT * FROM products ORDER BY id")]
    c = store.count

    last7 = []
    for i in range(6, -1, -1):
        key = (datetime.now() - timedelta(days=i)).strftime("%Y-%m-%d")
        last7.append({"day": key, "docs": c("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND created_day = ?", key)})

    return {
        "me": admin,
        "goldRates": GOLD_RATES,
        "products": products,
        "stats": {
            "docsTotal": c("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL"),
            "docsToday": c("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND created_day = ?", d),
            "pending": c("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'pending'"),
            "delivered": c("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'delivered'"),
            "overdue": c("""SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'pending'
                            AND delivery_date IS NOT NULL AND delivery_date < ?""", d),
            "pendingValue": c("SELECT COALESCE(SUM(total_amount),0) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'pending'"),
            "customers": c("SELECT COUNT(*) AS c FROM rc_customers"),
            "newCustomersToday": c("SELECT COUNT(*) AS c FROM rc_customers WHERE substr(created_at,1,10) = ?", d),
            "showcaseLive": c("SELECT COUNT(*) AS c FROM showcase WHERE status = 'active'"),
            "showcaseTotal": c("SELECT COUNT(*) AS c FROM showcase"),
            "photos": c("SELECT COUNT(*) AS c FROM uploads"),
            "loginsToday": c("SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 1", d),
            "failedToday": c("SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 0", d),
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
