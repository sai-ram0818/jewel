"""The "CC" certificate card (section 9.2): landscape, one page, lab header,
report rows, photo on the right, QR to the public page, E-COPY mark unless printing."""
from __future__ import annotations

import io
import re

from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import Page, _c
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


# The exact gem silhouette used in the web app's logo (public/img/logo.svg) and on the
# sign-in page, redrawn as vector paths so the certificate carries the same mark without
# fetching or rasterising an external file.
_GEM_OUTLINE = [(21, 18), (43, 18), (52, 28), (32, 50), (12, 28)]
_GEM_FACETS = [
    [(12, 28), (52, 28)],
    [(21, 18), (26, 28), (32, 18), (38, 28), (43, 18)],
    [(26, 28), (32, 50), (38, 28)],
]
_GEM_W, _GEM_H = 40.0, 32.0  # bounding box of the coordinates above
_GEM_CX, _GEM_CY = 32.0, 34.0


def draw_gem(p: Page, cx: float, cy: float, size: float, color: str, line_width: float = 1.3) -> None:
    """The brand's diamond mark, outline only, centred at (cx, cy) in page (top-left) space."""
    s = size / _GEM_W
    c = p.c

    def pt(xy):
        x, y = xy
        return cx + (x - _GEM_CX) * s, p.yy(cy + (y - _GEM_CY) * s)

    c.saveState()
    c.setStrokeColor(_c(color))
    c.setLineWidth(line_width)
    c.setLineJoin(1)
    c.setLineCap(1)
    outline = c.beginPath()
    pts = [pt(v) for v in _GEM_OUTLINE]
    outline.moveTo(*pts[0])
    for x, y in pts[1:]:
        outline.lineTo(x, y)
    outline.close()
    c.drawPath(outline, stroke=1, fill=0)
    for seg in _GEM_FACETS:
        sp = [pt(v) for v in seg]
        fp = c.beginPath()
        fp.moveTo(*sp[0])
        for x, y in sp[1:]:
            fp.lineTo(x, y)
        c.drawPath(fp, stroke=1, fill=0)
    c.restoreState()


def draw_seal(p: Page, cx: float, cy: float, r: float, name: str) -> None:
    """A certifying-stamp seal: two concentric rings and the gem mark, always drawn at a size
    that keeps them legible. The ring caption is cut, not shrunk, when the seal itself is too
    small for it — a shrunk caption's box narrows faster than its (fixed) font, which used to
    wrap "SAIRAM JEWELERS" onto several lines that then overlapped "CERTIFIED GRADING" below it."""
    c = p.c
    c.saveState()
    c.setStrokeAlpha(0.5)
    c.setFillAlpha(0.5)
    p.circle(cx, cy, r, stroke=T.gold, width=1.1)
    p.circle(cx, cy, r - 7, stroke=T.gold, width=0.6)
    if r >= 42:  # only this big is there room for the gem AND a two-line caption without crowding
        draw_gem(p, cx, cy - r * 0.18, r * 0.62, T.gold, line_width=1.1)
        label = (name or "SAIRAM JEWELERS").upper()
        box_w = (r - 16) * 2
        p.text(label, cx - box_w / 2, cy + r * 0.38, box_w, font=T.sansBold, size=6.6,
               color=T.goldInk, align="center", char_space=1.4, leading=8)
        p.text("CERTIFIED GRADING", cx - box_w / 2, cy + r * 0.38 + 9, box_w, font=T.sans, size=5.6,
               color=T.goldInk, align="center", char_space=1.1, leading=7)
    else:  # too small for text to stay on one line each - keep just the rings and gem, centred
        draw_gem(p, cx, cy, r * 0.62, T.gold, line_width=1.0)
    c.restoreState()


def draw_corner_gems(p: Page, x: float, y: float, w: float, h: float, inset: float = 14) -> None:
    """A tiny diamond mark tucked inside each corner of a frame, the way engraved
    certificates mark their border — a light finishing touch, not a focal point."""
    c = p.c
    c.saveState()
    c.setStrokeAlpha(0.55)
    for cx, cy in ((x + inset, y + inset), (x + w - inset, y + inset),
                   (x + inset, y + h - inset), (x + w - inset, y + h - inset)):
        draw_gem(p, cx, cy, 13, T.gold, line_width=0.9)
    c.restoreState()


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

    # ---- background + engraved-looking triple frame, with a diamond tucked in each corner
    p.rect(0, 0, W, H, fill=T.bg)
    p.rect(14, 14, W - 28, H - 28, stroke=T.gold, line_width=1.6)
    p.rect(19, 19, W - 38, H - 38, stroke=T.gold, line_width=0.5)
    p.rect(26, 26, W - 52, H - 52, stroke=T.borderStrong, line_width=0.6)
    draw_corner_gems(p, 26, 26, W - 52, H - 52)

    # ---- header: a small crest above the lab name, a two-tone rule below it
    name = str(lab.get("name") or "Sairam Jewelers")
    y = 32.0
    draw_gem(p, W / 2, y + 15, 26, T.gold, line_width=1.4)
    y += 38
    y = p.text(name.upper(), 48, y, W - 96, font=T.serifBold, size=21, align="center", char_space=1.2) + 2
    if lab.get("address"):
        y = p.text(lab["address"], 48, y, W - 96, font=T.sans, size=8, color=T.muted, align="center")
    y += 8
    p.line(60, y, W - 60, y, color=T.gold, width=1)
    p.line(60, y + 3, W - 60, y + 3, color=T.emerald, width=0.6)
    y += 15

    # ---- title, on a soft ribbon rather than bare text
    band_h = 26
    p.rect(W / 2 - 150, y - 5, 300, band_h, fill=T.goldSoft)
    p.text(TITLES.get(cert.get("report_type"), TITLES["JD"]), 48, y + 1, W - 96, font=T.serifBold, size=15,
           color=T.emerald, align="center", char_space=2)
    y += band_h + 10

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
            p.text((lab.get("short_name") or lab.get("name") or "Sairam Jewelers"), sig_x0, sig_line_y - 20,
                   sig_w, font=T.serifItalic, size=13, color=T.text, align="center")
            p.line(sig_x0 + 10, sig_line_y, sig_x0 + sig_w - 10, sig_line_y, color=T.borderStrong, width=0.6)
            p.text("AUTHORISED SIGNATORY", sig_x0, sig_line_y + 5, sig_w, font=T.sansBold, size=7,
                   color=T.muted, align="center", char_space=1)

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
    p.line(56, foot_y, W - 56, foot_y, color=T.border, width=0.5)
    lab_short = lab.get("short_name") or lab.get("name") or ""
    terms = f" found at {lab['terms_url']}" if lab.get("terms_url") else ""
    p.text(f"Important notice: This report is subject to {lab_short}'s Terms and Conditions{terms}. "
           "This report is not a valuation or an appraisal and the lab accepts no liability beyond those Terms.",
           56, foot_y + 8, W - 112, font=T.serifItalic, size=7.5, color=T.muted)
    issued = f"  ·  Issued {format_date(cert['finished_at'])}" if cert.get("finished_at") else ""
    p.text(f"{cert.get('cert_no')}  ·  Short code {cert.get('serial_no')}  ·  Alpax {cert.get('alpax_code')}{issued}",
           56, H - 34, W - 112, font=T.sans, size=7, color=T.faint, align="center")
