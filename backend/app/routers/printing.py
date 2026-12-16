"""Printing: card JPEG/PDF, JPEG ZIP, print-list resolve, A4 sheet PDFs, sheet settings,
QZ Tray signing and the print log. Every endpoint needs a signed-in staff user."""
from __future__ import annotations

import base64
import io
import os
import zipfile

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

from .. import db
from ..config import PUBLIC_BASE_URL
from ..deps import audit, body, require_auth
from ..errors import bad_request, not_found
from ..lib.print_list import PrintListError, format_print_list, parse_print_list, sheet_counts
from ..lib.util import s
from ..pdf.card import render_card_jpeg, render_card_pdf
from ..services import photos, printing
from ..services.labs import get_lab

router = APIRouter(prefix="/api")


def _url(c: dict) -> str:
    return c.get("qr_url") or f"{PUBLIC_BASE_URL}/cert/{c['cert_no']}"


def _load(lab_id: int, cid: int) -> dict:
    c = db.one("SELECT * FROM certificates WHERE id = %s AND lab_id = %s AND deleted_at IS NULL", [cid, lab_id])
    if not c:
        raise not_found("Certificate not found")
    return c


def _photo(c: dict):
    return photos.get_photo(c["lab_id"], c["primary_photo_id"]) if c.get("primary_photo_id") else None


def _attach(name: str, data: bytes, mime: str, inline: bool = False) -> Response:
    disp = "inline" if inline else "attachment"
    return Response(data, media_type=mime, headers={"Content-Disposition": f'{disp}; filename="{name}"'})


# ------------------------------------------------------------ single card
@router.get("/certificates/{cid:int}/card.jpg")
async def card_jpg(cid: int, user: dict = Depends(require_auth)):
    c = _load(user["lab_id"], cid)
    st, lab = printing.get_settings(user["lab_id"]), get_lab(user["lab_id"])
    data = await run_in_threadpool(render_card_jpeg, c, lab, _photo(c), _url(c), "print", st["preprinted_stock"])
    return _attach(f'{c["cert_no"]}.jpg', data, "image/jpeg")


@router.get("/certificates/{cid:int}/card.pdf")
async def card_pdf(cid: int, request: Request, user: dict = Depends(require_auth)):
    """The e-copy card (logo + E-COPY label)."""
    c = _load(user["lab_id"], cid)
    lab = get_lab(user["lab_id"])
    data = await run_in_threadpool(render_card_pdf, c, lab, _photo(c), _url(c), "ecopy", True)
    return _attach(f'{c["cert_no"]}.pdf', data, "application/pdf", inline=request.query_params.get("download") != "1")


@router.post("/certificates/jpegs.zip")
async def jpegs_zip(b: dict = Depends(body), user: dict = Depends(require_auth)):
    ids = [int(i) for i in (b.get("ids") or []) if str(i).isdigit()][:200]
    if not ids:
        raise bad_request("Select at least one certificate")
    rows = db.all_("SELECT * FROM certificates WHERE lab_id = %s AND id = ANY(%s) AND deleted_at IS NULL AND status = 'finished' ORDER BY serial_no",
                   [user["lab_id"], ids])
    if not rows:
        raise bad_request("None of the selected certificates is finished")
    st, lab = printing.get_settings(user["lab_id"]), get_lab(user["lab_id"])

    def build() -> bytes:
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, "w", zipfile.ZIP_STORED) as z:
            for c in rows:
                z.writestr(f'{c["cert_no"]}.jpg', render_card_jpeg(c, lab, _photo(c), _url(c), "print", st["preprinted_stock"]))
        return buf.getvalue()

    return _attach("certificate-cards.zip", await run_in_threadpool(build), "application/zip")


# ------------------------------------------------------------- print list
def _resolve(lab_id: int, text: str):
    try:
        items = parse_print_list(text)
    except PrintListError as e:
        raise bad_request(str(e))
    codes = sorted({code for code, _ in items if code is not None})
    rows = {r["serial_no"]: r for r in db.all_(
        "SELECT * FROM certificates WHERE lab_id = %s AND serial_no = ANY(%s) AND deleted_at IS NULL", [lab_id, codes])} if codes else {}
    missing = [str(c) for c in codes if c not in rows]
    if missing:
        raise bad_request("Unknown certificate number: " + ", ".join(missing[:10]))
    skipped = [str(c) for c in codes if rows[c]["status"] != "finished"]
    kept = [(code, back) for code, back in items if code is None or rows[code]["status"] == "finished"]
    if not any(code for code, _ in kept):
        raise bad_request("Nothing to print: " + (", ".join(skipped) + " " + ("is" if len(skipped) == 1 else "are") + " not finished yet." if skipped else "the list is empty."))
    return kept, rows, skipped


@router.get("/print/resolve")
def resolve(request: Request, user: dict = Depends(require_auth)):
    text = request.query_params.get("list", "")
    kept, rows, skipped = _resolve(user["lab_id"], text)
    n = printing.per_sheet(printing.get_settings(user["lab_id"]))
    counts = sheet_counts(kept, n)
    return {
        "list": format_print_list(kept), "skipped": skipped, "per_sheet": n, **counts,
        "items": [{"code": code, "back": back,
                   "cert_no": rows[code]["cert_no"] if code else None,
                   "description": (rows[code]["description"] or "")[:80] if code else None} for code, back in kept],
    }


@router.get("/print/sheet.pdf")
async def sheet_pdf(request: Request, user: dict = Depends(require_auth)):
    q = request.query_params
    side = "back" if q.get("side") == "back" else "front"
    st, lab = printing.get_settings(user["lab_id"]), get_lab(user["lab_id"])
    test = q.get("test") == "1"
    slots: list = []
    if not test:
        kept, rows, _ = _resolve(user["lab_id"], q.get("list", ""))
        slots = [None if code is None else (rows[code], _photo(rows[code]), back) for code, back in kept]
    data = await run_in_threadpool(printing.render_sheets, slots, st, side, lab, _url, test)
    return _attach("test-sheet.pdf" if test else f"cards-{side}.pdf", data, "application/pdf", inline=q.get("download") != "1")


# --------------------------------------------------------------- settings
@router.get("/print/settings")
def get_settings(user: dict = Depends(require_auth)):
    return printing.get_settings(user["lab_id"])


@router.put("/print/settings")
def put_settings(b: dict = Depends(body), user: dict = Depends(require_auth)):
    try:
        out = printing.save_settings(user["lab_id"], b)
    except (TypeError, ValueError):
        raise bad_request("Settings contain an invalid number")
    audit(user, "print_settings", user["lab_id"], "update")
    return out


# --------------------------------------------------------------- log + QZ
@router.post("/print/log")
def log(b: dict = Depends(body), user: dict = Depends(require_auth)):
    codes = s(b.get("list"))
    if not codes:
        raise bad_request("Missing list")
    side = "back" if b.get("side") == "back" else "front"
    method = "quickprint" if b.get("method") == "quickprint" else "pdf"
    try:
        copies = int(b.get("copies") or 1)
    except (TypeError, ValueError):
        copies = 1
    printing.log_job(user["lab_id"], user.get("id"), codes, side, copies, method, s(b.get("printer")) or None)
    return {"ok": True}


@router.get("/print/jobs")
def jobs(user: dict = Depends(require_auth)):
    return {"items": db.all_(
        """SELECT j.id, j.created_at, j.codes, j.side, j.copies, j.method, j.printer, j.status, u.display_name AS user_name
             FROM print_jobs j LEFT JOIN users u ON u.id = j.user_id WHERE j.lab_id = %s ORDER BY j.id DESC LIMIT 100""", [user["lab_id"]])}


def _pem(name: str) -> str:
    return (os.getenv(name) or "").replace("\\n", "\n").strip()


@router.get("/print/qz/certificate")
def qz_certificate(user: dict = Depends(require_auth)):
    return Response(_pem("QZ_CERTIFICATE"), media_type="text/plain")


@router.post("/print/qz/sign")
def qz_sign(b: dict = Depends(body), user: dict = Depends(require_auth)):
    """Signs a QZ Tray request. The private key lives only in the QZ_PRIVATE_KEY environment variable."""
    key = _pem("QZ_PRIVATE_KEY")
    if not key:
        raise bad_request("QuickPrint signing is not configured on the server (QZ_PRIVATE_KEY).")
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding

    pk = serialization.load_pem_private_key(key.encode(), password=None)
    sig = pk.sign(str(b.get("request") or "").encode(), padding.PKCS1v15(), hashes.SHA512())
    return Response(base64.b64encode(sig).decode(), media_type="text/plain")
