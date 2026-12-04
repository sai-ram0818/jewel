"""Lab sign-in, the current user (/api/me) and the lab dashboard (section 6.1)."""
from __future__ import annotations

import threading
import time
from datetime import timedelta

from fastapi import APIRouter, Depends, Request, Response

from .. import db
from ..deps import audit, body, create_lab_session, destroy_lab_session, require_auth
from ..errors import bad_request, not_found, unauthorized
from ..lib.dates import format_date_time, ist_date_key, ist_range_start
from ..lib.util import s
from ..security import hash_lab_password, verify_lab_password
from ..services.labs import get_lab

router = APIRouter(prefix="/api")

# Very small in-memory throttle on failed logins.
_attempts: dict[str, dict] = {}
_alock = threading.Lock()


def _throttle(key: str) -> None:
    with _alock:
        rec = _attempts.get(key)
        if rec and rec["until"] > time.time():
            raise bad_request("Too many attempts. Try again in a minute.")


def _failed(key: str) -> None:
    with _alock:
        rec = _attempts.setdefault(key, {"n": 0, "until": 0})
        rec["n"] += 1
        if rec["n"] >= 8:
            rec["until"], rec["n"] = time.time() + 60, 0


@router.post("/auth/login")
def login(response: Response, b: dict = Depends(body)):
    username, password = s(b.get("username")).lower(), s(b.get("password"))
    if not username or not password:
        raise bad_request("Username and password are required")
    _throttle(username)
    user = db.one("SELECT * FROM users WHERE lower(username) = %s AND is_active = true ORDER BY id LIMIT 1", [username])
    if not user or not verify_lab_password(password, user["password_hash"]):
        _failed(username)
        raise unauthorized("Wrong username or password")
    _attempts.pop(username, None)
    create_lab_session(response, user)
    lab = db.one("SELECT id, name, short_name, lab_code, plan_name FROM labs WHERE id = %s", [user["lab_id"]])
    return {
        "user": {k: user[k] for k in ("id", "username", "display_name", "role")},
        "lab": lab,
    }


@router.post("/auth/logout")
def logout(request: Request, response: Response):
    destroy_lab_session(request, response)
    return {"ok": True}


@router.get("/me")
def me(user: dict = Depends(require_auth)):
    return {"user": user, "lab": db.one("SELECT * FROM labs WHERE id = %s", [user["lab_id"]])}


@router.patch("/me")
def update_me(b: dict = Depends(body), user: dict = Depends(require_auth)):
    display_name, password, current = s(b.get("display_name")), s(b.get("password")), s(b.get("current_password"))
    if password:
        if len(password) < 8:
            raise bad_request("New password must be at least 8 characters")
        row = db.one("SELECT password_hash FROM users WHERE id = %s", [user["id"]])
        if not verify_lab_password(current, row["password_hash"]):
            raise bad_request("Current password is wrong")
        db.execute("UPDATE users SET password_hash = %s, updated_at = now() WHERE id = %s",
                   [hash_lab_password(password), user["id"]])
    if display_name:
        db.execute("UPDATE users SET display_name = %s, updated_at = now() WHERE id = %s", [display_name, user["id"]])
    audit(user, "user", user["id"], "update", {"display_name": bool(display_name), "password": bool(password)})
    return {"user": db.one("SELECT id, username, display_name, role FROM users WHERE id = %s", [user["id"]])}


@router.get("/dashboard")
def dashboard(user: dict = Depends(require_auth)):
    lab_id = user["lab_id"]
    lab = get_lab(lab_id)
    day = ist_range_start("day")
    week, month, year = ist_range_start("week"), ist_range_start("month"), ist_range_start("year")
    last14_start = day - timedelta(days=13)

    counts = db.one(
        """SELECT count(*) FILTER (WHERE finished_at >= %s) AS today,
                  count(*) FILTER (WHERE finished_at >= %s) AS week,
                  count(*) FILTER (WHERE finished_at >= %s) AS month,
                  count(*) FILTER (WHERE finished_at >= %s) AS year,
                  count(*) AS total
             FROM certificates WHERE lab_id = %s AND deleted_at IS NULL""",
        [day, week, month, year, lab_id],
    )
    docs_today = db.one("SELECT count(*) AS n FROM documents WHERE lab_id = %s AND deleted_at IS NULL AND received_at >= %s",
                        [lab_id, day])["n"]
    customers = db.one("SELECT count(*) AS n FROM customers WHERE lab_id = %s AND deleted_at IS NULL", [lab_id])["n"]
    series = db.all_(
        """SELECT to_char(finished_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date, count(*) AS count
             FROM certificates
            WHERE lab_id = %s AND deleted_at IS NULL AND finished_at >= %s
            GROUP BY 1 ORDER BY 1""", [lab_id, last14_start],
    )
    latest = db.all_(
        """SELECT c.id, c.cert_no, c.long_code, c.serial_no, c.description, c.status,
                  COALESCE(c.finished_at, c.created_at) AS date, cu.name AS customer_name
             FROM certificates c JOIN customers cu ON cu.id = c.customer_id
            WHERE c.lab_id = %s AND c.deleted_at IS NULL
            ORDER BY COALESCE(c.finished_at, c.created_at) DESC, c.id DESC
            LIMIT 8""", [lab_id],
    )
    quota = int(lab["plan_cert_quota"]) if lab and lab.get("plan_cert_quota") else 0
    used = 0
    if quota:
        used = db.one(
            """SELECT count(*) AS n FROM certificates
                WHERE lab_id = %s AND deleted_at IS NULL
                  AND created_at >= COALESCE(%s::timestamptz, '-infinity')
                  AND created_at <= COALESCE(%s::timestamptz, 'infinity')""",
            [lab_id, lab.get("plan_period_start"), lab.get("plan_period_end")],
        )["n"]

    by_date = {r["date"]: int(r["count"]) for r in series}
    last14 = []
    for i in range(13, -1, -1):
        key = ist_date_key(day - timedelta(days=i))
        last14.append({"date": key, "count": by_date.get(key, 0)})

    return {
        "certificates_today": int(counts["today"]),
        "certificates_week": int(counts["week"]),
        "certificates_month": int(counts["month"]),
        "certificates_year": int(counts["year"]),
        "certificates_all": int(counts["total"]),
        "customers": int(customers),
        "documents_today": int(docs_today),
        "package_used_pct": round(int(used) / quota * 100) if quota else 0,
        "plan": {"name": lab["plan_name"], "quota": quota or None, "used": int(used)} if lab else None,
        "last_14_days": last14,
        "last_14_days_total": sum(r["count"] for r in last14),
        "latest_certificates": [{
            "id": r["id"], "cert_no": r["cert_no"], "long_code": r["long_code"], "serial_no": r["serial_no"],
            "customer_name": r["customer_name"], "description": r["description"], "status": r["status"],
            "date": r["date"], "date_display": format_date_time(r["date"]),
        } for r in latest],
    }


def find_by_any_code(lab_id: int, code: str, cols: str = "id, cert_no, serial_no, status") -> dict | None:
    """A certificate by cert no, long code, alpax code or (all digits) its serial number."""
    return db.one(
        f"""SELECT {cols} FROM certificates
             WHERE lab_id = %(lab)s AND deleted_at IS NULL
               AND (upper(cert_no) = upper(%(q)s) OR upper(long_code) = upper(%(q)s)
                    OR upper(alpax_code) = upper(%(q)s)
                    OR (%(q)s ~ '^[0-9]+$' AND serial_no::text = %(q)s))
             LIMIT 1""",
        {"lab": lab_id, "q": code},
    )


@router.get("/certificates/resolve")
def resolve_certificate(request: Request, user: dict = Depends(require_auth)):
    q = s(request.query_params.get("q"))
    if not q:
        raise not_found("Enter a certificate id")
    row = find_by_any_code(user["lab_id"], q)
    if not row:
        raise not_found("No certificate matches that id")
    return row
