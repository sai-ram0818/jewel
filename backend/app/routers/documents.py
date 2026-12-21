"""Lab reception documents (sections 6.4, 6.5). Creating a document also creates
one certificate per line that has a description - all in one transaction."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from .. import db
from ..config import PUBLIC_BASE_URL
from ..deps import audit, body, require_admin, require_auth
from ..errors import bad_request, conflict, not_found
from ..lib.billing import to_money
from ..lib.dates import format_date, format_date_time, ist_date_key
from ..lib.util import int_or_null, nil_if_empty, num_or_null, pagination, s
from ..pdf.certificate import render_many
from ..pdf.documents import render_job_sheet_pdf, render_receipt_pdf
from ..services.certificates import builder_state_for, create_certificate, pick_report_format, receipt_notes_for
from ..services.counters import next_counter_block
from ..services.labs import get_lab

router = APIRouter(prefix="/api")
REPORT_TYPES = {"JD", "GS", "LD", "RD"}


def clean_line(raw) -> dict | None:
    """Normalise one line from the request body. Lines without a description are dropped."""
    if not isinstance(raw, dict):
        return None
    description = s(raw.get("description"))
    if not description:
        return None
    rt = s(raw.get("report_type")).upper() or "JD"
    weight = raw.get("weight_g") if raw.get("weight_g") is not None else raw.get("weight")
    return {
        "id": int(num_or_null(raw.get("id")) or 0) or None,
        "report_type": rt if rt in REPORT_TYPES else "JD",
        "description": description,
        "weight_g": num_or_null(weight),
        "ct_wt": num_or_null(raw.get("ct_wt")),
        # kept verbatim so "40.50" survives the numeric column's rounding
        "weight_text": s(weight),
        "ct_text": s(raw.get("ct_wt")),
        "pcs": int_or_null(raw.get("pcs")),
        "metal": nil_if_empty(raw.get("metal")),
        "style": nil_if_empty(raw.get("style")),
        "amount": to_money(raw.get("amount"), "Amount", allow_none=True),
    }


def doc_shape(d: dict) -> dict:
    return {**d, "received_at_display": format_date_time(d.get("received_at")),
            "delivery_date_display": format_date(d.get("delivery_date"))}


def load_document(lab_id: int, doc_id) -> tuple[dict, list[dict]]:
    d = db.one(
        """SELECT d.*, cu.name AS customer_name, cu.phone AS customer_phone, cu.code AS customer_code,
                  cu.gst AS customer_gst, cu.address AS customer_address
             FROM documents d JOIN customers cu ON cu.id = d.customer_id
            WHERE d.id = %s AND d.lab_id = %s AND d.deleted_at IS NULL""", [int(doc_id), lab_id],
    )
    if not d:
        raise not_found("Document not found")
    lines = db.all_(
        """SELECT dl.*, c.cert_no, c.serial_no, c.status AS certificate_status, c.id AS cert_id
             FROM document_lines dl LEFT JOIN certificates c ON c.id = dl.certificate_id AND c.deleted_at IS NULL
            WHERE dl.document_id = %s ORDER BY dl.serial""", [d["id"]],
    )
    return d, lines


def _insert_line(conn, doc_id: int, serial: int, l: dict) -> dict:
    row = conn.execute(
        """INSERT INTO document_lines (document_id, serial, report_type, description, weight_g, ct_wt, pcs, metal, style, amount)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        [doc_id, serial, l["report_type"], l["description"], l["weight_g"], l["ct_wt"], l["pcs"], l["metal"], l["style"], l["amount"]],
    ).fetchone()
    return {**row, "weight_text": l["weight_text"], "ct_text": l["ct_text"]}


def _cert_for_line(conn, lab, document, line, customer_id, serial_no, report_format, user_id) -> dict:
    cert = create_certificate(conn, lab, {
        "serial_no": serial_no,
        "customer_id": customer_id,
        "document_id": document["id"],
        "document_line_id": line["id"],
        "report_type": line["report_type"],
        "description": line["description"],
        "weight_g": line["weight_g"],
        "amount": line.get("amount"),
        "report_format": report_format,
        "receipt_notes": receipt_notes_for(document, line),
        "builder_state": builder_state_for(line),
        "created_by": user_id,
    })
    conn.execute("UPDATE document_lines SET certificate_id = %s WHERE id = %s", [cert["id"], line["id"]])
    return cert


# ------------------------------------------------------------------ list
@router.get("/documents")
def list_documents(request: Request, user: dict = Depends(require_auth)):
    qp = request.query_params
    page, size, offset, limit = pagination(qp)
    status = s(qp.get("status")) or "active"
    q = s(qp.get("q"))
    params: list = [user["lab_id"]]
    where = "d.lab_id = %s AND d.deleted_at IS NULL"
    if status != "all":
        where += " AND d.status = %s"
        params.append(status)
    if s(qp.get("created_by")).isdigit():
        where += " AND d.created_by = %s"
        params.append(int(qp["created_by"]))
    if q:
        where += """ AND (d.number::text ILIKE %s OR d.customer_name_snapshot ILIKE %s
                     OR d.phone_snapshot ILIKE %s OR cu.name ILIKE %s OR cu.phone ILIKE %s)"""
        params += [f"%{q}%"] * 5
    total = db.one(f"SELECT count(*) AS n FROM documents d JOIN customers cu ON cu.id = d.customer_id WHERE {where}", params)["n"]
    items = db.all_(
        f"""SELECT d.*, cu.name AS customer_name, cu.phone AS customer_phone, ub.display_name AS created_by_name,
                   (SELECT count(*) FROM document_lines dl WHERE dl.document_id = d.id) AS items
              FROM documents d JOIN customers cu ON cu.id = d.customer_id LEFT JOIN users ub ON ub.id = d.created_by
             WHERE {where} ORDER BY d.number DESC LIMIT %s OFFSET %s""", [*params, limit, offset],
    )
    return {"items": [{**doc_shape(d), "items": int(d["items"])} for d in items],
            "total": int(total), "page": page, "page_size": size}


# ---------------------------------------------------------------- create
@router.post("/documents", status_code=201)
def create_document(b: dict = Depends(body), user: dict = Depends(require_auth)):
    customer_id = int(num_or_null(b.get("customer_id")) or 0)
    if not customer_id:
        raise bad_request("Pick a customer first")
    customer = db.one("SELECT * FROM customers WHERE id = %s AND lab_id = %s AND deleted_at IS NULL", [customer_id, user["lab_id"]])
    if not customer:
        raise not_found("Customer not found")
    lines = [l for l in (clean_line(x) for x in (b.get("lines") if isinstance(b.get("lines"), list) else [])) if l]
    if not lines:
        raise bad_request("Add at least one line with a description")

    delivery = s(b.get("delivery_date")) or ist_date_key()
    if user["role"] != "admin":
        yesterday = ist_date_key(datetime.now(timezone.utc) - timedelta(days=1))
        if delivery < yesterday:
            raise bad_request("Delivery date cannot be in the past")

    lab = get_lab(user["lab_id"])
    # Reserve every number first, so the transaction never waits on a lock.
    [number] = next_counter_block(lab["id"], "document_number", 1)
    serials = next_counter_block(lab["id"], "certificate_serial", len(lines))

    created = []
    with db.tx() as conn:
        document = conn.execute(
            """INSERT INTO documents
                 (lab_id, number, customer_id, customer_name_snapshot, phone_snapshot, contact_person,
                  submitted_by, reception_detail, item_type, comments, delivery_date, created_by, received_at)
               VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s, now()) RETURNING *""",
            [lab["id"], number, customer["id"],
             s(b.get("customer_name")) or customer["name"], s(b.get("phone")) or customer["phone"],
             nil_if_empty(b.get("contact_person")) or customer["contact_person"],
             nil_if_empty(b.get("submitted_by")), nil_if_empty(b.get("reception_detail")),
             nil_if_empty(b.get("item_type")), nil_if_empty(b.get("comments")), delivery, user["id"]],
        ).fetchone()
        report_format = pick_report_format(customer, lab)
        for i, l in enumerate(lines, start=1):
            line = _insert_line(conn, document["id"], i, l)
            cert = _cert_for_line(conn, lab, document, line, customer["id"], serials[i - 1], report_format, user["id"])
            created.append({"line_id": line["id"], "certificate_id": cert["id"], "cert_no": cert["cert_no"],
                            "serial_no": cert["serial_no"]})

    audit(user, "document", document["id"], "create", {"number": document["number"], "lines": len(lines)})
    return {"id": document["id"], "number": int(document["number"]), "certificates": created,
            "message": f"CREATED DOCUMENT #{document['number']}"}


# ------------------------------------------------------------------ read
@router.get("/documents/{doc_id:int}")
def get_document(doc_id: int, user: dict = Depends(require_auth)):
    d, lines = load_document(user["lab_id"], doc_id)
    return {"document": doc_shape(d), "lines": lines}


# ---------------------------------------------------------------- update
HEADER_COLS = ("customer_name_snapshot", "phone_snapshot", "contact_person", "submitted_by",
               "reception_detail", "item_type", "comments")


@router.patch("/documents/{doc_id:int}")
def update_document(doc_id: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    document, _ = load_document(user["lab_id"], doc_id)
    lab = get_lab(user["lab_id"])
    incoming = None
    if isinstance(b.get("lines"), list):
        incoming = [l for l in (clean_line(x) for x in b["lines"]) if l]
    new_serials = next_counter_block(lab["id"], "certificate_serial", len([l for l in incoming if not l["id"]])) if incoming else []
    next_idx = 0
    result = {"removed": 0, "added": 0, "updated": 0}

    with db.tx() as conn:
        sets, params = [], []
        for col in HEADER_COLS:
            if col in b:
                sets.append(f"{col} = %s")
                params.append(nil_if_empty(b.get(col)))
        if "delivery_date" in b:
            sets.append("delivery_date = %s")
            params.append(nil_if_empty(b.get("delivery_date")))
        if sets:
            conn.execute(f"UPDATE documents SET {', '.join(sets)}, updated_at = now() WHERE id = %s", [*params, document["id"]])

        if incoming is not None:
            existing = conn.execute(
                """SELECT dl.*, c.status AS certificate_status
                     FROM document_lines dl LEFT JOIN certificates c ON c.id = dl.certificate_id AND c.deleted_at IS NULL
                    WHERE dl.document_id = %s ORDER BY dl.serial""", [document["id"]],
            ).fetchall()
            keep = {l["id"] for l in incoming if l["id"]}
            for old in existing:  # removals
                if old["id"] in keep:
                    continue
                if old["certificate_id"] and old["certificate_status"] == "finished":
                    raise conflict("That line's certificate is already finished. Delete the certificate first.")
                if old["certificate_id"]:
                    conn.execute("UPDATE certificates SET deleted_at = now(), updated_at = now() WHERE id = %s", [old["certificate_id"]])
                conn.execute("DELETE FROM document_lines WHERE id = %s", [old["id"]])
                result["removed"] += 1

            customer = conn.execute("SELECT * FROM customers WHERE id = %s", [document["customer_id"]]).fetchone()
            report_format = pick_report_format(customer, lab)
            by_id = {e["id"]: e for e in existing}
            for serial, l in enumerate(incoming, start=1):  # upserts, renumbered in the given order
                old = by_id.get(l["id"]) if l["id"] else None
                if old:
                    row = conn.execute(
                        """UPDATE document_lines
                              SET serial = %s, report_type = %s, description = %s, weight_g = %s, ct_wt = %s,
                                  pcs = %s, metal = %s, style = %s, amount = %s, updated_at = now()
                            WHERE id = %s RETURNING *""",
                        [serial, l["report_type"], l["description"], l["weight_g"], l["ct_wt"], l["pcs"], l["metal"], l["style"], l["amount"], old["id"]],
                    ).fetchone()
                    line = {**row, "weight_text": l["weight_text"], "ct_text": l["ct_text"]}
                    if old["certificate_id"]:
                        conn.execute(
                            """UPDATE certificates
                                  SET receipt_notes = %s,
                                      weight_g = CASE WHEN status = 'not_finished' THEN %s ELSE weight_g END,
                                      description = CASE WHEN status = 'not_finished' THEN %s ELSE description END,
                                      amount = CASE WHEN EXISTS (SELECT 1 FROM invoices i WHERE i.status <> 'cancelled'
                                                      AND i.lines @> jsonb_build_array(jsonb_build_object('certificate_id', certificates.id)))
                                                    THEN amount ELSE %s END,
                                      updated_at = now()
                                WHERE id = %s""",
                            [json.dumps(receipt_notes_for(document, line)), line["weight_g"], line["description"], line["amount"], old["certificate_id"]],
                        )
                    result["updated"] += 1
                else:
                    line = _insert_line(conn, document["id"], serial, l)
                    _cert_for_line(conn, lab, document, line, document["customer_id"], new_serials[next_idx], report_format, user["id"])
                    next_idx += 1
                    result["added"] += 1

    audit(user, "document", document["id"], "update", result)
    fresh, lines = load_document(user["lab_id"], document["id"])
    return {"document": doc_shape(fresh), "lines": lines, **result}


# ---------------------------------------------------------- close/reopen
@router.post("/documents/{doc_id:int}/close")
def close_document(doc_id: int, user: dict = Depends(require_auth)):
    document, _ = load_document(user["lab_id"], doc_id)
    db.execute("UPDATE documents SET status='closed', closed_at = now(), closed_by = %s, updated_at = now() WHERE id = %s",
               [user["id"], document["id"]])
    audit(user, "document", document["id"], "close")
    return {"ok": True}


@router.post("/documents/{doc_id:int}/reopen")
def reopen_document(doc_id: int, user: dict = Depends(require_auth)):
    document, _ = load_document(user["lab_id"], doc_id)
    db.execute("UPDATE documents SET status='active', closed_at = NULL, closed_by = NULL, updated_at = now() WHERE id = %s",
               [document["id"]])
    audit(user, "document", document["id"], "reopen")
    return {"ok": True}


@router.delete("/documents/{doc_id:int}")
def delete_document(doc_id: int, user: dict = Depends(require_admin)):
    document, lines = load_document(user["lab_id"], doc_id)
    if any(l["certificate_status"] == "finished" for l in lines):
        raise conflict("This document has finished certificates and cannot be deleted.")
    with db.tx() as conn:
        conn.execute("UPDATE certificates SET deleted_at = now() WHERE document_id = %s AND deleted_at IS NULL", [document["id"]])
        conn.execute("UPDATE documents SET deleted_at = now() WHERE id = %s", [document["id"]])
    audit(user, "document", document["id"], "delete")
    return {"ok": True}


# ------------------------------------------------------------------ PDFs
def pdf_response(data: bytes, name: str, disposition: str = "inline") -> Response:
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'{disposition}; filename="{name}"'})


@router.get("/documents/{doc_id:int}/receipt.pdf")
def receipt_pdf(doc_id: int, user: dict = Depends(require_auth)):
    d, lines = load_document(user["lab_id"], doc_id)
    return pdf_response(render_receipt_pdf(d, lines, get_lab(user["lab_id"])), f"receipt-{d['number']}.pdf")


@router.get("/documents/{doc_id:int}/jobsheet.pdf")
def jobsheet_pdf(doc_id: int, user: dict = Depends(require_auth)):
    d, lines = load_document(user["lab_id"], doc_id)
    return pdf_response(render_job_sheet_pdf(d, lines, get_lab(user["lab_id"])), f"jobsheet-{d['number']}.pdf")


@router.get("/documents/{doc_id:int}/certificates.pdf")
def certificates_pdf(doc_id: int, user: dict = Depends(require_auth)):
    """The finished certificates of this document merged into one PDF."""
    d, _ = load_document(user["lab_id"], doc_id)
    certs = db.all_("""SELECT * FROM certificates
                        WHERE document_id = %s AND status = 'finished' AND deleted_at IS NULL ORDER BY serial_no""", [d["id"]])
    if not certs:
        raise not_found("No finished certificates on this document yet")
    pages = [(c, db.one("SELECT * FROM photos WHERE id = %s", [c["primary_photo_id"]]) if c["primary_photo_id"] else None,
              f"{PUBLIC_BASE_URL}/cert/{c['cert_no']}") for c in certs]
    return pdf_response(render_many(pages, get_lab(user["lab_id"])), f"certificates-{d['number']}.pdf")
