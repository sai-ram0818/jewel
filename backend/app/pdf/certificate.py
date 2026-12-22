"""The "CC" certificate card (section 9.2): landscape, one page, lab header,
report rows, photo on the right, QR to the public page, E-COPY mark unless printing."""
from __future__ import annotations

import io
import re
from pathlib import Path

from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import BADGE_W, Page, brand_caps, draw_corner_gems, draw_gem, draw_member_badge, draw_seal
from .card import _no_dashes, two_dp
from ..lib.dates import format_date
from ..services.photos import read_photo

_IGI_LOGO = (Path(__file__).parent / "assets" / "IGI.png").read_bytes()

CARD_W = 842
CARD_H = 540


def display_weight(v) -> str:
    """"5.7" -> "5.7 Carats"; "2.75 Carats" is left alone (section 9.1)."""
    s = str(v or "").strip()
    if not s:
        return "—"
    return f"{two_dp(s)} Carats" if re.fullmatch(r"\d+(\.\d+)?", s) else s


TITLES = {
    "JD": "JEWELLERY REPORT",
    "GS": "GEMSTONE REPORT",
    "LD": "DIAMOND REPORT",
    "RD": "RUDRAKSH REPORT",
}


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

    # ---- background + engraved-looking triple frame, with a diamond tucked in each corner
    p.rect(0, 0, W, H, fill=T.bg)
    p.rect(14, 14, W - 28, H - 28, stroke=T.gold, line_width=1.6)
    p.rect(19, 19, W - 38, H - 38, stroke=T.gold, line_width=0.5)
    p.rect(26, 26, W - 52, H - 52, stroke=T.borderStrong, line_width=0.6)
    draw_corner_gems(p, 26, 26, W - 52, H - 52)

    # ---- header: a small crest above the lab name, a two-tone rule below it
    name = str(lab.get("name") or "IGI")
    y = 32.0
    # IGI logo (shown on both the E-copy and the print version) instead of the lab's gem mark
    if _IGI_LOGO:
        p.image(_IGI_LOGO, W / 2 - 50, y - 4, 100, 42)
    y += 42
    y = p.text(brand_caps(name), 48, y, W - 96, font=T.gothicBold, size=21, align="center", char_space=1.2) + 2
    if lab.get("address"):
        y = p.text(lab["address"], 48, y, W - 96, font=T.gothic, size=8, color=T.muted, align="center")
    y += 8
    p.line(60, y, W - 60, y, color=T.gold, width=1)
    p.line(60, y + 3, W - 60, y + 3, color=T.emerald, width=0.6)
    y += 15

    # ---- title on a soft ribbon: printed certificate only, the E-COPY carries none
    if print_mode:
        band_h = 26
        p.rect(W / 2 - 150, y - 5, 300, band_h, fill=T.goldSoft)
        p.text(TITLES.get(cert.get("report_type"), TITLES["JD"]), 48, y + 1, W - 96, font=T.gothicBold, size=15,
               color=T.emerald, align="center", char_space=2)
        y += band_h + 10
    else:
        y += 6

    # ---- E-COPY mark
    if not print_mode:
        c.saveState()
        c.translate(W - 150, p.yy(110))
        c.rotate(18)
        c.setFillAlpha(0.85)
        c.setFillColorRGB(0xC0 / 255, 0x39 / 255, 0x2B / 255)
        c.setFont(T.gothicBold, 26)
        c.drawCentredString(0, -9, "E-COPY")
        c.restoreState()

    # ---- rows on the left, photo on the right
    left_x, left_w = 56, 490
    photo_x = left_x + left_w + 20
    photo_w = W - photo_x - 56

    rows = [
        ("Report No", cert.get("cert_no"), False),
        ("Description", _no_dashes(cert.get("description")), False),
        ("Shape and Cut", cert.get("shape_cut") or "—", False),
        ("Total Est. Weight", display_weight(cert.get("total_est_weight")), True),
        ("Color", cert.get("color") or "—", False),
        ("Clarity", cert.get("clarity") or "—", False),
        ("Comments", cert.get("comments") or "—", False),
    ]
    ry = y
    for label, value, bold in rows:
        p.text(str(label).upper(), left_x, ry + 2, 110, font=T.gothicBold, size=8.5, color=T.muted, char_space=0.6)
        end = p.text(str(value), left_x + 118, ry, left_w - 118, font=T.gothicBold if bold else T.gothic,
                     size=12 if bold else 10.5)
        ry = max(end, ry + 16) + 7
        p.line(left_x, ry - 5, left_x + left_w, ry - 5, color=T.border, width=0.5)

    # ---- seal + signature, in whatever room is left between the rows and the footer.
    # Sized from that actual gap (not a fixed guess) so a long Description/Comments that
    # pushes `ry` down can never make this collide with the text above it.
    foot_y = H - 74
    gap_h = foot_y - ry
    if gap_h >= 40:
        # No lower floor here: draw_seal itself degrades to rings + gem only, no caption,
        # once `r` gets too small for two lines of caption text to stay on one line each.
        seal_r = min(54, gap_h / 2 - 6)
        seal_cx, seal_cy = left_x + seal_r + 10, ry + gap_h / 2
        draw_seal(p, seal_cx, seal_cy, seal_r, lab.get("short_name") or lab.get("name"))

        sig_x0 = seal_cx + seal_r + 34
        sig_w = max(0, left_x + left_w - sig_x0)
        if sig_w > 90:
            sig_line_y = min(ry + gap_h - 20, foot_y - 20)
            p.text((lab.get("short_name") or lab.get("name") or "IGI"), sig_x0, sig_line_y - 20,
                   sig_w, font=T.gothicItalic, size=13, color=T.text, align="center")
            p.line(sig_x0 + 10, sig_line_y, sig_x0 + sig_w - 10, sig_line_y, color=T.borderStrong, width=0.6)
            p.text("AUTHORISED SIGNATORY", sig_x0, sig_line_y + 5, sig_w, font=T.gothicBold, size=7,
                   color=T.muted, align="center", char_space=1)

    # ---- photo
    photo_top, photo_h = y, 215
    p.rect(photo_x, photo_top, photo_w, photo_h, fill=T.surface, stroke=T.borderStrong, line_width=0.8)
    data = read_photo(photo["storage_key"]) if photo else None
    if not (data and p.image(data, photo_x + 6, photo_top + 6, photo_w - 12, photo_h - 12)):
        p.text("Image Missing", photo_x, photo_top + photo_h / 2 - 7, photo_w, font=T.gothic, size=11,
               color=T.faint, align="center")

    # ---- QR + codes under the photo
    public_url = cert.get("qr_url") or public_url
    if public_url:
        try:
            p.qr(public_url, photo_x + photo_w - 74, photo_top + photo_h + 12, 68, light=T.bg)
        except Exception:  # noqa: BLE001 - a missing QR must never break the certificate
            pass
    p.text(f"Verify at\n{public_url or ''}", photo_x, photo_top + photo_h + 16, photo_w - 84,
           font=T.gothic, size=7.5, color=T.muted)
    p.text(cert.get("long_code") or "", photo_x, photo_top + photo_h + 48, photo_w - 84,
           font=T.gothic, size=7, color=T.faint)

    # ---- footer
    p.line(56, foot_y, W - 56, foot_y, color=T.border, width=0.5)
    has_badge = draw_member_badge(p, W - 56 - BADGE_W, foot_y + 7, lab)
    lab_short = lab.get("short_name") or lab.get("name") or ""
    terms = f" found at {lab['terms_url']}" if lab.get("terms_url") else ""
    p.text(f"Important notice: This report is subject to {lab_short}'s Terms and Conditions{terms}. "
           "This report is not a valuation or an appraisal and the lab accepts no liability beyond those Terms.",
           56, foot_y + 8, W - 112 - (BADGE_W + 16 if has_badge else 0), font=T.gothicItalic, size=7.5, color=T.muted)
    issued = f"  ·  Issued {format_date(cert['finished_at'])}" if cert.get("finished_at") else ""
    p.text(f"{cert.get('cert_no')}  ·  Short code {cert.get('serial_no')}  ·  Alpax {cert.get('alpax_code')}{issued}",
           56, H - 34, W - 112, font=T.gothic, size=7, color=T.faint, align="center")
