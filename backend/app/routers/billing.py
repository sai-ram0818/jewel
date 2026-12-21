"""Billing (10): a price per report type, invoices generated from a document,
GST split CGST+SGST in-state and IGST otherwise."""
from __future__ import annotations

import json
from datetime import date, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from .. import db, filestore
from ..deps import audit, body, require_admin, require_auth
from ..errors import bad_request, conflict, not_found
from ..lib.billing import PAYMENT_MODES, check_payment, invoice_totals, payment_status, to_money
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


def _price_map(lab_id) -> dict:
    return {p["report_type"]: Decimal(str(p["price"])) for p in db.all_("SELECT report_type, price FROM price_list WHERE lab_id = %s", [lab_id])}


def _invoiced_ids(cert_ids: list[int]) -> set[int]:
    """Certificates that are already on an invoice which has not been cancelled."""
    if not cert_ids:
        return set()
    rows = db.all_(
        """SELECT DISTINCT (l->>'certificate_id')::int AS id
             FROM invoices i, jsonb_array_elements(i.lines) l
            WHERE i.status <> 'cancelled' AND (l->>'certificate_id') ~ '^[0-9]+$'
              AND (l->>'certificate_id')::int = ANY(%s)""", [cert_ids])
    return {r["id"] for r in rows}


def _collect(lab_id: int, document_id, certificate_ids) -> tuple[dict, dict | None, list[dict]]:
    """(customer, document or None, certificates) for what is being billed."""
    if document_id:
        doc = db.one(
            """SELECT d.*, cu.gst AS customer_gst, cu.name AS customer_name
                 FROM documents d JOIN customers cu ON cu.id = d.customer_id
                WHERE d.id = %s AND d.lab_id = %s AND d.deleted_at IS NULL""", [document_id, lab_id])
        if not doc:
            raise not_found("Document not found")
        existing = db.one("SELECT id, number FROM invoices WHERE lab_id = %s AND document_id = %s AND status <> 'cancelled'", [lab_id, doc["id"]])
        if existing:
            raise conflict("An invoice already exists for this document", {"invoice": existing})
        certs = db.all_("SELECT * FROM certificates WHERE document_id = %s AND deleted_at IS NULL ORDER BY serial_no", [doc["id"]])
        customer = db.one("SELECT * FROM customers WHERE id = %s", [doc["customer_id"]])
        return customer, doc, certs
    ids = sorted({int(i) for i in (certificate_ids or []) if str(i).isdigit()})
    if not ids:
        raise bad_request("Pick a reception document or at least one certificate")
    certs = db.all_("SELECT * FROM certificates WHERE lab_id = %s AND id = ANY(%s) AND deleted_at IS NULL ORDER BY serial_no", [lab_id, ids])
    if len(certs) != len(ids):
        raise not_found("One of those certificates was not found")
    if len({c["customer_id"] for c in certs}) != 1:
        raise bad_request("An invoice is for one customer. Pick certificates of the same customer.")
    customer = db.one("SELECT * FROM customers WHERE id = %s", [certs[0]["customer_id"]])
    return customer, None, certs


def _lines(certs: list[dict], prices: dict, chosen: dict | None = None) -> list[dict]:
    """One line per certificate: the amount typed now, else the certificate's own amount, else the price list."""
    chosen = chosen or {}
    out = []
    for c in certs:
        typed = chosen.get(str(c["id"]))
        if typed is not None and str(typed).strip() != "":
            amt, src = to_money(typed, "Amount"), "typed"
        elif c.get("amount") is not None:
            amt, src = to_money(c["amount"]), "certificate"
        else:
            amt, src = prices.get(c["report_type"], Decimal("0.00")), "price_list"
        out.append({"certificate_id": c["id"], "cert_no": c["cert_no"], "report_type": c["report_type"],
                    "description": c["description"] or c["report_type"], "amount": amt, "source": src})
    return out


def _with_balance(i: dict) -> dict:
    return {**i, "balance": f"{Decimal(str(i['total'])) - Decimal(str(i.get('paid') or 0)):.2f}",
            "date_display": format_date(i["date"])}


def _id_list(raw) -> list[int]:
    return [int(x) for x in str(raw or "").split(",") if x.strip().isdigit()]


@router.get("/invoices")
def list_invoices(request: Request, user: dict = Depends(require_auth)):
    page, size, offset, limit = pagination(request.query_params)
    total = int(db.one("SELECT count(*) AS n FROM invoices WHERE lab_id = %s", [user["lab_id"]])["n"])
    items = db.all_(
        """SELECT i.*, cu.name AS customer_name FROM invoices i JOIN customers cu ON cu.id = i.customer_id
            WHERE i.lab_id = %s ORDER BY i.id DESC LIMIT %s OFFSET %s""", [user["lab_id"], limit, offset],
    )
    return {"items": [_with_balance(i) for i in items], "total": total, "page": page, "page_size": size}


@router.get("/invoices/billable")
def billable(request: Request, user: dict = Depends(require_auth)):
    """A customer's certificates that are not on an invoice yet, for the "pick certificates" invoice."""
    cid = int(num_or_null(request.query_params.get("customer_id")) or 0)
    if not cid:
        raise bad_request("Pick a customer")
    certs = db.all_("SELECT * FROM certificates WHERE lab_id = %s AND customer_id = %s AND deleted_at IS NULL ORDER BY serial_no DESC LIMIT 200",
                    [user["lab_id"], cid])
    skip = _invoiced_ids([c["id"] for c in certs])
    prices = _price_map(user["lab_id"])
    lines = _lines([c for c in certs if c["id"] not in skip], prices)
    for l, c in zip(lines, [c for c in certs if c["id"] not in skip]):
        l["serial_no"], l["status"] = c["serial_no"], c["status"]
    return {"items": [{**l, "amount": f"{l['amount']:.2f}"} for l in lines]}


@router.get("/invoices/preview")
def preview(request: Request, user: dict = Depends(require_auth)):
    qp = request.query_params
    doc_id = int(num_or_null(qp.get("document_id")) or 0) or None
    customer, doc, certs = _collect(user["lab_id"], doc_id, _id_list(qp.get("certificate_ids")))
    if not certs:
        raise bad_request("This document has no certificates to bill")
    taken = _invoiced_ids([c["id"] for c in certs])
    lines = _lines(certs, _price_map(user["lab_id"]))
    return {"customer": {"id": customer["id"], "name": customer["name"], "gst": customer.get("gst")},
            "document_number": int(doc["number"]) if doc else None,
            "lines": [{**l, "amount": f"{l['amount']:.2f}", "invoiced": l["certificate_id"] in taken} for l in lines]}


@router.post("/invoices", status_code=201)
def create_invoice(b: dict = Depends(body), user: dict = Depends(require_auth)):
    lab_id = user["lab_id"]
    doc_id = int(num_or_null(b.get("document_id")) or 0) or None
    customer, doc, certs = _collect(lab_id, doc_id, b.get("certificate_ids"))
    if not certs:
        raise bad_request("This document has no certificates to bill")
    taken = _invoiced_ids([c["id"] for c in certs])
    if taken:
        nums = ", ".join(c["cert_no"] for c in certs if c["id"] in taken)
        raise conflict(f"Already on an invoice: {nums}")
    chosen = b.get("amounts") if isinstance(b.get("amounts"), dict) else {}
    lines = _lines(certs, _price_map(lab_id), chosen)

    lab = get_lab(lab_id)
    lab_gst = s(b.get("lab_gstin")) or s(lab.get("gstin")) or "36"  # Telangana by default
    in_state = not customer.get("gst") or _state(customer["gst"]) == _state(lab_gst)
    t = invoice_totals([l["amount"] for l in lines], b.get("gst_rate"), b.get("discount"), in_state)
    stored = [{"certificate_id": l["certificate_id"], "description": f"{l['cert_no']} — {l['description']}",
               "qty": 1, "rate": f"{l['amount']:.2f}", "amount": float(l["amount"])} for l in lines]

    seq = next_counter(lab_id, "invoice_number")
    number = f"INV-{datetime.now().year}-{seq:05d}"
    with db.tx() as conn:
        invoice = conn.execute(
            """INSERT INTO invoices (lab_id, customer_id, document_id, number, lines, subtotal, discount, gst_rate, cgst, sgst, igst, total, status, paid)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,'issued',0) RETURNING *""",
            [lab_id, customer["id"], doc["id"] if doc else None, number, json.dumps(stored), t["subtotal"], t["discount"], t["gst_rate"],
             t["cgst"], t["sgst"], t["igst"], t["total"]]).fetchone()
        for l in lines:  # what was billed becomes the certificate's amount
            conn.execute("UPDATE certificates SET amount = %s, updated_at = now() WHERE id = %s", [l["amount"], l["certificate_id"]])
    audit(user, "invoice", invoice["id"], "create", {"number": number, "certificates": len(lines), "total": str(t["total"])})
    return {"invoice": _with_balance(invoice)}


def _invoice(lab_id, iid) -> dict:
    inv = db.one("SELECT * FROM invoices WHERE id = %s AND lab_id = %s", [iid, lab_id])
    if not inv:
        raise not_found("Invoice not found")
    return inv


def _payments(iid: int) -> list[dict]:
    rows = db.all_("SELECT p.*, u.display_name AS recorded_by FROM invoice_payments p LEFT JOIN users u ON u.id = p.created_by "
                   "WHERE p.invoice_id = %s ORDER BY p.paid_on, p.id", [iid])
    return [{**r, "date_display": format_date(r["paid_on"])} for r in rows]


@router.get("/invoices/{iid:int}")
def get_invoice(iid: int, user: dict = Depends(require_auth)):
    inv = _invoice(user["lab_id"], iid)
    customer = db.one("SELECT * FROM customers WHERE id = %s", [inv["customer_id"]])
    return {"invoice": _with_balance(inv), "customer": customer, "payments": _payments(iid)}


@router.get("/invoices/{iid:int}/pdf")
def invoice_pdf(iid: int, user: dict = Depends(require_auth)):
    inv = _invoice(user["lab_id"], iid)
    customer = db.one("SELECT * FROM customers WHERE id = %s", [inv["customer_id"]])
    data = render_invoice_pdf(inv, customer, get_lab(user["lab_id"]), _payments(iid))
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{inv["number"]}.pdf"'})


def _settle(conn, iid: int) -> dict:
    """Recompute paid and status from the payments. Cancelled invoices stay cancelled."""
    inv = conn.execute("SELECT * FROM invoices WHERE id = %s FOR UPDATE", [iid]).fetchone()
    paid = Decimal(str(conn.execute("SELECT COALESCE(sum(amount), 0) AS s FROM invoice_payments WHERE invoice_id = %s", [iid]).fetchone()["s"]))
    status = inv["status"] if inv["status"] == "cancelled" else payment_status(Decimal(str(inv["total"])), paid)
    return conn.execute("UPDATE invoices SET paid = %s, status = %s WHERE id = %s RETURNING *", [paid, status, iid]).fetchone()


@router.post("/invoices/{iid:int}/payments", status_code=201)
def add_payment(iid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    mode = s(b.get("mode"))
    if mode not in PAYMENT_MODES:
        raise bad_request("Pick how it was paid: " + ", ".join(PAYMENT_MODES))
    amount = to_money(b.get("amount"), "Amount")
    paid_on = s(b.get("paid_on")) or date.today().isoformat()
    try:
        if date.fromisoformat(paid_on) > date.today():
            raise bad_request("The payment date cannot be in the future")
    except ValueError:
        raise bad_request("Enter a valid payment date")
    with db.tx() as conn:
        inv = conn.execute("SELECT * FROM invoices WHERE id = %s AND lab_id = %s FOR UPDATE", [iid, user["lab_id"]]).fetchone()
        if not inv:
            raise not_found("Invoice not found")
        if inv["status"] == "cancelled":
            raise conflict("This invoice is cancelled")
        check_payment(amount, Decimal(str(inv["total"])), Decimal(str(inv["paid"] or 0)))
        conn.execute("INSERT INTO invoice_payments (invoice_id, lab_id, amount, mode, paid_on, note, created_by) VALUES (%s,%s,%s,%s,%s,%s,%s)",
                     [iid, user["lab_id"], amount, mode, paid_on, s(b.get("note"))[:200] or None, user["id"]])
        row = _settle(conn, iid)
    audit(user, "invoice", iid, "payment", {"amount": str(amount), "mode": mode})
    return {"invoice": _with_balance(row), "payments": _payments(iid)}


@router.delete("/invoices/{iid:int}/payments/{pid:int}")
def delete_payment(iid: int, pid: int, user: dict = Depends(require_admin)):
    with db.tx() as conn:
        if not conn.execute("SELECT 1 FROM invoices WHERE id = %s AND lab_id = %s", [iid, user["lab_id"]]).fetchone():
            raise not_found("Invoice not found")
        gone = conn.execute("DELETE FROM invoice_payments WHERE id = %s AND invoice_id = %s RETURNING amount", [pid, iid]).fetchone()
        if not gone:
            raise not_found("Payment not found")
        row = _settle(conn, iid)
    audit(user, "invoice", iid, "payment_removed", {"amount": str(gone["amount"])})
    return {"invoice": _with_balance(row), "payments": _payments(iid)}


@router.post("/invoices/{iid:int}/status")
def invoice_status(iid: int, b: dict = Depends(body), user: dict = Depends(require_admin)):
    """Cancel an invoice (frees its certificates to be billed again) or re-open a cancelled one.
    Paid status comes only from recorded payments."""
    status = s(b.get("status"))
    if status not in ("cancelled", "issued"):
        raise bad_request("Use Record payment to mark an invoice paid. Status can only be cancelled or issued.")
    with db.tx() as conn:
        inv = conn.execute("SELECT * FROM invoices WHERE id = %s AND lab_id = %s FOR UPDATE", [iid, user["lab_id"]]).fetchone()
        if not inv:
            raise not_found("Invoice not found")
        if status == "cancelled":
            if Decimal(str(inv["paid"] or 0)) > 0:
                raise conflict("Remove this invoice's payments first, then cancel it.")
            row = conn.execute("UPDATE invoices SET status = 'cancelled' WHERE id = %s RETURNING *", [iid]).fetchone()
        else:
            clash = _invoiced_ids([l["certificate_id"] for l in inv["lines"] if l.get("certificate_id")])
            if clash:
                raise conflict("Some of its certificates are on another invoice now, so it cannot be re-opened.")
            conn.execute("UPDATE invoices SET status = 'issued' WHERE id = %s", [iid])
            row = _settle(conn, iid)
    audit(user, "invoice", iid, "status", {"status": status})
    return {"invoice": _with_balance(row)}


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
