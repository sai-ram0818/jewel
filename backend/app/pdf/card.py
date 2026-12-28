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

from reportlab.lib.colors import HexColor
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import Page
from ..services.photos import read_photo

MM = 72 / 25.4
CARD_W_MM, CARD_H_MM = 85.6, 54.0
CW, CH = CARD_W_MM * MM, CARD_H_MM * MM

# The e-copy always reads "JEWELRY REPORT" (whatever the report type); the printed card has no title.
ECOPY_TITLE = "JEWELRY REPORT"
_LOGO = (Path(__file__).parent / "assets" / "IGI.png").read_bytes()
_SEAL = (Path(__file__).parent / "assets" / "IGI_seal_faint.png").read_bytes()  # seal only, pre-faded for the watermark

DEFAULT_BACK_TEXT = (
    "1. Scan the QR code on the front to verify this report online.\n"
    "2. Description and weights are as purported by the client unless stated.\n"
    "3. This report is not a valuation or an appraisal.\n"
    "4. The report is subject to the laboratory's Terms and Conditions."
)


def two_dp(s: str) -> str:
    """A plain number with exactly 2 decimals: 19.5 -> 19.50, 15.45 -> 15.45, 3 -> 3.00 (half-up)."""
    from decimal import ROUND_HALF_UP, Decimal
    return str(Decimal(s).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def carat_text(v, short: bool = False) -> str:
    """'1.19 Carat' on the e-copy; the printed card says Carat / Carats; text that already has a unit is kept."""
    s = str(v or "").strip()
    if not s:
        return "—"
    if not re.fullmatch(r"\d+(\.\d+)?", s):
        return s
    s = two_dp(s)
    if short:  # printed card: "Carat" up to 1, "Carats" above, like the reference cards
        return f"{s} {'Carat' if float(s) <= 1 else 'Carats'}"
    return f"{s} Carat"


def _dash(v) -> str:
    s = str(v if v is not None else "").strip()
    return s or "—"


_G_WEIGHT = re.compile(r"(weighing in total\s+)(\d+(?:\.\d+)?)(\s*g)", re.I)
_COUNT_BEFORE = re.compile(r"([A-Za-z0-9])\((\d+)\)")
_COUNT_AFTER = re.compile(r"\((\d+)\)(?=[A-Za-z])")
_DIAMOND_COUNT = re.compile(r"\((\d+)\)\s*(?:Natural\s+|Lab[\s-]*Grown\s+)?Diamonds?", re.I)


def fix_description(v) -> str:
    """Gross weight in the description with exactly 2 decimals ('110.000 g.' -> '110.00 g.') and spaces around counts ('Fifty Five(155)' -> 'Fifty Five (155)')."""
    s = _G_WEIGHT.sub(lambda m: m.group(1) + two_dp(m.group(2)) + m.group(3), str(v if v is not None else ""))
    s = _COUNT_BEFORE.sub(r"\1 (\2)", s)
    return _COUNT_AFTER.sub(r"(\1) ", s)


def shape_with_count(shape, description) -> str:
    """'Round Brilliant' -> '(90) Round Brilliant' using the diamond count in the description, unless it already has one."""
    s = str(shape if shape is not None else "").strip()
    if s.startswith("(") and ")" not in s:  # a half-typed bracket: "(Round Brilliant"
        s = s[1:].strip()
    if not s or re.match(r"^\(\s*\d+\s*\)", s):
        return s
    m = _DIAMOND_COUNT.search(str(description or ""))
    return f"({m.group(1)}) {s}" if m else s


def _no_dashes(v) -> str:
    """Description text with no dashes: hyphens and dashes become a space."""
    s = re.sub(r"\s*[-\u2010-\u2015\u2212]+\s*", " ", fix_description(v))
    return _dash(re.sub(r"\s+", " ", s))


def fit_text(p: Page, text: str, x, y, w, h, font=T.gothic, max_size=6.4, min_size=4.4, color=T.text, align="left") -> float:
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
    p.text(label, x, y + 0.4, w, font=T.gothicBold, size=5.2, color=T.muted)


# --------------------------------------------------------------- fonts
def _gothic_fonts() -> tuple[str, str]:
    """URW Gothic (regular, bold) - registered by theme.py. Century Gothic if only that is installed,
    else Helvetica, so the card always renders."""
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    if T.URW:
        return T.gothic, T.gothicBold
    if "CenturyGothic" in pdfmetrics.getRegisteredFontNames():
        return "CenturyGothic", "CenturyGothic-Bold"
    for d in (Path(__file__).parent / "assets" / "fonts", Path("C:/Windows/Fonts")):
        for reg, bold in (("GOTHIC.TTF", "GOTHICB.TTF"),):
            if (d / reg).exists() and (d / bold).exists():
                try:
                    pdfmetrics.registerFont(TTFont("CenturyGothic", str(d / reg)))
                    pdfmetrics.registerFont(TTFont("CenturyGothic-Bold", str(d / bold)))
                    return "CenturyGothic", "CenturyGothic-Bold"
                except Exception:  # noqa: BLE001
                    pass
    return T.sans, T.sansBold


# Geometry in points, measured from the reference cards (85.6 x 54 mm). y values are baselines
# from the top of the card unless noted.
_GEO = {
    "ecopy": dict(  # white e-copy: logo, E-COPY, title top right, footer notice, watermark
        lx=5.9, vx=55.6, cx=5.9, right=225.0, lsize=6.14, vsize=6.14, bsize=6.14, lead=7.0,
        rn=50.5, d1=8.0, after_desc=9.2, spec_gap=(8.9, 9.1, 8.8), comments_gap=12.0,
        photo=(177.0, 69.0, 37.0, 37.0), shape_size=6.14, shape_lift=0.0),
    "print": dict(  # printed on the pre-printed card stock: QR only (the title is pre-printed), no logo / footer
        # Matched to a photo of a real printed card: label column ~4.5 pt further right, values ~7 pt,
        # bold values 6.7 pt, wider description, larger photo box, a bit more air after the description and
        # before the comments. Vertical values are the photo's divided by 1.085 (the photo is stretched by
        # the camera angle: the pre-printed header-to-footer distance is 8.5% longer in it than on the stock).
        # "Report No." and the photo then sit 2.5 pt lower, to clear the pre-printed seal if the paper feeds high.
        lx=10.4, vx=63.0, cx=10.4, right=237.0, desc_right=239.0, lsize=6.14, vsize=6.14, bsize=6.7, lead=6.9,
        rn=51.3 + MM, d1=7.0, after_desc=10.5, spec_gap=(8.9, 9.2, 8.9), comments_gap=11.5,
        photo=(193.0, 67.7 + MM, 44.5, 41.6), shape_size=6.14, shape_lift=0.0),
}
_INK = "#1A1A1A"

# Parts of the printed card an admin can move, and how far (mm): ((left, right), (up, down)). The limits
# keep each part on the card; long text that would run off the top or bottom is held back when it is drawn.
ADJUST_LIMITS = {
    "qr": ((-39.0, 36.0), (-2.5, 41.0)),
    "report_no": ((-3.5, 35.0), (-16.5, 34.0)),
    "description": ((-3.5, 20.0), (-19.0, 26.0)),
    "details": ((-3.5, 20.0), (-23.0, 13.0)),
    "photo": ((-68.0, 1.5), (-24.5, 14.0)),
    "comments": ((-3.5, 20.0), (-39.0, 11.0)),
}
PARTS = tuple(ADJUST_LIMITS)


def _hold(top: float, bottom: float, d: float) -> float:
    """`d` cut back so a block spanning top..bottom stays on the card. Never moves an unadjusted block."""
    return max(min(d, max(0.0, CH - 1 - bottom)), min(0.0, 1 - top))


def _wrap_hanging(text: str, font: str, size: float, first_w: float, rest_w: float, max_lines: int) -> list[str]:
    """Greedy word wrap: the first line is `first_w` wide (it starts after the label), the rest `rest_w`."""
    from reportlab.pdfbase.pdfmetrics import stringWidth
    lines: list[str] = []
    cur = ""
    for w in text.split():
        trial = (cur + " " + w).strip()
        lim = first_w if not lines else rest_w
        if cur and stringWidth(trial, font, size) > lim:
            lines.append(cur)
            cur = w
        else:
            cur = trial
    if cur:
        lines.append(cur)
    return lines


def _draw_flow(c: Canvas, H: float, label: str, text: str, y: float, g: dict, font: str, bold_font: str,
               size: float, right: float, bold: bool = False, max_lines: int = 3, min_size: float = 4.4,
               label_x: float | None = None, photo: tuple | None = None,
               shift: tuple[float, float] = (0.0, 0.0)) -> tuple[float, tuple, bool]:
    """`label` + ': text' wrapping back to the label's left edge ("hanging"). `y` is the first baseline from
    the top. Shrinks the type until it fits `max_lines` and never runs under the photo. `shift` moves the
    block (right, down) in points. Returns (baseline of the last line as if not moved down, the box drawn
    in as x, y, w, h, whether every line stops before the photo)."""
    from reportlab.pdfbase.pdfmetrics import stringWidth
    dx, dy = shift
    lx = (g["lx"] if label_x is None else label_x) + dx
    vx = g["vx"] + dx
    if dx:
        right = min(right + dx, max(right, CW - 3.6))
    if photo and photo[0] < vx + 40:  # the photo was moved over the text's own column: nothing left to wrap in
        photo = None
    y0, y = y, y + dy
    body = ": " + text
    f = bold_font if bold else font
    sz = size
    while True:
        lead = g["lead"] * sz / size
        # lines whose band touches the photo must stop before it
        def bound(i: int) -> float:
            if photo:
                px, py, pw, ph = photo
                top, bot = y + i * lead - sz * 0.75, y + i * lead + sz * 0.25
                if bot > py and top < py + ph:
                    return px - 3
            return right
        lines, cur, i = [], "", 0
        for w in body.split():
            trial = (cur + " " + w).strip()
            x0 = vx if not lines else lx
            if cur and x0 + stringWidth(trial, f, sz) > bound(len(lines)):
                lines.append(cur)
                cur = w
            else:
                cur = trial
        if cur:
            lines.append(cur)
        if len(lines) <= max_lines or sz <= min_size:
            held = _hold(y0 - 6, y0 + (min(len(lines), max_lines) - 1) * lead + 2, y - y0)
            if abs(held - (y - y0)) < 0.01:
                break
            y = y0 + held  # too long to sit this far up or down: hold it on the card and wrap again
            continue
        sz = round(sz - 0.1, 2)
    if len(lines) > max_lines:  # still too long at the smallest size: cut with an ellipsis
        lines = lines[:max_lines]
        last = lines[-1]
        while last and (lx + stringWidth(last + "…", f, sz) > (bound(max_lines - 1) if dx or dy else right)):
            last = last.rsplit(" ", 1)[0] if " " in last else last[:-1]
        lines[-1] = last + "…"
    lead = g["lead"] * sz / size
    c.setFillColor(HexColor(_INK))
    c.setFont(font, g["lsize"])
    c.drawString(lx, H - y, label)
    c.setFont(f, sz)
    for n, ln in enumerate(lines):
        c.drawString(vx if n == 0 else lx, H - (y + n * lead), ln)
    ends = [(vx if n == 0 else lx) + stringWidth(ln, f, sz) for n, ln in enumerate(lines)]
    clear = all(e <= bound(n) + 0.01 for n, e in enumerate(ends))
    return (y0 + (len(lines) - 1) * lead,
            (lx, y - 6, max(ends, default=vx) - lx, (len(lines) - 1) * lead + 8), clear)


def _draw_watermark(p: Page) -> None:
    """Large, faint grey IGI seal behind the rows, left of centre (the e-copy only)."""
    size = 156.0
    p.image(_SEAL, -26.0, 36.0, size, size)  # bleeds off the left and bottom edges like the reference card


def draw_card_front(c: Canvas, x: float, y: float, cert: dict, lab: dict, photo: dict | None, url: str,
                    variant: str = "print", preprinted: bool = True, page_h: float | None = None,
                    adjust: dict | None = None) -> dict:
    """Draw the front with its top-left at (x, y) points from the top of a page `page_h` tall.

    ecopy: logo, red E-COPY, "JEWELRY REPORT" top right, rows, photo, footer notice, watermark (no QR).
    print: QR centre-top with "Jewellery Report" beside it, rows, photo; logo only when the stock isn't pre-printed.
    `adjust` ({part: [right_mm, down_mm]}) moves parts of the printed card; the e-copy ignores it. Each part
    moves on its own: the others keep their places. Returns {part: (x, y, w, h)} in points from the card's top left."""
    from reportlab.pdfbase.pdfmetrics import stringWidth

    page_h = page_h if page_h is not None else CH
    ecopy = variant == "ecopy"
    moves = {} if ecopy else (adjust or {})
    boxes: dict = {}

    def shift(part: str) -> tuple[float, float]:
        mx, my = moves.get(part) or (0.0, 0.0)
        return mx * MM, my * MM
    g = _GEO["ecopy" if ecopy else "print"]
    font, bold = _gothic_fonts()  # Century Gothic on both; Helvetica if the font files are not installed
    c.saveState()
    c.translate(x, page_h - y - CH)
    clip = c.beginPath()
    clip.rect(0, 0, CW, CH)
    c.clipPath(clip, stroke=0, fill=0)
    p = Page(c, CW, CH)
    p.rect(0, 0, CW, CH, fill="#FFFFFF")
    if ecopy:
        _draw_watermark(p)

    # ---- header
    if ecopy or not preprinted:
        p.image(_LOGO, 5.4, 3.5, 77.0, 30.4)
    if ecopy:
        c.setFillColor(HexColor("#D0281E"))
        c.setFont(bold, 5.07)
        c.drawCentredString(100.3, CH - 4.6, "E-COPY")
        # the title is set in the same URW Gothic as the rest of the card
        c.saveState()  # the horizontal squeeze must not leak into the text drawn after the title
        c.setFillColor(HexColor("#333333"))
        t = c.beginText(0, CH - 12.3)
        t.setFont(T.gothic, 5.3)
        t.setHorizScale(100)
        title = ECOPY_TITLE
        t.setTextOrigin(210.0 - stringWidth(title, T.gothic, 5.3) * 1.0, CH - 12.3)
        t.textOut(title)
        c.drawText(t)
        c.restoreState()
    else:
        qr, qy = 28.3, 1.8 + 2.0 * MM  # 2 mm lower than before
        qx = (CW - qr) / 2 - 2.0 + 2.0 * MM  # 2 mm right of previous position
        dx, dy = shift("qr")
        qx, qy = qx + dx, qy + dy
        boxes["qr"] = (qx, qy, qr, qr)
        if url:
            try:
                p.qr(url, qx, qy, qr, dark="#333333", light="#FFFFFF")
            except Exception:  # noqa: BLE001 - a missing QR must never break the card
                pass

    _, base_py, pw, ph = g["photo"]
    dx, dy = shift("photo")
    px, py = g["photo"][0] + dx, base_py + dy
    boxes["photo"] = (px, py, pw, ph)
    # ---- report number
    rn = g["rn"]
    c.setFillColor(HexColor(_INK))
    c.setFont(font, g["lsize"])
    dx, dy = shift("report_no")
    c.drawString(g["lx"] + dx, CH - rn - dy, "Report No.")
    c.setFont(bold, g["bsize"])
    number = ": " + _dash(cert.get("cert_no"))
    c.drawString(g["vx"] + dx, CH - rn - dy, number)
    boxes["report_no"] = (g["lx"] + dx, rn + dy - 6, g["vx"] - g["lx"] + stringWidth(number, bold, g["bsize"]), 8)

    # ---- description (hanging wrap, up to 3 lines), then the spec rows
    last, boxes["description"], clear = _draw_flow(c, CH, "Description", _no_dashes(cert.get("description")), rn + g["d1"], g, font, bold, g["vsize"],
                         g.get("desc_right", 218.0), max_lines=3, photo=(px, py, pw, ph), shift=shift("description"))
    sy = last + g["after_desc"]
    carat = carat_text(cert.get("total_est_weight"), short=not ecopy)
    specs = [("Shape and Cut", shape_with_count(cert.get("shape_cut"), cert.get("description")), False), ("Tot. Est. Weight", carat, True),
             ("Color", cert.get("color"), True), ("Clarity", cert.get("clarity"), True)]
    dx, dy = shift("details")
    dy = _hold(sy - 6, sy + sum(g["spec_gap"]) + 2, dy)
    lx, vx, top, end = g["lx"] + dx, g["vx"] + dx, sy + dy - 6, g["vx"] + dx
    # values stop before the photo, unless the photo was moved over their own column
    limit = px - 4 if px > vx + 40 else CW - 4
    for n, (label, val, is_bold) in enumerate(specs):
        if n:
            sy += g["spec_gap"][n - 1]
        c.setFillColor(HexColor(_INK))
        c.setFont(font, g["lsize"])
        c.drawString(lx, CH - sy - dy, label)
        vs, lift = (g["shape_size"], g["shape_lift"]) if n == 0 else (g["bsize"] if is_bold else g["vsize"], 0.0)
        vfont = bold if is_bold else font
        text = ": " + _dash(val)
        while vs > 4.2 and vx + stringWidth(text, vfont, vs) > limit:
            vs = round(vs - 0.1, 2)
        c.setFont(vfont, vs)
        c.drawString(vx, CH - (sy + dy - lift), text)
        end = max(end, vx + stringWidth(text, vfont, vs))
    boxes["details"] = (lx, top, end - lx, sy + dy + 2 - top)

    # ---- photo (black or white, as supplied: no frame)
    data = (photo.get("data") or read_photo(photo["storage_key"])) if photo else None
    if not (data and p.image_cover(data, px, py, pw, ph)):
        p.rect(px, py, pw, ph, fill="#FFFFFF", stroke=T.borderStrong, line_width=0.4)
        p.text("No photo", px, py + ph / 2 - 3, pw, font=T.gothic, size=4.6, color=T.faint, align="center")

    # ---- comments
    # ... always below the photo, even when a short description pulls the spec rows up
    cy = max(sy + g["comments_gap"], base_py + ph + 6.0)
    _, boxes["comments"], clear2 = _draw_flow(c, CH, "Comments", _dash(cert.get("comments")), cy, g, font, bold, g["vsize"],
               g["right"], max_lines=3, label_x=g["cx"], photo=(px, py, pw, ph), shift=shift("comments"))
    boxes["lines_clear"] = clear and clear2

    # ---- footer notice (e-copy only)
    if ecopy:
        short = lab.get("short_name") or lab.get("name") or "the issuer"
        poss = short + ("'" if short.endswith("s") else "'s")
        terms = f", which can be found at {lab['terms_url']}" if lab.get("terms_url") else ""
        fs = 3.7
        l1b, l1r = "Important notice:", f" This report is subject to {poss} Terms and Conditions{terms}."
        l2a, l2b, l2c = "The limitations included in our ", "Terms & Conditions", " apply to every person relying on or receiving this report."
        while fs > 2.6 and max(2.9 + stringWidth(l1b, bold, fs) + stringWidth(l1r, font, fs),
                               2.9 + stringWidth(l2a, font, fs) + stringWidth(l2b, bold, fs) + stringWidth(l2c, font, fs)) > 238:
            fs -= 0.1
        c.setFillColor(HexColor("#222222"))
        yb1, yb2 = CH - 147.0, CH - 151.6
        sp = stringWidth(" ", font, fs)  # segments are drawn without edge spaces; the gap is added here
        xx = 2.9
        c.setFont(bold, fs); c.drawString(xx, yb1, l1b); xx += stringWidth(l1b, bold, fs) + sp
        c.setFont(font, fs); c.drawString(xx, yb1, l1r.strip())
        xx = 2.9
        c.setFont(font, fs); c.drawString(xx, yb2, l2a.strip()); xx += stringWidth(l2a.strip(), font, fs) + sp
        c.setFont(bold, fs); c.drawString(xx, yb2, l2b); xx += stringWidth(l2b, bold, fs) + sp
        c.setFont(font, fs); c.drawString(xx, yb2, l2c.strip())
    c.restoreState()
    return boxes


def draw_card_back(c: Canvas, x: float, y: float, text: str | None = None, page_h: float | None = None) -> None:
    page_h = page_h if page_h is not None else CH
    c.saveState()
    c.translate(x, page_h - y - CH)
    clip = c.beginPath()
    clip.rect(0, 0, CW, CH)
    c.clipPath(clip, stroke=0, fill=0)
    p = Page(c, CW, CH)
    p.rect(0, 0, CW, CH, fill="#FFFFFF")
    p.text("TERMS & NOTES", 10, 12, CW - 20, font=T.gothicBold, size=7, color=T.text, align="center", char_space=0.8)
    p.line(20, 24, CW - 20, 24, color=T.borderStrong, width=0.5)
    fit_text(p, (text or DEFAULT_BACK_TEXT), 14, 30, CW - 28, CH - 40, max_size=6.4, min_size=4.4, color=T.muted)
    c.restoreState()


def _photo(cert: dict, lab_id: int):
    from ..services import photos
    return photos.get_photo(lab_id, cert["primary_photo_id"]) if cert.get("primary_photo_id") else None


def render_card_pdf(cert: dict, lab: dict, photo, url: str, variant: str = "ecopy", preprinted: bool = True,
                    adjust: dict | None = None) -> bytes:
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=(CW, CH))
    c.setTitle(str(cert.get("cert_no") or ""))
    draw_card_front(c, 0, 0, cert, lab, photo, url, variant, preprinted, adjust=adjust)
    c.showPage()
    c.save()
    return buf.getvalue()


JPEG_SIZE = (1011, 638)  # 85.6 x 54 mm at 300 dpi


def render_card_jpeg(cert: dict, lab: dict, photo, url: str, variant: str = "print", preprinted: bool = True,
                     adjust: dict | None = None) -> bytes:
    import pypdfium2 as pdfium

    pdf = pdfium.PdfDocument(render_card_pdf(cert, lab, photo, url, variant, preprinted, adjust))
    img = pdf[0].render(scale=300 / 72).to_pil().convert("RGB")
    if img.size != JPEG_SIZE:
        from PIL import Image
        img = img.resize(JPEG_SIZE, Image.LANCZOS)
    out = io.BytesIO()
    img.save(out, "JPEG", quality=95, dpi=(300, 300), optimize=True)
    return out.getvalue()
