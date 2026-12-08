"""Store digital reception (/api/reception*): customers, documents, status, archive."""
from __future__ import annotations

import re

from fastapi import APIRouter, Depends, Request

from ..config import DEFAULT_CC, DOC_NO_START
from ..deps import body, require_store_admin
from ..errors import HttpError, bad_request, not_found
from ..lib.util import normalize_email, normalize_phone, num_or_null
from ..services.reception_certs import certificate_info, ensure_item_certificates, retire_unlinked
from ..store_db import at_date, now_iso, store, today

router = APIRouter(prefix="/api/reception")

DOC_TYPES = ["receipt", "invoice", "estimate", "repair", "order"]
RECEPTION_MODES = ["reception", "recheck", "screening"]
ITEM_TYPES = ["jewelry", "lab_grown", "natural_diamond", "uncut_diamond"]
ITEM_COLS = "name, category, purity, weight_g, ct_weight, qty, amount, hallmark_no, report, metal, style, remarks"


def next_doc_no() -> str:
    # Called inside a transaction: the advisory lock serialises numbering until it commits.
    store.run("SELECT pg_advisory_xact_lock(7001)")
    row = store.get("SELECT doc_no FROM rc_documents WHERE doc_no ~ '^[0-9]+$' ORDER BY CAST(doc_no AS BIGINT) DESC LIMIT 1")
    return str(int(row["doc_no"]) + 1 if row else DOC_NO_START)


def log_ev(doc_id: int, admin: dict, kind: str, detail: str | None = None) -> None:
    store.run("INSERT INTO rc_events (document_id, kind, admin_id, admin_name, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
              doc_id, kind, admin["id"], admin["name"], detail, now_iso())


def doc_summary(d: dict) -> dict:
    items = store.all(f"SELECT id, {ITEM_COLS}, cert_id FROM rc_items WHERE document_id = ? ORDER BY position, id", d["id"])
    certs = certificate_info([i["cert_id"] for i in items])
    for i in items:
        c = certs.get(i["cert_id"])
        i["cert_no"], i["cert_status"] = (c["cert_no"], c["status"]) if c else (None, None)
    cust = store.get("SELECT id, name, phone, email FROM rc_customers WHERE id = ?", d["customer_id"]) or {}
    pieces = sum(i["qty"] or 1 for i in items)
    weight = sum((i["weight_g"] or 0) * (i["qty"] or 1) for i in items)
    ct = sum((i["ct_weight"] or 0) * (i["qty"] or 1) for i in items)
    return {**d, "customer": cust, "items": items, "pieces": pieces,
            "total_weight_g": round(weight, 3), "total_ct": round(ct, 3)}


def _txt(v) -> str | None:
    t = str(v if v is not None else "").strip()
    return t or None


def clean_item(it: dict, i: int) -> dict:
    ct = it.get("ct_weight")
    return {
        "name": str(it.get("name") or "").strip(),
        "report": _txt(it.get("report")),
        "category": _txt(it.get("category")),
        "purity": _txt(it.get("purity")),
        "weight_g": num_or_null(it.get("weight_g")) or 0,
        "ct_weight": None if ct is None or ct == "" else num_or_null(ct),
        "qty": max(1, round(num_or_null(it.get("qty")) or 1)),
        "amount": max(0, round(num_or_null(it.get("amount")) or 0)),
        "metal": _txt(it.get("metal")),
        "style": _txt(it.get("style")),
        "hallmark_no": _txt(it.get("hallmark_no")),
        "remarks": _txt(it.get("remarks")),
        "position": i,
        "cert_id": int(num_or_null(it.get("cert_id")) or 0) or None,
    }


def _link_certificates(doc_id: int) -> None:
    """Give every item its certificate. A failure here never loses the saved document:
    the missing certificates are created the next time the document is opened."""
    try:
        ensure_item_certificates(doc_id)
    except Exception as err:  # noqa: BLE001
        print("Linking reception certificates failed:", err)


def _insert_items(doc_id: int, items: list[dict]) -> None:
    for it in items:
        store.run(
            f"INSERT INTO rc_items (document_id, {ITEM_COLS}, position, cert_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            doc_id, it["name"], it["category"], it["purity"], it["weight_g"], it["ct_weight"], it["qty"], it["amount"],
            it["hallmark_no"], it["report"], it["metal"], it["style"], it["remarks"], it["position"], it.get("cert_id"),
        )


def _load(doc_id) -> dict:
    d = store.get("SELECT * FROM rc_documents WHERE id = ?", int(doc_id))
    if not d:
        raise not_found("Document not found.")
    return d


def _plural(n: int) -> str:
    return "" if n == 1 else "s"


# ------------------------------------------------------------------ list
@router.get("")
def list_documents(request: Request, admin: dict = Depends(require_store_admin)):
    qp = request.query_params
    scope = str(qp.get("scope") or "active")
    q = str(qp.get("q") or "").strip().lower()
    doc_type = str(qp.get("type") or "")

    where, args = "1=1", []
    if scope == "active":
        where += " AND d.status != 'archived'"
    elif scope == "inactive":
        where += " AND d.status = 'archived'"
    if doc_type in DOC_TYPES:
        where += " AND d.doc_type = ?"
        args.append(doc_type)
    if q:
        like, digits = f"%{q}%", re.sub(r"\D", "", q)
        where += " AND (LOWER(d.doc_no) LIKE ? OR LOWER(c.name) LIKE ? OR c.phone LIKE ? OR LOWER(c.email) LIKE ?)"
        args += [like, like, f"%{digits}%", like]

    rows = store.all(f"""
        SELECT d.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
               (SELECT COALESCE(SUM(qty), 0) FROM rc_items WHERE document_id = d.id) AS item_count,
               (SELECT COALESCE(SUM(weight_g * qty), 0) FROM rc_items WHERE document_id = d.id) AS total_weight_g
          FROM rc_documents d JOIN rc_customers c ON c.id = d.customer_id
         WHERE {where} ORDER BY d.id DESC LIMIT 400""", *args)

    d = today()
    # One round trip for all the counters (Neon is a network hop away).
    stats = store.get("""
        SELECT
          (SELECT COUNT(*) FROM rc_documents WHERE status IN ('pending','ready')) AS "pending",
          (SELECT COUNT(*) FROM rc_documents WHERE delivered_at IS NOT NULL AND SUBSTR(delivered_at,1,10) = ?) AS "deliveredToday",
          (SELECT COUNT(*) FROM rc_documents WHERE created_day = ?) AS "newToday",
          (SELECT COUNT(*) FROM rc_documents WHERE status = 'archived') AS "archivedCount",
          (SELECT COALESCE(SUM(total_amount),0) FROM rc_documents
            WHERE delivered_at IS NOT NULL AND SUBSTR(delivered_at,1,10) = ?) AS "valueOut",
          (SELECT COALESCE(SUM(i.qty),0) FROM rc_items i JOIN rc_documents x ON x.id = i.document_id
            WHERE x.delivered_at IS NOT NULL AND SUBSTR(x.delivered_at,1,10) = ?) AS "piecesOut"
        """, d, d, d, d)
    return {"documents": rows, "stats": stats}


# ------------------------------------------------------------- customers
@router.get("/customers")
def list_customers(request: Request, admin: dict = Depends(require_store_admin)):
    q = str(request.query_params.get("q") or "").strip().lower()
    if q:
        like, digits = f"%{q}%", re.sub(r"\D", "", q)
        rows = store.all("""SELECT id, name, phone, email FROM rc_customers
                             WHERE LOWER(name) LIKE ? OR phone LIKE ? OR LOWER(email) LIKE ?
                             ORDER BY name LIMIT 20""", like, f"%{digits}%", like)
    else:
        rows = store.all("SELECT id, name, phone, email FROM rc_customers ORDER BY id DESC LIMIT 20")
    return {"customers": rows}


@router.post("/customers")
def create_customer(b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    name = str(b.get("name") or "").strip()
    phone = None
    if b.get("phone") and str(b["phone"]).strip():
        n = normalize_phone(b["phone"], DEFAULT_CC)
        if not n["ok"]:
            raise bad_request(n["error"])
        phone = n["e164"]
    email = None
    if b.get("email") and str(b["email"]).strip():
        n = normalize_email(b["email"])
        if not n["ok"]:
            raise bad_request(n["error"])
        email = n["email"]
    if not name and not phone:
        raise bad_request("Please enter a name or a phone number.")
    if not name and phone:
        name = re.sub(r"^\+91", "", phone)
    if phone:
        existing = store.get("SELECT id, name, phone, email FROM rc_customers WHERE phone = ?", phone)
        if existing:
            return {"customer": existing, "reused": True}
    new_id = store.insert("""INSERT INTO rc_customers (name, phone, email, address, notes, created_at, created_by_admin_id)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    name, phone, email, _txt(b.get("address")), _txt(b.get("notes")), now_iso(), admin["id"])
    return {"customer": store.get("SELECT id, name, phone, email FROM rc_customers WHERE id = ?", new_id)}


@router.get("/admins")
def list_admins(admin: dict = Depends(require_store_admin)):
    return {"admins": store.all("SELECT id, name, email FROM admins ORDER BY name")}


# ---------------------------------------------------- create / edit / view
@router.post("/documents")
def create_document(b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    customer_id = int(num_or_null(b.get("customer_id")) or 0)
    if not customer_id or not store.get("SELECT 1 AS x FROM rc_customers WHERE id = ?", customer_id):
        raise bad_request("Please pick or create a customer first.")
    doc_type = b.get("doc_type") if b.get("doc_type") in DOC_TYPES else "receipt"
    items = b.get("items") if isinstance(b.get("items"), list) else []
    if not items:
        raise bad_request("Add at least one item to the document.")
    clean = [it for it in (clean_item(x if isinstance(x, dict) else {}, i) for i, x in enumerate(items)) if it["name"]]
    if not clean:
        raise bad_request("Add at least one item with a description.")
    for it in clean:
        it["cert_id"] = None

    total = sum(it["amount"] * it["qty"] for it in clean)
    dd = b.get("delivery_date") or ""
    delivery = dd if isinstance(dd, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", dd) else None
    mode = b.get("reception_mode") if b.get("reception_mode") in RECEPTION_MODES else "reception"
    item_type = b.get("item_type") if b.get("item_type") in ITEM_TYPES else "jewelry"
    submitted_by = str(b.get("submitted_by") or "").strip() or admin["name"]
    created_at, created_day = at_date(b.get("doc_date"))

    try:
        with store.transaction():
            doc_id = store.insert("""INSERT INTO rc_documents
                (doc_no, doc_type, customer_id, status, total_amount, notes, delivery_date, submitted_by, reception_mode, item_type, created_at, created_day, created_by_admin_id)
                VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
                next_doc_no(), doc_type, customer_id, total, _txt(b.get("notes")), delivery, submitted_by, mode, item_type,
                created_at, created_day, admin["id"])
            _insert_items(doc_id, clean)
            log_ev(doc_id, admin, "created", f"{mode}/{item_type} with {len(clean)} item{_plural(len(clean))}")
    except HttpError:
        raise
    except Exception as err:  # noqa: BLE001
        print("Create reception document failed:", err)
        raise HttpError(500, "Could not save the document. Please try again.") from err
    _link_certificates(doc_id)
    return {"document": doc_summary(_load(doc_id))}


@router.put("/documents/{doc_id}")
def update_document(doc_id: int, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    d = _load(doc_id)
    if d["status"] == "archived":
        raise bad_request("Restore this document before editing.")
    if d["status"] == "delivered":
        raise bad_request("A delivered document cannot be edited. Undo delivery first.")

    doc_type = b.get("doc_type") if b.get("doc_type") in DOC_TYPES else d["doc_type"]
    items = b.get("items") if isinstance(b.get("items"), list) else []
    clean = [it for it in (clean_item(x if isinstance(x, dict) else {}, i) for i, x in enumerate(items)) if it["name"]]
    if not clean:
        raise bad_request("Add at least one item with a description.")
    owned = {r["cert_id"] for r in store.all("SELECT cert_id FROM rc_items WHERE document_id = ? AND cert_id IS NOT NULL", doc_id)}
    kept: set[int] = set()
    for it in clean:
        if it["cert_id"] not in owned or it["cert_id"] in kept:
            it["cert_id"] = None
        else:
            kept.add(it["cert_id"])

    total = sum(it["amount"] * it["qty"] for it in clean)
    dd = b.get("delivery_date")
    if isinstance(dd, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", dd):
        delivery = dd
    elif dd is None or dd == "":
        delivery = None
    else:
        delivery = d["delivery_date"]
    mode = b.get("reception_mode") if b.get("reception_mode") in RECEPTION_MODES else (d["reception_mode"] or "reception")
    item_type = b.get("item_type") if b.get("item_type") in ITEM_TYPES else (d["item_type"] or "jewelry")
    submitted_by = (str(b["submitted_by"]).strip() if b.get("submitted_by") is not None else d["submitted_by"]) or admin["name"]
    customer_id = int(num_or_null(b.get("customer_id")) or 0) or d["customer_id"]
    if customer_id != d["customer_id"] and not store.get("SELECT 1 AS x FROM rc_customers WHERE id = ?", customer_id):
        raise bad_request("Customer not found.")
    doc_date = b.get("doc_date")
    created_at, created_day = at_date(doc_date) if doc_date else (d["created_at"], d["created_day"])

    try:
        with store.transaction():
            store.run("""UPDATE rc_documents SET doc_type = ?, customer_id = ?, total_amount = ?, notes = ?, delivery_date = ?,
                           submitted_by = ?, reception_mode = ?, item_type = ?, created_at = ?, created_day = ? WHERE id = ?""",
                      doc_type, customer_id, total, _txt(b.get("notes")), delivery, submitted_by, mode, item_type,
                      created_at, created_day, doc_id)
            store.run("DELETE FROM rc_items WHERE document_id = ?", doc_id)
            _insert_items(doc_id, clean)
            log_ev(doc_id, admin, "updated", f"Edited: {len(clean)} item{_plural(len(clean))}")
    except Exception as err:  # noqa: BLE001
        print("Update reception document failed:", err)
        raise HttpError(500, "Could not save changes. Please try again.") from err
    retire_unlinked(owned - kept)
    _link_certificates(doc_id)
    return {"document": doc_summary(_load(doc_id))}


@router.get("/documents/{doc_id}")
def get_document(doc_id: int, admin: dict = Depends(require_store_admin)):
    d = _load(doc_id)
    if d["status"] != "archived":
        _link_certificates(d["id"])  # documents saved before certificates were linked get theirs now
    events = store.all("SELECT kind, admin_name, detail, created_at FROM rc_events WHERE document_id = ? ORDER BY id", d["id"])
    return {"document": doc_summary(d), "events": events}


@router.post("/documents/{doc_id}/status")
def change_status(doc_id: int, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    d = _load(doc_id)
    to = str(b.get("status") or "")
    allowed = {"pending": ["ready"], "ready": ["pending", "delivered"], "delivered": ["ready"]}
    if d["status"] == "archived":
        raise bad_request("This document is archived. Restore it first.")
    if to not in allowed.get(d["status"], []):
        raise bad_request(f"Cannot move {d['status']} → {to}.")

    if to == "delivered":
        delivered_to = str(b.get("delivered_to") or "").strip()
        if not delivered_to:
            raise bad_request("Enter the name of the person who collected it.")
        store.run("UPDATE rc_documents SET status = 'delivered', delivered_at = ?, delivered_to = ?, delivered_by_admin_id = ? WHERE id = ?",
                  now_iso(), delivered_to, admin["id"], doc_id)
        log_ev(doc_id, admin, "delivered", f"Handed over to {delivered_to}")
    else:
        clear = ", delivered_at = NULL, delivered_to = NULL, delivered_by_admin_id = NULL" if to == "ready" and d["status"] == "delivered" else ""
        store.run(f"UPDATE rc_documents SET status = ? {clear} WHERE id = ?", to, doc_id)
        log_ev(doc_id, admin, "status", f"{d['status']} → {to}")
    return {"document": doc_summary(_load(doc_id))}


@router.post("/documents/{doc_id}/archive")
def archive_document(doc_id: int, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    d = _load(doc_id)
    if d["status"] == "archived":
        raise bad_request("Already archived.")
    reason = str(b.get("reason") or "").strip() or "Archived by admin"
    store.run("UPDATE rc_documents SET status = 'archived', archived_at = ?, archived_by_admin_id = ?, archive_reason = ? WHERE id = ?",
              now_iso(), admin["id"], reason, doc_id)
    log_ev(doc_id, admin, "archived", reason)
    return {"ok": True}


@router.post("/documents/{doc_id}/restore")
def restore_document(doc_id: int, admin: dict = Depends(require_store_admin)):
    d = _load(doc_id)
    if d["status"] != "archived":
        raise bad_request("Only archived documents can be restored.")
    back = "delivered" if d["delivered_at"] else "pending"
    store.run("UPDATE rc_documents SET status = ?, archived_at = NULL, archived_by_admin_id = NULL, archive_reason = NULL WHERE id = ?",
              back, doc_id)
    log_ev(doc_id, admin, "restored", f"Restored to {back}")
    return {"ok": True}
