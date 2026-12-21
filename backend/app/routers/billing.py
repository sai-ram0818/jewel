"""Billing (10): a price per report type, invoices generated from a document,
GST split CGST+SGST in-state and IGST otherwise."""
from __future__ import annotations

import json
from datetime import date, datetime

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from .. import db, filestore
from ..deps import audit, body, require_admin, require_auth
from ..errors import bad_request, conflict, not_found
from ..lib.dates import format_date
from ..lib.maintenance_due import maintenance_status
from ..lib.util import num_or_null, pagination, s
from ..pdf.documents import render_invoice_pdf
from ..services.counters import next_counter
from ..services.labs import get_lab

router = APIRouter(prefix="/api")


def _state(gstin) -> str:
    return str(gstin or "").strip()[:2]


def _prices(lab_id):
    return db.all_("SELECT * FROM price_list WHERE lab_id = %s ORDER BY report_type", [lab_id])


@router.get("/price-list")
def price_list(user: dict = Depends(require_auth)):
    return {"items": _prices(user["lab_id"])}


@router.put("/price-list")
def put_price_list(b: dict = Depends(body), user: dict = Depends(require_admin)):
    items = b.get("items") if isinstance(b.get("items"), list) else []
    with db.tx() as conn:
        for i in items:
            conn.execute(
                """INSERT INTO price_list (lab_id, report_type, price) VALUES (%s,%s,%s)
                   ON CONFLICT (lab_id, report_type) DO UPDATE SET price = EXCLUDED.price""",
                [user["lab_id"], s(i.get("report_type")).upper(), num_or_null(i.get("price")) or 0],
            )
    audit(user, "price_list", "all", "update", {"count": len(items)})
    return {"items": _prices(user["lab_id"])}


@router.get("/invoices")
def list_invoices(request: Request, user: dict = Depends(require_auth)):
    page, size, offset, limit = pagination(request.query_params)
    total = int(db.one("SELECT count(*) AS n FROM invoices WHERE lab_id = %s", [user["lab_id"]])["n"])
    items = db.all_(
        """SELECT i.*, cu.name AS customer_name FROM invoices i JOIN customers cu ON cu.id = i.customer_id
            WHERE i.lab_id = %s ORDER BY i.id DESC LIMIT %s OFFSET %s""", [user["lab_id"], limit, offset],
    )
    return {"items": [{**i, "date_display": format_date(i["date"])} for i in items],
            "total": total, "page": page, "page_size": size}


@router.post("/invoices", status_code=201)
def create_invoice(b: dict = Depends(body), user: dict = Depends(require_auth)):
    lab_id = user["lab_id"]
    document_id = int(num_or_null(b.get("document_id")) or 0)
    if not document_id:
        raise bad_request("document_id is required")
    doc = db.one(
        """SELECT d.*, cu.gst AS customer_gst, cu.name AS customer_name
             FROM documents d JOIN customers cu ON cu.id = d.customer_id
            WHERE d.id = %s AND d.lab_id = %s AND d.deleted_at IS NULL""", [document_id, lab_id],
    )
    if not doc:
        raise not_found("Document not found")
    existing = db.one("SELECT id, number FROM invoices WHERE lab_id = %s AND document_id = %s", [lab_id, doc["id"]])
    if existing:
        raise conflict("An invoice already exists for this document", {"invoice": existing})
    certs = db.all_("SELECT * FROM certificates WHERE document_id = %s AND deleted_at IS NULL ORDER BY serial_no", [doc["id"]])
    if not certs:
        raise bad_request("This document has no certificates to bill")
    prices = {p["report_type"]: float(p["price"])
              for p in db.all_("SELECT report_type, price FROM price_list WHERE lab_id = %s", [lab_id])}

    lines = []
    for c in certs:
        rate = prices.get(c["report_type"]) or 0
        lines.append({"certificate_id": c["id"], "description": f"{c['cert_no']} — {c['description'] or c['report_type']}",
                      "qty": 1, "rate": f"{rate:.2f}", "amount": rate})
    subtotal = sum(l["amount"] for l in lines)
    gst_rate = (num_or_null(b.get("gst_rate")) if b.get("gst_rate") is not None else 18) or 0
    lab = get_lab(lab_id)
    lab_gst = s(b.get("lab_gstin")) or s(lab.get("gstin")) or "36"  # Telangana by default
    in_state = not doc["customer_gst"] or _state(doc["customer_gst"]) == _state(lab_gst)
    tax = subtotal * gst_rate / 100
    cgst = sgst = tax / 2 if in_state else 0
    igst = 0 if in_state else tax

    seq = next_counter(lab_id, "invoice_number")
    number = f"INV-{datetime.now().year}-{seq:05d}"
    invoice = db.one(
        """INSERT INTO invoices (lab_id, customer_id, document_id, number, lines, subtotal, gst_rate, cgst, sgst, igst, total, status)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'issued') RETURNING *""",
        [lab_id, doc["customer_id"], doc["id"], number, json.dumps(lines), f"{subtotal:.2f}", gst_rate,
         f"{cgst:.2f}", f"{sgst:.2f}", f"{igst:.2f}", f"{subtotal + tax:.2f}"],
    )
    audit(user, "invoice", invoice["id"], "create", {"number": invoice["number"], "document_id": doc["id"]})
    return {"invoice": invoice}


def _invoice(lab_id, iid) -> dict:
    inv = db.one("SELECT * FROM invoices WHERE id = %s AND lab_id = %s", [iid, lab_id])
    if not inv:
        raise not_found("Invoice not found")
    return inv


@router.get("/invoices/{iid:int}")
def get_invoice(iid: int, user: dict = Depends(require_auth)):
    inv = _invoice(user["lab_id"], iid)
    customer = db.one("SELECT * FROM customers WHERE id = %s", [inv["customer_id"]])
    return {"invoice": {**inv, "date_display": format_date(inv["date"])}, "customer": customer}


@router.get("/invoices/{iid:int}/pdf")
def invoice_pdf(iid: int, user: dict = Depends(require_auth)):
    inv = _invoice(user["lab_id"], iid)
    customer = db.one("SELECT * FROM customers WHERE id = %s", [inv["customer_id"]])
    data = render_invoice_pdf(inv, customer, get_lab(user["lab_id"]))
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{inv["number"]}.pdf"'})


@router.post("/invoices/{iid:int}/status")
def invoice_status(iid: int, b: dict = Depends(body), user: dict = Depends(require_admin)):
    status = s(b.get("status"))
    if status not in ("draft", "issued", "paid", "cancelled"):
        raise bad_request("Unknown status")
    row = db.one("UPDATE invoices SET status = %s WHERE id = %s AND lab_id = %s RETURNING *", [status, iid, user["lab_id"]])
    if not row:
        raise not_found("Invoice not found")
    audit(user, "invoice", iid, "status", {"status": status})
    return {"invoice": row}


# ------------------------------------------- software vendor invoices + maintenance
def _vi(r: dict) -> dict:
    return {**{k: r[k] for k in ("id", "number", "kind", "description", "amount")}, "issued_on": r["issued_on"],
            "date_display": format_date(r["issued_on"]), "has_pdf": bool(r["pdf_key"])}


@router.get("/vendor-invoices")
def vendor_invoices(user: dict = Depends(require_admin)):
    rows = db.all_("SELECT * FROM vendor_invoices WHERE lab_id = %s ORDER BY issued_on DESC, id DESC", [user["lab_id"]])
    total = sum(float(r["amount"]) for r in rows)
    return {"items": [_vi(r) for r in rows], "total": round(total, 2)}


@router.post("/vendor-invoices", status_code=201)
def add_vendor_invoice(b: dict = Depends(body), user: dict = Depends(require_admin)):
    number = s(b.get("number"))
    kind = s(b.get("kind")) or "invoice"
    amount = num_or_null(b.get("amount"))
    issued = s(b.get("issued_on")) or date.today().isoformat()
    if not number or len(number) > 40:
        raise bad_request("Enter the invoice number")
    if kind not in ("invoice", "maintenance"):
        raise bad_request("Kind must be invoice or maintenance")
    if amount is None or amount < 0:
        raise bad_request("Enter the amount")
    try:
        date.fromisoformat(issued)
    except ValueError:
        raise bad_request("Enter a valid date")
    if db.one("SELECT 1 FROM vendor_invoices WHERE lab_id = %s AND number = %s", [user["lab_id"], number]):
        raise conflict("That invoice number is already recorded")
    row = db.one(
        """INSERT INTO vendor_invoices (lab_id, number, kind, issued_on, description, amount)
           VALUES (%s,%s,%s,%s,%s,%s) RETURNING *""",
        [user["lab_id"], number, kind, issued, s(b.get("description")) or None, amount])
    audit(user, "vendor_invoice", row["id"], "create", {"number": number, "amount": amount, "kind": kind})
    return {"item": _vi(row)}


@router.post("/vendor-invoices/{vid:int}/pdf")
async def vendor_invoice_pdf_upload(vid: int, request: Request, user: dict = Depends(require_admin)):
    row = db.one("SELECT * FROM vendor_invoices WHERE id = %s AND lab_id = %s", [vid, user["lab_id"]])
    if not row:
        raise not_found("Invoice not found")
    form = await request.form()
    f = form.get("file")
    if f is None or isinstance(f, str):
        raise bad_request("Choose a PDF file")
    data = await f.read()
    if len(data) > 5 * 1024 * 1024:
        raise bad_request("The PDF is larger than 5 MB")
    if not data.startswith(b"%PDF-"):
        raise bad_request("That file is not a PDF")
    key = f"vendor/{user['lab_id']}-{vid}.pdf"
    filestore.put(key, data, "application/pdf")
    db.execute("UPDATE vendor_invoices SET pdf_key = %s WHERE id = %s", [key, vid])
    audit(user, "vendor_invoice", vid, "pdf_upload")
    return {"ok": True}


@router.get("/vendor-invoices/{vid:int}/pdf")
def vendor_invoice_pdf(vid: int, user: dict = Depends(require_admin)):
    row = db.one("SELECT * FROM vendor_invoices WHERE id = %s AND lab_id = %s", [vid, user["lab_id"]])
    found = filestore.get(row["pdf_key"]) if row and row["pdf_key"] else None
    if not found:
        raise not_found("No PDF on file for this invoice")
    return Response(found[0], media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{row["number"]}.pdf"'.replace("/", "-")})


@router.delete("/vendor-invoices/{vid:int}")
def delete_vendor_invoice(vid: int, user: dict = Depends(require_admin)):
    row = db.one("SELECT * FROM vendor_invoices WHERE id = %s AND lab_id = %s", [vid, user["lab_id"]])
    if not row:
        raise not_found("Invoice not found")
    if row["pdf_key"]:
        filestore.delete(row["pdf_key"])
    db.execute("DELETE FROM vendor_invoices WHERE id = %s", [vid])
    audit(user, "vendor_invoice", vid, "delete", {"number": row["number"]})
    return {"ok": True}


@router.get("/maintenance")
def maintenance(user: dict = Depends(require_admin)):
    lab = db.one("SELECT maintenance_due FROM labs WHERE id = %s", [user["lab_id"]])
    return maintenance_status(date.fromisoformat(lab["maintenance_due"]) if lab and lab["maintenance_due"] else None, date.today())


@router.put("/maintenance")
def set_maintenance(b: dict = Depends(body), user: dict = Depends(require_admin)):
    raw = s(b.get("due"))
    if raw:
        try:
            date.fromisoformat(raw)
        except ValueError:
            raise bad_request("Enter a valid date")
    db.execute("UPDATE labs SET maintenance_due = %s WHERE id = %s", [raw or None, user["lab_id"]])
    audit(user, "lab", user["lab_id"], "maintenance_due", {"due": raw or None})
    return maintenance(user)
