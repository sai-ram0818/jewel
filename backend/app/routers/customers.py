"""Lab customers (section 6.3)."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Request

from .. import db
from ..deps import audit, body, require_admin, require_auth
from ..errors import bad_request, conflict, not_found
from ..lib.dates import format_date, ist_date_key
from ..lib.ids import customer_code
from ..lib.util import nil_if_empty, normalize_lab_phone, num_or_null, pagination, s, truthy
from ..services.labs import get_lab

router = APIRouter(prefix="/api")


def shape(c: dict) -> dict:
    until = c.get("membership_until")
    return {
        **c,
        "membership_until_display": format_date(until) if until else None,
        "is_member": bool(until and str(until)[:10] >= ist_date_key()),
    }


def _load(lab_id: int, cid) -> dict:
    c = db.one("SELECT * FROM customers WHERE id = %s AND lab_id = %s AND deleted_at IS NULL", [int(cid), lab_id])
    if not c:
        raise not_found("Customer not found")
    return c


@router.get("/customers")
def list_customers(request: Request, user: dict = Depends(require_auth)):
    page, size, offset, limit = pagination(request.query_params)
    q = s(request.query_params.get("q"))
    params: list = [user["lab_id"]]
    where = "lab_id = %s AND deleted_at IS NULL"
    if q:
        where += " AND (name ILIKE %s OR phone ILIKE %s OR code ILIKE %s)"
        params += [f"%{q}%"] * 3
    total = db.one(f"SELECT count(*) AS n FROM customers WHERE {where}", params)["n"]
    items = db.all_(f"SELECT * FROM customers WHERE {where} ORDER BY id DESC LIMIT %s OFFSET %s", [*params, limit, offset])
    return {"items": [shape(c) for c in items], "total": int(total), "page": page, "page_size": size}


@router.get("/customers/lookup")
def lookup(request: Request, user: dict = Depends(require_auth)):
    """Type-ahead for the New Document modal."""
    q = s(request.query_params.get("q"))
    if not q:
        return {"items": []}
    digits = re.sub(r"\D", "", q)
    items = db.all_(
        """SELECT id, code, name, phone, contact_person, default_report_format, last_report_format_used
             FROM customers
            WHERE lab_id = %(lab)s AND deleted_at IS NULL
              AND (phone LIKE %(p)s OR name ILIKE %(n)s OR code ILIKE %(n)s)
            ORDER BY (phone LIKE %(p)s) DESC, id DESC
            LIMIT 10""",
        {"lab": user["lab_id"], "p": f"{digits}%", "n": f"%{q}%"},
    )
    return {"items": items}


@router.post("/customers", status_code=201)
def create_customer(b: dict = Depends(body), user: dict = Depends(require_auth)):
    name = s(b.get("name"))
    if not name:
        raise bad_request("Name is required")
    phone = normalize_lab_phone(b.get("phone"), allow_foreign=truthy(b.get("foreign")))
    existing = db.one("SELECT * FROM customers WHERE lab_id = %s AND phone = %s AND deleted_at IS NULL", [user["lab_id"], phone])
    if existing:
        raise conflict("A customer with this phone already exists", {"customer": shape(existing)})

    lab = get_lab(user["lab_id"])
    with db.tx() as conn:
        row = conn.execute(
            """INSERT INTO customers (lab_id, phone, name, contact_person, address, gst, default_report_format)
               VALUES (%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
            [user["lab_id"], phone, name, nil_if_empty(b.get("contact_person")), nil_if_empty(b.get("address")),
             nil_if_empty(b.get("gst")), nil_if_empty(b.get("default_report_format"))],
        ).fetchone()
        customer = conn.execute("UPDATE customers SET code = %s WHERE id = %s RETURNING *",
                                [customer_code(lab["lab_code"], row["id"]), row["id"]]).fetchone()
    audit(user, "customer", customer["id"], "create", {"name": name, "phone": phone})
    return {"customer": shape(customer)}


@router.get("/customers/{cid:int}")
def get_customer(cid: int, user: dict = Depends(require_auth)):
    c = _load(user["lab_id"], cid)
    stats = db.one("SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS certificates FROM certificates WHERE customer_id = %s", [c["id"]])
    return {"customer": shape(c), "certificates": int(stats["certificates"])}


@router.patch("/customers/{cid:int}")
def update_customer(cid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    c = _load(user["lab_id"], cid)
    sets, params = [], []

    def put(col, val):
        sets.append(f"{col} = %s")
        params.append(val)

    if "name" in b:
        name = s(b.get("name"))
        if not name:
            raise bad_request("Name cannot be empty")
        put("name", name)
    if "phone" in b:
        phone = normalize_lab_phone(b.get("phone"), allow_foreign=truthy(b.get("foreign")))
        clash = db.one("SELECT id FROM customers WHERE lab_id = %s AND phone = %s AND id <> %s AND deleted_at IS NULL",
                       [user["lab_id"], phone, c["id"]])
        if clash:
            raise conflict("Another customer already uses this phone", {"id": clash["id"]})
        put("phone", phone)
    for col in ("contact_person", "address", "gst", "default_report_format"):
        if col in b:
            put(col, nil_if_empty(b.get(col)))
    if "branch" in b:
        put("branch", int(num_or_null(b.get("branch")) or 0))
    if not sets:
        return {"customer": shape(c)}
    row = db.one(f"UPDATE customers SET {', '.join(sets)}, updated_at = now() WHERE id = %s RETURNING *", [*params, c["id"]])
    audit(user, "customer", c["id"], "update", b)
    return {"customer": shape(row)}


@router.post("/customers/{cid:int}/membership")
def add_membership(cid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    years = num_or_null(b.get("years"))
    if years is None or years <= 0 or years > 25:
        raise bad_request("Duration must be 1-25 years")
    c = _load(user["lab_id"], cid)
    row = db.one(
        """UPDATE customers
              SET membership_until = (GREATEST(CURRENT_DATE, COALESCE(membership_until, CURRENT_DATE)) + make_interval(years => %s))::date,
                  updated_at = now()
            WHERE id = %s RETURNING *""", [int(years), c["id"]],
    )
    audit(user, "customer", c["id"], "membership", {"years": years})
    return {"customer": shape(row)}


@router.delete("/customers/{cid:int}")
def delete_customer(cid: int, user: dict = Depends(require_admin)):
    c = _load(user["lab_id"], cid)
    open_docs = db.one("SELECT count(*) AS n FROM documents WHERE customer_id = %s AND status = 'active' AND deleted_at IS NULL", [c["id"]])
    if int(open_docs["n"]) > 0:
        raise conflict("This customer still has active documents. Close them first.")
    db.execute("UPDATE customers SET deleted_at = now() WHERE id = %s", [c["id"]])
    audit(user, "customer", c["id"], "delete", {"name": c["name"]})
    return {"ok": True}
