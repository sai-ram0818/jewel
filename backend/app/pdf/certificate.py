"""The "CC" certificate card (section 9.2): landscape, one page, lab header,
report rows, photo on the right, QR to the public page, E-COPY mark unless printing."""
from __future__ import annotations

import io
import re

from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import Page
from ..lib.dates import format_date
from ..services.photos import read_photo

CARD_W = 842
CARD_H = 540

TITLES = {
    "JD": "JEWELRY REPORT",
    "GS": "GEMSTONE REPORT",
    "LD": "DIAMOND REPORT",
    "RD": "RUDRAKSH REPORT",
}


def display_weight(v) -> str:
    """"5.7" -> "5.7 Carats"; "2.75 Carats" is left alone (section 9.1)."""
    s = str(v or "").strip()
    if not s:
        return "—"
    return f"{s} Carats" if re.fullmatch(r"\d+(\.\d+)?", s) else s


def new_canvas(buf: io.BytesIO, title: str = "", author: str = "", subject: str = "") -> Canvas:
    c = Canvas(buf, pagesize=(CARD_W, CARD_H))
    c.setTitle(title)
    c.setAuthor(author)
    c.setSubject(subject)
    return c


def render_certificate_pdf(cert: dict, lab: dict, photo: dict | None = None, public_url: str = "",
                           print_mode: bool = False) -> bytes:
    buf = io.BytesIO()
    c = new_canvas(buf, cert["cert_no"], lab.get("name") or "", cert.get("description") or "")
    draw_certificate(c, cert, lab, photo=photo, public_url=public_url, print_mode=print_mode)
    c.showPage()
    c.save()
    return buf.getvalue()


def render_many(certs_with_photos: list[tuple[dict, dict | None, str]], lab: dict, print_mode: bool = False) -> bytes:
    """Several certificates, one per page, in one PDF."""
    buf = io.BytesIO()
    c = new_canvas(buf, "Certificates", lab.get("name") or "")
    for cert, photo, url in certs_with_photos:
        draw_certificate(c, cert, lab, photo=photo, public_url=url, print_mode=print_mode)
        c.showPage()
    c.save()
    return buf.getvalue()


def draw_certificate(c: Canvas, cert: dict, lab: dict, photo: dict | None = None, public_url: str = "",
                     print_mode: bool = False) -> None:
    """Draw one certificate card onto the current page of `c`."""
    W, H = CARD_W, CARD_H
    p = Page(c, W, H)

    # ---- background + frame
    p.rect(0, 0, W, H, fill=T.bg)
    p.rect(16, 16, W - 32, H - 32, stroke=T.gold, line_width=2)
    p.rect(24, 24, W - 48, H - 48, stroke=T.borderStrong, line_width=0.6)

    # ---- faint seal watermark
    c.saveState()
    c.setStrokeAlpha(0.06)
    c.setFillAlpha(0.06)
    p.circle(W / 2, H / 2 + 20, 150, stroke=T.gold, width=14)
    p.text(lab.get("short_name") or "Sairam Jewelers", 0, H / 2 - 10, W, font=T.serifBold, size=64,
           color=T.gold, align="center")
    c.restoreState()

    # ---- header
    y = 44.0
    y = p.text(str(lab.get("name") or "").upper(), 48, y, W - 96, font=T.serifBold, size=21,
               align="center", char_space=1.2) + 2
    if lab.get("address"):
        y = p.text(lab["address"], 48, y, W - 96, font=T.sans, size=8, color=T.muted, align="center")
    y += 8
    p.line(60, y, W - 60, y, color=T.gold, width=1)
    y += 12
    y = p.text(TITLES.get(cert.get("report_type"), TITLES["JD"]), 48, y, W - 96, font=T.serifBold, size=15,
               color=T.emerald, align="center", char_space=2) + 14

    # ---- E-COPY mark
    if not print_mode:
        c.saveState()
        c.translate(W - 150, p.yy(110))
        c.rotate(18)
        c.setFillAlpha(0.85)
        c.setFillColorRGB(0xC0 / 255, 0x39 / 255, 0x2B / 255)
        c.setFont(T.sansBold, 26)
        c.drawCentredString(0, -9, "E-COPY")
        c.restoreState()

    # ---- rows on the left, photo on the right
    left_x, left_w = 56, 490
    photo_x = left_x + left_w + 20
    photo_w = W - photo_x - 56

    rows = [
        ("Report No", cert.get("cert_no"), False),
        ("Description", cert.get("description") or "—", False),
        ("Shape and Cut", cert.get("shape_cut") or "—", False),
        ("Total Est. Weight", display_weight(cert.get("total_est_weight")), True),
        ("Color", cert.get("color") or "—", False),
        ("Clarity", cert.get("clarity") or "—", False),
        ("Comments", cert.get("comments") or "—", False),
    ]
    ry = y
    for label, value, bold in rows:
        p.text(str(label).upper(), left_x, ry + 2, 110, font=T.sansBold, size=8.5, color=T.muted, char_space=0.6)
        end = p.text(str(value), left_x + 118, ry, left_w - 118, font=T.serifBold if bold else T.serif,
                     size=12 if bold else 10.5)
        ry = max(end, ry + 16) + 7
        p.line(left_x, ry - 5, left_x + left_w, ry - 5, color=T.border, width=0.5)

    # ---- photo
    photo_top, photo_h = y, 215
    p.rect(photo_x, photo_top, photo_w, photo_h, fill=T.surface, stroke=T.borderStrong, line_width=0.8)
    data = read_photo(photo["storage_key"]) if photo else None
    if not (data and p.image(data, photo_x + 6, photo_top + 6, photo_w - 12, photo_h - 12)):
        p.text("Image Missing", photo_x, photo_top + photo_h / 2 - 7, photo_w, font=T.sans, size=11,
               color=T.faint, align="center")

    # ---- QR + codes under the photo
    if public_url:
        try:
            p.qr(public_url, photo_x + photo_w - 74, photo_top + photo_h + 12, 68, light=T.bg)
        except Exception:  # noqa: BLE001 - a missing QR must never break the certificate
            pass
    p.text(f"Verify at\n{public_url or ''}", photo_x, photo_top + photo_h + 16, photo_w - 84,
           font=T.sans, size=7.5, color=T.muted)
    p.text(cert.get("long_code") or "", photo_x, photo_top + photo_h + 48, photo_w - 84,
           font=T.sans, size=7, color=T.faint)

    # ---- footer
    foot_y = H - 74
    p.line(56, foot_y, W - 56, foot_y, color=T.border, width=0.5)
    name = lab.get("short_name") or lab.get("name") or ""
    terms = f" found at {lab['terms_url']}" if lab.get("terms_url") else ""
    p.text(f"Important notice: This report is subject to {name}'s Terms and Conditions{terms}. "
           "This report is not a valuation or an appraisal and the lab accepts no liability beyond those Terms.",
           56, foot_y + 8, W - 112, font=T.serifItalic, size=7.5, color=T.muted)
    issued = f"  ·  Issued {format_date(cert['finished_at'])}" if cert.get("finished_at") else ""
    p.text(f"{cert.get('cert_no')}  ·  Short code {cert.get('serial_no')}  ·  Alpax {cert.get('alpax_code')}{issued}",
           56, H - 34, W - 112, font=T.sans, size=7, color=T.faint, align="center")
