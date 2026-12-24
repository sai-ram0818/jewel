"""Public, unauthenticated endpoints (9): certificate JSON, its PDF and the
Verify lookup. Only finished, non-deleted certificates are visible, and
customer phone numbers never appear in a public payload. The HTML pages
(/cert/:no, /verify-report) are React routes on the frontend now."""
from __future__ import annotations

import re
from datetime import datetime

from fastapi import APIRouter, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse, Response
from reportlab.graphics import renderSVG
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing

from .. import db
from ..config import PUBLIC_BASE_URL
from ..deps import client_ip, lab_user
from ..errors import HttpError, not_found
from ..lib.dates import format_date
from ..lib.util import s
from ..pdf.card import fix_description, render_card_jpeg, render_card_pdf
from ..pdf.certificate import display_weight, render_certificate_pdf
from ..security import SlidingWindow
from ..services import photos
from ..services.labs import default_lab, get_lab, member_badge

router = APIRouter(prefix="/api/public")
_limiter = SlidingWindow()


def _limit(request: Request, bucket: str, max_hits: int) -> None:
    if not _limiter.allow(f"{bucket}:{client_ip(request)}", max_hits, 60):
        raise HttpError(429, "Too many requests. Please slow down.")


def find_public(code: str, allow_draft: bool = False) -> dict | None:
    c = db.one(
        """SELECT c.*, cu.name AS customer_name
             FROM certificates c JOIN customers cu ON cu.id = c.customer_id
            WHERE c.deleted_at IS NULL
              AND (upper(c.cert_no) = upper(%(c)s) OR upper(c.long_code) = upper(%(c)s) OR upper(c.alpax_code) = upper(%(c)s))
            LIMIT 1""", {"c": code},
    )
    if not c or (c["status"] != "finished" and not allow_draft):
        return None
    return c


def _photo(c: dict) -> dict | None:
    return db.one("SELECT * FROM photos WHERE id = %s", [c["primary_photo_id"]]) if c["primary_photo_id"] else None


def _version(updated_at) -> int:
    """Cache-busting number from updated_at. The database layer hands timestamps back as ISO strings
    (a datetime in some setups), so accept both; never let this break the page."""
    try:
        if not updated_at:
            return 0
        if isinstance(updated_at, str):
            updated_at = datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
        return int(updated_at.timestamp())
    except (ValueError, AttributeError, OverflowError):
        return 0


def payload(c: dict, user: dict | None) -> dict:
    lab = get_lab(c["lab_id"]) or {}
    photo = _photo(c)
    out = {
        "cert_no": c["cert_no"], "long_code": c["long_code"], "report_type": c["report_type"],
        "description": fix_description(c["description"]), "shape_cut": c["shape_cut"],
        "total_est_weight": display_weight(c["total_est_weight"]),
        "color": c["color"], "clarity": c["clarity"], "comments": c["comments"],
        "issued_on": format_date(c["finished_at"]) if c["finished_at"] else None,
        "photo_url": photos.public_url(photo["storage_key"]) if photo else None,
        "pdf_url": f"/api/public/certificates/{c['cert_no']}/pdf",
        # The e-copy card as a real picture, so it can be saved with right-click. ?v= changes on every edit.
        "card_image_url": f"/api/public/certificates/{c['cert_no']}/card.jpg?v={_version(c.get('updated_at'))}",
        "public_url": f"{PUBLIC_BASE_URL}/cert/{c['cert_no']}",
        "lab": {**{k: lab.get(k) for k in ("name", "short_name", "logo_url", "terms_url")},
                "member_badge": member_badge(lab)},
        "status": c["status"],
    }
    if user and user["lab_id"] == c["lab_id"]:
        out.update({"id": c["id"], "can_edit": True, "can_delete": user["role"] == "admin",
                    "customer": {"id": c["customer_id"], "name": c["customer_name"]}})
    return out


@router.get("/lab")
def public_lab():
    """Name and logo for public pages (verify, not-found)."""
    lab = default_lab() or {}
    return {k: lab.get(k) for k in ("name", "short_name", "logo_url", "terms_url")}


@router.get("/certificates/{cert_no}")
def public_certificate(cert_no: str, request: Request):
    _limit(request, "cert", 120)
    user = lab_user(request)
    c = find_public(s(cert_no), allow_draft=request.query_params.get("preview") == "1" and bool(user))
    if not c:
        raise not_found("Certificate not found")
    return payload(c, user)


@router.get("/certificates/{cert_no}/pdf")
def public_pdf(cert_no: str, request: Request):
    _limit(request, "pdf", 60)
    user = lab_user(request)
    c = find_public(s(cert_no), allow_draft=bool(user))
    if not c:
        raise not_found("Certificate not found")
    data = render_certificate_pdf(c, get_lab(c["lab_id"]), _photo(c), f"{PUBLIC_BASE_URL}/cert/{c['cert_no']}",
                                  request.query_params.get("print") == "1" and bool(user))
    disp = "attachment" if request.query_params.get("download") == "1" else "inline"
    return Response(data, media_type="application/pdf", headers={
        "Content-Disposition": f'{disp}; filename="{c["cert_no"]}.pdf"', "Cache-Control": "public, max-age=120"})


@router.get("/certificates/{cert_no}/card.jpg")
async def public_card_jpg(cert_no: str, request: Request):
    """The e-copy card as a JPEG (85.6 x 54 mm at 300 dpi). Same visibility rules as the PDF."""
    _limit(request, "card", 60)
    user = lab_user(request)
    c = find_public(s(cert_no), allow_draft=request.query_params.get("preview") == "1" and bool(user))
    if not c:
        raise not_found("Certificate not found")
    lab = get_lab(c["lab_id"]) or {}
    data = await run_in_threadpool(render_card_jpeg, c, lab, _photo(c), f"{PUBLIC_BASE_URL}/cert/{c['cert_no']}", "ecopy", True)
    disp = "attachment" if request.query_params.get("download") == "1" else "inline"
    return Response(data, media_type="image/jpeg", headers={
        "Content-Disposition": f'{disp}; filename="{c["cert_no"]}.jpg"', "Cache-Control": "public, max-age=120"})


@router.get("/certificates/{cert_no}/card.pdf")
async def public_card_pdf(cert_no: str, request: Request):
    """The e-copy card on its own, as a one-page wallet-size PDF ("PDF Only" on the certificate page)."""
    _limit(request, "cardpdf", 60)
    user = lab_user(request)
    c = find_public(s(cert_no), allow_draft=request.query_params.get("preview") == "1" and bool(user))
    if not c:
        raise not_found("Certificate not found")
    lab = get_lab(c["lab_id"]) or {}
    data = await run_in_threadpool(render_card_pdf, c, lab, _photo(c), f"{PUBLIC_BASE_URL}/cert/{c['cert_no']}", "ecopy", True)
    disp = "attachment" if request.query_params.get("download") == "1" else "inline"
    return Response(data, media_type="application/pdf", headers={
        "Content-Disposition": f'{disp}; filename="{c["cert_no"]}-card.pdf"', "Cache-Control": "public, max-age=120"})


@router.get("/certificates/{cert_no}/qr.svg")
def certificate_qr(cert_no: str, request: Request):
    """QR code (SVG) of a certificate's public page, for the wallet card and its e-copy.
    Encodes only our own URL for that number, so it needs no lookup."""
    _limit(request, "qr", 240)
    code = re.sub(r"[^A-Za-z0-9-]", "", s(cert_no))[:40]
    if not code:
        raise not_found("Certificate not found")
    row = db.one("SELECT qr_url FROM certificates WHERE upper(cert_no) = upper(%s) AND deleted_at IS NULL", [code])
    widget = QrCodeWidget((row and row.get("qr_url")) or f"{PUBLIC_BASE_URL}/cert/{code}", barBorder=0)
    x0, y0, x1, y1 = widget.getBounds()
    d = Drawing(200, 200, transform=[200 / (x1 - x0), 0, 0, 200 / (y1 - y0), 0, 0])
    d.add(widget)
    return Response(renderSVG.drawToString(d), media_type="image/svg+xml",
                    headers={"Cache-Control": "public, max-age=60"})


@router.get("/verify")
def verify(request: Request):
    _limit(request, "verify", 60)
    code = s(request.query_params.get("code"))
    if not code:
        raise not_found("Enter a certificate code")
    c = find_public(code)
    if not c:
        return JSONResponse({"error": "not found", "found": False}, status_code=404)
    return {"found": True, **payload(c, lab_user(request))}
