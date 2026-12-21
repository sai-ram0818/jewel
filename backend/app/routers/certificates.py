"""Certificates: list/filter (6.2), finish page (6.6), standalone create (6.7),
description builder (8), photos, WhatsApp share, bulk actions."""
from __future__ import annotations

import json
import re
from urllib.parse import quote

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from reportlab.graphics import renderSVG
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing





from .. import db
from ..config import PUBLIC_BASE_URL
from ..deps import audit, body, require_admin, require_auth
from ..errors import bad_request, conflict, not_found
from ..lib.dates import format_date_time, ist_to_utc
from ..lib.description import DEFAULT_COMMENT, BuildError, build_description
from ..lib.billing import to_money
from ..lib.item_codes import ATTRIBUTES, DEFAULT_SAVED_CODES, MAIN_CODES, ItemCodeError, build_item_code, clean_colour, default_report_type, long_code_suffix, normalize_base
from ..lib.numbers import FilterError, parse_numbers_filter
from ..lib.util import nil_if_empty, num_or_null, pagination, s, truthy
from ..pdf.certificate import render_certificate_pdf, render_many
from ..pdf.report import render_full_report_pdf
from ..services import photos
from ..services.certificates import create_certificate, pick_report_format
from ..services.counters import next_counter_block
from ..services.labs import get_lab, member_badge

router = APIRouter(prefix="/api")
REPORT_TYPES = ("JD", "GS", "LD", "RD")


def cert_url(cert_no: str) -> str:
    return f"{PUBLIC_BASE_URL}/cert/{cert_no}"


def load_cert(lab_id: int, cid) -> dict:
    c = db.one(
        """SELECT c.*, cu.name AS customer_name, cu.phone AS customer_phone, cu.code AS customer_code
             FROM certificates c JOIN customers cu ON cu.id = c.customer_id
            WHERE c.id = %s AND c.lab_id = %s AND c.deleted_at IS NULL""", [int(cid), lab_id],
    )
    if not c:
        raise not_found("Certificate not found")
    return c


def photo_view(p: dict) -> dict:
    return {"id": p["id"], "url": photos.public_url(p["storage_key"]), "thumb": photos.public_url(p["thumb_key"])}


# ------------------------------------------------------------------ list
SORTS = {
    "serial_no desc": "c.serial_no DESC",
    "serial_no asc": "c.serial_no ASC",
    "date desc": "COALESCE(c.finished_at, c.created_at) DESC",
    "date asc": "COALESCE(c.finished_at, c.created_at) ASC",
    "customer asc": "cu.name ASC",
}


@router.get("/certificates")
def list_certificates(request: Request, user: dict = Depends(require_auth)):
    qp = request.query_params
    page, size, offset, limit = pagination(qp)
    params: list = [user["lab_id"]]
    where = ["c.lab_id = %s", "c.deleted_at IS NULL"]

    def add(v) -> str:
        params.append(v)
        return "%s"

    status = s(qp.get("status")) or "all"
    if status in ("finished", "not_finished"):
        where.append(f"c.status = {add(status)}")

    types = [t.strip().upper() for raw in qp.getlist("type") for t in raw.split(",")]
    types = [t for t in types if t in REPORT_TYPES]
    if types:
        where.append(f"c.report_type = ANY({add(types)})")

    q = s(qp.get("q"))
    if q:
        like = f"%{q}%"
        cols = ["c.cert_no", "c.long_code", "c.alpax_code", "c.item_code", "cu.name", "cu.phone", "c.description", "c.color", "c.comments"]
        where.append("(" + " OR ".join(f"{col} ILIKE {add(like)}" for col in cols) + ")")

    numbers = s(qp.get("numbers"))
    if numbers:
        try:
            parsed = parse_numbers_filter(numbers, "c.serial_no")
        except FilterError as e:
            raise bad_request(str(e))
        if parsed:
            where.append(parsed[0])
            params.extend(parsed[1])

    customer = s(qp.get("customer"))
    if customer:
        if customer.isdigit() and len(customer) < 8:
            where.append(f"c.customer_id = {add(int(customer))}")
        else:
            like = f"%{customer}%"
            where.append(f"(cu.name ILIKE {add(like)} OR cu.phone ILIKE {add(like)})")

    frm = ist_to_utc(qp.get("issued_from"), qp.get("issued_from_time"), False)
    to = ist_to_utc(qp.get("issued_to"), qp.get("issued_to_time"), True)
    if frm:
        where.append(f"COALESCE(c.finished_at, c.created_at) >= {add(frm)}")
    if to:
        where.append(f"COALESCE(c.finished_at, c.created_at) <= {add(to)}")
    for col in ("report_format", "color", "clarity"):
        v = s(qp.get(col))
        if v:
            where.append(f"c.{col} ILIKE {add(f'%{v}%')}")
    if s(qp.get("created_by")).isdigit():
        where.append(f"c.created_by = {add(int(qp['created_by']))}")
    if s(qp.get("document_number")).isdigit():
        where.append(f"d.number = {add(int(qp['document_number']))}")

    sort = SORTS.get(s(qp.get("sort")).lower(), "c.serial_no DESC")
    base = f"""FROM certificates c
                 JOIN customers cu ON cu.id = c.customer_id
                 LEFT JOIN documents d ON d.id = c.document_id
                 LEFT JOIN users cb ON cb.id = c.created_by
                WHERE {' AND '.join(where)}"""
    if qp.get("ids_only") == "1":
        # "Select all" across every page: only finished certificates are printable; 200 is the print-job cap.
        fin = f"{base} AND c.status = 'finished'"
        n = int(db.one(f"SELECT count(*) AS n {fin}", params)["n"])
        picked = db.all_(f"SELECT c.id, c.serial_no {fin} ORDER BY {sort} LIMIT 200", params)
        return {"items": [{"id": r["id"], "serial_no": r["serial_no"]} for r in picked], "total": n}
    total = int(db.one(f"SELECT count(*) AS n {base}", params)["n"])
    rows = db.all_(
        f"""SELECT c.*, cu.name AS customer_name, cu.phone AS customer_phone, d.number AS document_number,
                   cb.display_name AS created_by_name
              {base} ORDER BY {sort} LIMIT %s OFFSET %s""", [*params, limit, offset],
    )
    return {
        "items": [{
            "id": r["id"], "serial_no": r["serial_no"], "cert_no": r["cert_no"], "long_code": r["long_code"],
            "alpax_code": r["alpax_code"], "item_code": r["item_code"], "created_by_name": r["created_by_name"],
            "customer": {"id": r["customer_id"], "name": r["customer_name"], "phone": r["customer_phone"]},
            "description": r["description"], "weight_g": r["weight_g"], "report_type": r["report_type"],
            "report_format": r["report_format"], "color": r["color"], "clarity": r["clarity"], "status": r["status"],
            "document_number": int(r["document_number"]) if r["document_number"] else None,
            "date": r["finished_at"] or r["created_at"],
            "date_display": format_date_time(r["finished_at"] or r["created_at"]),
        } for r in rows],
        "total": total, "page": page, "page_size": size,
    }


# -------------------------------------------------- code builder
def saved_codes(lab_id: int) -> list[str]:
    found = [r["value"] for r in db.all_(
        "SELECT value FROM lookup_values WHERE lab_id = %s AND kind = 'saved_code' AND is_active ORDER BY sort_order, value", [lab_id])]
    if found:
        return found
    # Nothing saved yet (or the one-time seeding has not run): offer the standard list rather than an empty dropdown,
    # unless an admin deliberately emptied it after seeding.
    seeded = db.one("SELECT 1 FROM lookup_values WHERE lab_id = %s AND kind = 'saved_code_seeded'", [lab_id])
    return [] if seeded else [c for c in DEFAULT_SAVED_CODES if c not in MAIN_CODES]


@router.get("/certificate-codes")
def certificate_codes(user: dict = Depends(require_auth)):
    return {
        "main": [{"code": c, "report_type": rt} for c, rt in MAIN_CODES.items()],
        "saved": [{"code": c, "report_type": default_report_type(c)} for c in saved_codes(user["lab_id"])],
        "attributes": [{"key": k, "label": lbl, "abbr": ab} for k, (lbl, ab) in ATTRIBUTES.items()],
    }


@router.post("/certificate-codes/preview")
def certificate_code_preview(b: dict = Depends(body), user: dict = Depends(require_auth)):
    try:
        return {"item_code": build_item_code(normalize_base(b.get("base_code")), b.get("colour"), b.get("attributes") or [])}
    except ItemCodeError as e:
        raise bad_request(str(e))


# -------------------------------------------------- standalone creation
@router.post("/certificates", status_code=201)
def create_standalone(b: dict = Depends(body), user: dict = Depends(require_auth)):
    customer_id = int(num_or_null(b.get("customer_id")) or 0)
    if not customer_id:
        raise bad_request("Pick a customer first")
    customer = db.one("SELECT * FROM customers WHERE id = %s AND lab_id = %s AND deleted_at IS NULL", [customer_id, user["lab_id"]])
    if not customer:
        raise not_found("Customer not found")
    lab = get_lab(user["lab_id"])
    rt = s(b.get("report_type")).upper()
    report_type = rt if rt in REPORT_TYPES else "JD"
    weight = num_or_null(b.get("weight_g"))
    amount = to_money(b.get("amount"), "Amount", allow_none=True)
    item_code = code_suffix = None
    attributes: list = []
    colour = ""
    base = normalize_base(b.get("base_code"))
    if base:
        if base not in MAIN_CODES and base not in DEFAULT_SAVED_CODES and base not in saved_codes(lab["id"]):
            raise bad_request("That code is not in the list of codes")
        if base in MAIN_CODES:
            report_type = MAIN_CODES[base]
        attributes = [a for a in (b.get("attributes") or []) if isinstance(a, str)]
        try:
            colour = clean_colour(b.get("colour"))
            item_code = build_item_code(base, colour, attributes)
        except ItemCodeError as e:
            raise bad_request(str(e))
        code_suffix = long_code_suffix(base)
    [serial_no] = next_counter_block(lab["id"], "certificate_serial", 1)
    with db.tx() as conn:
        cert = create_certificate(conn, lab, {
            "serial_no": serial_no, "customer_id": customer["id"], "report_type": report_type,
            "description": nil_if_empty(b.get("description")), "weight_g": weight,
            "report_format": pick_report_format(customer, lab), "receipt_notes": {},
            "builder_state": {"metal": "", "item": s(b.get("description")), "polish": "",
                              "weight_g": weight if weight is not None else "", "pcs": "", "stone": "",
                              "gem_count": "", "colored_count": "", "ct_wt": ""},
            "created_by": user["id"], "item_code": item_code, "code_suffix": code_suffix,
            "code_attributes": attributes, "color": colour or None, "amount": amount,
        })
    audit(user, "certificate", cert["id"], "create", {"cert_no": cert["cert_no"], "standalone": True, "item_code": item_code})
    return {"id": cert["id"], "cert_no": cert["cert_no"], "long_code": cert["long_code"], "serial_no": cert["serial_no"],
            "item_code": item_code}


# ------------------------------------------------------ finish page data
@router.get("/certificates/{cid:int}/edit")
def edit_data(cid: int, user: dict = Depends(require_auth)):
    lab_id = user["lab_id"]
    c = load_cert(lab_id, cid)
    photo = photos.get_photo(lab_id, c["primary_photo_id"]) if c["primary_photo_id"] else None
    templates = db.all_("SELECT id, text FROM comment_templates WHERE lab_id = %s ORDER BY sort_order, id", [lab_id])
    lookups = db.all_("SELECT kind, value FROM lookup_values WHERE lab_id = %s AND is_active ORDER BY kind, sort_order, value", [lab_id])
    frequent = db.all_(
        """SELECT 'color' AS kind, color AS value, count(*) AS n FROM certificates
            WHERE lab_id = %(l)s AND deleted_at IS NULL AND color IS NOT NULL AND color <> '' GROUP BY color
           UNION ALL
           SELECT 'clarity', clarity, count(*) FROM certificates
            WHERE lab_id = %(l)s AND deleted_at IS NULL AND clarity IS NOT NULL AND clarity <> '' GROUP BY clarity
           UNION ALL
           SELECT 'shape_cut', shape_cut, count(*) FROM certificates
            WHERE lab_id = %(l)s AND deleted_at IS NULL AND shape_cut IS NOT NULL AND shape_cut <> '' GROUP BY shape_cut
           ORDER BY n DESC LIMIT 60""", {"l": lab_id},
    )
    suggestions: dict[str, list] = {}
    for l in lookups:
        suggestions.setdefault(l["kind"], []).append(l["value"])
    for f in frequent:
        lst = suggestions.setdefault(f["kind"], [])
        if f["value"] not in lst:
            lst.append(f["value"])
    lab = get_lab(lab_id)
    suffix_map = lab.get("suffix_map") or {}
    if isinstance(suffix_map, str):
        suffix_map = json.loads(suffix_map)
    return {
        "certificate": {
            **{k: c[k] for k in ("id", "cert_no", "long_code", "alpax_code", "serial_no", "report_type", "status",
                                 "description", "shape_cut", "total_est_weight", "color", "clarity", "comments",
                                 "report_format", "weight_g", "finished_at", "qr_url", "item_code", "amount")},
            "customer": {"id": c["customer_id"], "name": c["customer_name"], "phone": c["customer_phone"], "code": c["customer_code"]},
            "finished_at_display": format_date_time(c["finished_at"]),
            "public_url": cert_url(c["cert_no"]),
        },
        "heading": f"Finish {suffix_map.get(c['report_type']) or 'ART'}",
        "member_badge": member_badge(lab),
        "photo": photo_view(photo) if photo else None,
        "receipt_notes": c["receipt_notes"] or {},
        "builder_state": c["builder_state"] or {},
        "comment_templates": templates,
        "default_comment": DEFAULT_COMMENT,
        "suggestions": suggestions,
    }


# ------------------------------------------------------------ draft save
EDITABLE = ("description", "shape_cut", "total_est_weight", "color", "clarity", "comments", "report_format", "qr_url")


def clean_qr_url(v) -> str | None:
    """Custom link for the card's QR code: blank (use the e-copy page) or an http(s) URL."""
    v = s(v)
    if not v:
        return None
    if not re.match(r"^https?://\S+$", v, re.I) or len(v) > 1000:
        raise bad_request("QR link must be a full web address starting with http:// or https://")
    return v


def invoiced(cert_id: int) -> bool:
    """True when the certificate is on an invoice that has not been cancelled."""
    return bool(db.one(
        """SELECT 1 FROM invoices WHERE status <> 'cancelled'
              AND lines @> jsonb_build_array(jsonb_build_object('certificate_id', %s::int)) LIMIT 1""", [cert_id]))


def amount_change(c: dict, b: dict):
    """(True, new amount) when the request carries an amount that differs from the saved one; refuses once invoiced."""
    if "amount" not in b:
        return False, None
    new = to_money(b.get("amount"), "Amount", allow_none=True)
    old = to_money(c.get("amount"), "Amount", allow_none=True)
    if new == old:
        return False, None
    if invoiced(c["id"]):
        raise conflict("This certificate is already on an invoice, so its amount can no longer be changed. Cancel the invoice first.")
    return True, new


@router.patch("/certificates/{cid:int}")
def save_draft(cid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    c = load_cert(user["lab_id"], cid)
    sets, params = [], []
    for col in EDITABLE:
        if col in b:
            sets.append(f"{col} = %s")
            params.append(clean_qr_url(b.get(col)) if col == "qr_url" else nil_if_empty(b.get(col)))
    if "builder_state" in b:
        sets.append("builder_state = %s")
        params.append(json.dumps(b.get("builder_state") or {}))
    changed, new_amount = amount_change(c, b)
    if changed:
        sets.append("amount = %s")
        params.append(new_amount)
    if not sets:
        return {"certificate": c}
    row = db.one(f"UPDATE certificates SET {', '.join(sets)}, updated_at = now(), pdf_cache_key = NULL WHERE id = %s RETURNING *",
                 [*params, c["id"]])
    audit(user, "certificate", c["id"], "save_draft")
    return {"certificate": row}


# ---------------------------------------------------------------- finish
@router.post("/certificates/{cid:int}/finish")
def finish(cid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    c = load_cert(user["lab_id"], cid)
    description = s(b.get("description"))
    report_format = s(b.get("report_format")) or c["report_format"]
    if len(description) < 10:
        raise bad_request("Description is required (at least 10 characters)")
    if not report_format:
        raise bad_request("Report format is required")
    qr_url = clean_qr_url(b["qr_url"]) if "qr_url" in b else c.get("qr_url")
    amt_changed, new_amount = amount_change(c, b)
    shape_cut, total_est = s(b.get("shape_cut")), s(b.get("total_est_weight"))
    color, clarity = s(b.get("color")), s(b.get("clarity"))
    warnings = [msg for val, msg in ((shape_cut, "Shape / Cut is empty"), (total_est, "Total estimated weight is empty"),
                                     (color, "Color is empty"), (clarity, "Clarity is empty")) if not val]
    if warnings and not truthy(b.get("force")):
        return {"ok": False, "warnings": warnings, "needs_confirmation": True}

    with db.tx() as conn:
        updated = conn.execute(
            """UPDATE certificates
                  SET description = %s, shape_cut = %s, total_est_weight = %s, color = %s, clarity = %s,
                      comments = %s, report_format = %s, qr_url = %s, status = 'finished',
                      finished_at = COALESCE(finished_at, now()), finished_by = %s,
                      builder_state = COALESCE(%s::jsonb, builder_state),
                      amount = CASE WHEN %s THEN %s ELSE amount END,
                      pdf_cache_key = NULL, updated_at = now()
                WHERE id = %s RETURNING *""",
            [description, nil_if_empty(shape_cut), nil_if_empty(total_est), nil_if_empty(color), nil_if_empty(clarity),
             nil_if_empty(b.get("comments")), report_format, qr_url, user["id"],
             json.dumps(b["builder_state"]) if b.get("builder_state") else None, amt_changed, new_amount, c["id"]],
        ).fetchone()
        conn.execute("UPDATE customers SET last_report_format_used = %s, updated_at = now() WHERE id = %s",
                     [report_format, c["customer_id"]])
    audit(user, "certificate", c["id"], "refinish" if c["status"] == "finished" else "finish", {"report_format": report_format})
    return {
        "ok": True, "cert_no": updated["cert_no"], "long_code": updated["long_code"], "serial_no": updated["serial_no"],
        "public_url": cert_url(updated["cert_no"]), "pdf_url": f"/api/public/certificates/{updated['cert_no']}/pdf",
        "warnings": warnings, "message": "Certificate Finished!",
    }


@router.delete("/certificates/{cid:int}")
def delete_certificate(cid: int, user: dict = Depends(require_admin)):
    c = load_cert(user["lab_id"], cid)
    db.execute("UPDATE certificates SET deleted_at = now(), updated_at = now() WHERE id = %s", [c["id"]])
    audit(user, "certificate", c["id"], "delete", {"cert_no": c["cert_no"]})
    return {"ok": True}


# ------------------------------------------------------------------ bulk
@router.post("/certificates/bulk")
def bulk(b: dict = Depends(body), user: dict = Depends(require_auth)):
    ids = [int(x) for x in (b.get("ids") if isinstance(b.get("ids"), list) else []) if num_or_null(x)]
    action = s(b.get("action"))
    if not ids:
        raise bad_request("Select at least one certificate")
    rows = db.all_("SELECT * FROM certificates WHERE lab_id = %s AND id = ANY(%s) AND deleted_at IS NULL ORDER BY serial_no",
                   [user["lab_id"], ids])
    if not rows:
        raise not_found("No matching certificates")
    if action == "delete":
        if user["role"] != "admin":
            raise conflict("Only an admin can delete certificates")
        db.execute("UPDATE certificates SET deleted_at = now() WHERE id = ANY(%s)", [[r["id"] for r in rows]])
        audit(user, "certificate", ",".join(map(str, ids)), "bulk_delete")
        return {"ok": True, "deleted": len(rows)}
    if action == "print":
        lab = get_lab(user["lab_id"])
        pages = [(r, db.one("SELECT * FROM photos WHERE id = %s", [r["primary_photo_id"]]) if r["primary_photo_id"] else None,
                  cert_url(r["cert_no"])) for r in rows]
        data = render_many(pages, lab, print_mode=True)
        return Response(data, media_type="application/pdf",
                        headers={"Content-Disposition": 'inline; filename="certificates.pdf"'})
    raise bad_request("Unknown bulk action")


# ---------------------------------------------------------------- photos
def _attach(cert_id: int, photo_id: int) -> None:
    db.execute("UPDATE photos SET certificate_id = %s WHERE id = %s", [cert_id, photo_id])
    db.execute("UPDATE certificates SET primary_photo_id = %s, pdf_cache_key = NULL, updated_at = now() WHERE id = %s",
               [photo_id, cert_id])


@router.post("/certificates/{cid:int}/photo")
async def upload_photo(cid: int, request: Request, user: dict = Depends(require_auth)):
    c = await run_in_threadpool(load_cert, user["lab_id"], cid)
    form = await request.form()
    f = form.get("photo")
    if f is None or isinstance(f, str):
        raise bad_request("No image received")
    if not photos.ACCEPTED.match(f.content_type or ""):
        raise bad_request("Upload a jpg, png, webp or heic image")
    data = await f.read()
    if len(data) > photos.MAX_BYTES:
        raise bad_request("That image is too large (max 15 MB)")

    def work():
        photo = photos.store_image(data, user["lab_id"], user["id"], "upload", f.filename)
        _attach(c["id"], photo["id"])
        audit(user, "certificate", c["id"], "photo")
        return photo

    photo = await run_in_threadpool(work)
    return {"message": "Photo saved.", "photo": photo_view(photo)}


@router.post("/certificates/{cid:int}/photo/from-inbox")
def photo_from_inbox(cid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    c = load_cert(user["lab_id"], cid)
    photo = photos.get_photo(user["lab_id"], int(num_or_null(b.get("photo_id")) or 0))
    if not photo:
        raise not_found("Photo not found")
    _attach(c["id"], photo["id"])
    audit(user, "certificate", c["id"], "photo_from_inbox", {"photo_id": photo["id"]})
    return {"message": "Photo saved.", "photo": photo_view(photo)}


# -------------------------------------------------------------- WhatsApp
@router.post("/certificates/{cid:int}/share/whatsapp")
def share_whatsapp(cid: int, user: dict = Depends(require_auth)):
    c = load_cert(user["lab_id"], cid)
    lab = get_lab(user["lab_id"])
    phone = re.sub(r"\D", "", str(c["customer_phone"] or ""))
    text = ((lab.get("whatsapp_template") or "Your {lab} certificate {cert_no} is ready: {url}")
            .replace("{lab}", lab.get("short_name") or lab["name"], 1)
            .replace("{cert_no}", c["cert_no"], 1)
            .replace("{url}", cert_url(c["cert_no"]), 1))
    url = f"https://wa.me/{'91' + phone if len(phone) == 10 else phone}?text={quote(text, safe='')}"
    audit(user, "certificate", c["id"], "share_whatsapp")
    return {"url": url, "text": text}


# ---------------------------------------------------- description builder
@router.post("/description/build")
def description_build(b: dict = Depends(body), user: dict = Depends(require_auth)):
    inputs = b.get("inputs") or b
    try:
        out = build_description(inputs, b.get("current") or {})
    except BuildError as e:
        raise bad_request(str(e), {"missing": getattr(e, "missing", [])})
    if b.get("certificate_id"):
        db.execute("UPDATE certificates SET builder_state = %s, updated_at = now() WHERE id = %s AND lab_id = %s",
                   [json.dumps(inputs), int(num_or_null(b.get("certificate_id")) or 0), user["lab_id"]])
    return out


@router.get("/certificates/{cid:int}/pdf")
def staff_pdf(cid: int, request: Request, user: dict = Depends(require_auth)):
    """Staff preview of the PDF (E-COPY mark off with ?print=1)."""
    c = load_cert(user["lab_id"], cid)
    lab = get_lab(user["lab_id"])
    photo = photos.get_photo(user["lab_id"], c["primary_photo_id"]) if c["primary_photo_id"] else None
    data = render_certificate_pdf(c, lab, photo, cert_url(c["cert_no"]), request.query_params.get("print") == "1")
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'inline; filename="{c["cert_no"]}.pdf"'})


# ------------------------------------------------------ full A4 report
def _billing_for(cert: dict, customer: dict, lab: dict) -> dict:
    """This certificate's line from its invoice; or, when it has not been invoiced yet, a
    pro-forma line priced from the price list with the same GST rules Billing uses."""
    inv = db.one("SELECT * FROM invoices WHERE lab_id = %s AND lines @> %s::jsonb ORDER BY id DESC LIMIT 1",
                 [cert["lab_id"], json.dumps([{"certificate_id": cert["id"]}])])
    if inv:
        line = next((l for l in (inv["lines"] or []) if l.get("certificate_id") == cert["id"]), {})
        amount = float(line.get("amount") or 0)
        rate = float(inv["gst_rate"] or 0)
        tax = amount * rate / 100
        igst = float(inv["igst"] or 0) > 0
        return {"number": inv["number"], "date": inv["date"], "status": inv["status"],
                "description": line.get("description") or cert["cert_no"], "rate": line.get("rate") or amount,
                "amount": amount, "gst_rate": rate, "cgst": 0 if igst else tax / 2, "sgst": 0 if igst else tax / 2,
                "igst": tax if igst else 0, "total": amount + tax}
    price = db.one("SELECT price FROM price_list WHERE lab_id = %s AND report_type = %s", [cert["lab_id"], cert["report_type"]])
    amount = float(price["price"]) if price else 0.0
    rate = 18.0
    tax = amount * rate / 100
    lab_state = str(lab.get("gstin") or "36").strip()[:2]
    in_state = not customer.get("gst") or str(customer["gst"]).strip()[:2] == lab_state
    return {"number": None, "date": None, "status": "pro-forma",
            "description": f"{cert['cert_no']} — {cert.get('description') or cert['report_type']}",
            "rate": amount, "amount": amount, "gst_rate": rate,
            "cgst": tax / 2 if in_state else 0, "sgst": tax / 2 if in_state else 0, "igst": 0 if in_state else tax,
            "total": amount + tax}


@router.get("/certificates/{cid:int}/report.pdf")
def full_report_pdf(cid: int, request: Request, user: dict = Depends(require_auth)):
    """The A4 document handed over with the card: grading, client and invoice details."""
    c = load_cert(user["lab_id"], cid)
    lab = get_lab(user["lab_id"])
    customer = db.one("SELECT * FROM customers WHERE id = %s", [c["customer_id"]]) or {}
    photo = photos.get_photo(user["lab_id"], c["primary_photo_id"]) if c["primary_photo_id"] else None
    document = db.one("SELECT number, received_at FROM documents WHERE id = %s", [c["document_id"]]) if c["document_id"] else None
    grader = db.one("SELECT display_name FROM users WHERE id = %s", [c["finished_by"]]) if c.get("finished_by") else None
    data = render_full_report_pdf(c, lab, photo, customer, _billing_for(c, customer, lab), cert_url(c["cert_no"]),
                                  document=document, finished_by=grader and grader["display_name"])
    disp = "attachment" if request.query_params.get("download") == "1" else "inline"
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'{disp}; filename="{c["cert_no"]}-report.pdf"'})



# ------------------------------------------------------- custom QR codes
@router.post("/qr")
def make_qr(b: dict = Depends(body), user: dict = Depends(require_auth)):
    """CMS tool: a QR code (SVG) for any link or text the lab types in."""
    text = s(b.get("text"))
    if not text:
        raise bad_request("Enter a link or text to encode")
    if len(text) > 1000:
        raise bad_request("That is too long for a QR code (max 1000 characters)")
    widget = QrCodeWidget(text, barBorder=2)
    x0, y0, x1, y1 = widget.getBounds()
    d = Drawing(400, 400, transform=[400 / (x1 - x0), 0, 0, 400 / (y1 - y0), 0, 0])
    d.add(widget)
    return {"svg": renderSVG.drawToString(d)}
