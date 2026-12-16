"""The 85.6 x 54 mm report card, drawn at true size.

One template, two variants:
  ecopy  - logo + "E-COPY" label (download PDF, on-page preview)
  print  - logo only when the card stock is NOT pre-printed (A4 sheets, JPEG)
The same drawing code feeds the single-card PDF, the JPEG and the A4 sheets, so what is
previewed is what is printed. Long text wraps, then shrinks to a readable minimum, then is cut
with an ellipsis: it can never leave the card or run under the photo."""
from __future__ import annotations

import io
import re
from pathlib import Path

from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import Page
from ..services.photos import read_photo

MM = 72 / 25.4
CARD_W_MM, CARD_H_MM = 85.6, 54.0
CW, CH = CARD_W_MM * MM, CARD_H_MM * MM

TITLES = {"JD": "JEWELLERY REPORT", "GS": "GEMSTONE REPORT", "LD": "DIAMOND REPORT", "RD": "RUDRAKSH REPORT"}
_LOGO = (Path(__file__).parent / "assets" / "IGI.png").read_bytes()

DEFAULT_BACK_TEXT = (
    "1. Scan the QR code on the front to verify this report online.\n"
    "2. Description and weights are as purported by the client unless stated.\n"
    "3. This report is not a valuation or an appraisal.\n"
    "4. The report is subject to the laboratory's Terms and Conditions."
)


def carat_text(v) -> str:
    s = str(v or "").strip()
    if not s:
        return "—"
    return f"{s} Carats" if re.fullmatch(r"\d+(\.\d+)?", s) else s


def _dash(v) -> str:
    s = str(v if v is not None else "").strip()
    return s or "—"


def fit_text(p: Page, text: str, x, y, w, h, font=T.sans, max_size=6.4, min_size=4.4, color=T.text, align="left") -> float:
    """Draw `text` in the box, shrinking from max_size to min_size, then trimming with an ellipsis."""
    text = str(text or "")
    size = max_size
    while size > min_size and p.text_height(text, w, font, size, leading=size * 1.18) > h:
        size = round(size - 0.1, 2)
    if p.text_height(text, w, font, size, leading=size * 1.18) > h:
        words = text.split()
        while words and p.text_height(" ".join(words) + "…", w, font, size, leading=size * 1.18) > h:
            words.pop()
        text = " ".join(words) + "…"
    return p.text(text, x, y, w, font=font, size=size, color=color, align=align, leading=size * 1.18)


def _label(p: Page, label: str, x, y, w):
    p.text(label, x, y + 0.4, w, font=T.sansBold, size=5.2, color=T.muted)


def draw_card_front(c: Canvas, x: float, y: float, cert: dict, lab: dict, photo: dict | None, url: str,
                    variant: str = "print", preprinted: bool = True, page_h: float | None = None) -> None:
    """Draw the front with its top-left at (x, y) points from the top of a page `page_h` tall."""
    page_h = page_h if page_h is not None else CH
    c.saveState()
    c.translate(x, page_h - y - CH)
    clip = c.beginPath()
    clip.rect(0, 0, CW, CH)
    c.clipPath(clip, stroke=0, fill=0)
    p = Page(c, CW, CH)
    p.rect(0, 0, CW, CH, fill="#FFFFFF")

    M = 7.0
    show_logo = variant == "ecopy" or not preprinted
    # ---- header: logo (left), report type (centre), QR (right, with a quiet zone)
    if show_logo:
        p.image(_LOGO, M, 6, 62, 26)
    qr_box, qr_pad = 42.0, 6.0
    qr_x = CW - 5 - qr_box
    title_x = M + 66
    title_w = qr_x - title_x - 2
    p.text(TITLES.get(cert.get("report_type"), TITLES["JD"]), title_x, 14, title_w, font=T.sansBold, size=7.4,
           color=T.text, align="center", char_space=0.4)
    if variant == "ecopy":
        p.text("E-COPY", title_x, 26, title_w, font=T.sansBold, size=6.2, color=T.danger, align="center", char_space=1.2)
    if url:
        try:
            p.rect(qr_x, 3, qr_box, qr_box, fill="#FFFFFF")
            p.qr(url, qr_x + qr_pad, 3 + qr_pad, qr_box - 2 * qr_pad, dark="#000000", light="#FFFFFF")
        except Exception:  # noqa: BLE001 - a missing QR must never break the card
            pass

    # ---- report number, description
    LBL = 40.0
    vx, vw = M + LBL, CW - 2 * M - LBL
    ry = 47.0
    _label(p, "Report No.", M, ry, LBL)
    p.text(_dash(cert.get("cert_no")), vx, ry - 0.4, vw, font=T.sansBold, size=7.2)
    dy = ry + 10
    _label(p, "Description", M, dy, LBL)
    fit_text(p, _dash(cert.get("description")), vx, dy, vw, 25, max_size=6.4, min_size=4.4)

    # ---- specs (left) and photo (right)
    mid_y = dy + 27
    photo_w, photo_h = 46.0, 46.0
    photo_x = CW - M - photo_w
    sw = photo_x - 6 - (M + 50)
    specs = [("Shape and Cut", cert.get("shape_cut"), False), ("Tot. Est. Weight", carat_text(cert.get("total_est_weight")), True),
             ("Color", cert.get("color"), True), ("Clarity", cert.get("clarity"), True)]
    sy = mid_y
    for lab_txt, val, bold in specs:
        _label(p, lab_txt, M, sy, 50)
        fit_text(p, f": {_dash(val)}", M + 50, sy, sw, 10.4, font=T.sansBold if bold else T.sans, max_size=6.4, min_size=4.6)
        sy += 11.4
    p.rect(photo_x, mid_y - 1, photo_w, photo_h, fill="#FFFFFF", stroke=T.borderStrong, line_width=0.4)
    data = read_photo(photo["storage_key"]) if photo else None
    if not (data and p.image(data, photo_x + 0.8, mid_y - 0.2, photo_w - 1.6, photo_h - 1.6)):
        p.text("No photo", photo_x, mid_y + photo_h / 2 - 5, photo_w, font=T.sans, size=5.2, color=T.faint, align="center")

    # ---- comments
    cy = mid_y + photo_h + 2
    _label(p, "Comments", M, cy, LBL)
    fit_text(p, _dash(cert.get("comments")), vx, cy, vw, CH - cy - 4, max_size=5.8, min_size=3.9)
    c.restoreState()


def draw_card_back(c: Canvas, x: float, y: float, text: str | None = None, page_h: float | None = None) -> None:
    page_h = page_h if page_h is not None else CH
    c.saveState()
    c.translate(x, page_h - y - CH)
    clip = c.beginPath()
    clip.rect(0, 0, CW, CH)
    c.clipPath(clip, stroke=0, fill=0)
    p = Page(c, CW, CH)
    p.rect(0, 0, CW, CH, fill="#FFFFFF")
    p.text("TERMS & NOTES", 10, 12, CW - 20, font=T.sansBold, size=7, color=T.text, align="center", char_space=0.8)
    p.line(20, 24, CW - 20, 24, color=T.borderStrong, width=0.5)
    fit_text(p, (text or DEFAULT_BACK_TEXT), 14, 30, CW - 28, CH - 40, max_size=6.4, min_size=4.4, color=T.muted)
    c.restoreState()


def _photo(cert: dict, lab_id: int):
    from ..services import photos
    return photos.get_photo(lab_id, cert["primary_photo_id"]) if cert.get("primary_photo_id") else None


def render_card_pdf(cert: dict, lab: dict, photo, url: str, variant: str = "ecopy", preprinted: bool = True) -> bytes:
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=(CW, CH))
    c.setTitle(str(cert.get("cert_no") or ""))
    draw_card_front(c, 0, 0, cert, lab, photo, url, variant, preprinted)
    c.showPage()
    c.save()
    return buf.getvalue()


JPEG_SIZE = (1011, 638)  # 85.6 x 54 mm at 300 dpi


def render_card_jpeg(cert: dict, lab: dict, photo, url: str, variant: str = "print", preprinted: bool = True) -> bytes:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(render_card_pdf(cert, lab, photo, url, variant, preprinted))
    img = pdf[0].render(scale=300 / 72).to_pil().convert("RGB")
    if img.size != JPEG_SIZE:
        from PIL import Image
        img = img.resize(JPEG_SIZE, Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=95, dpi=(300, 300), optimize=True)
    return out.getvalue()
