"""A thin pdfkit-style layer over reportlab: top-left origin, wrapped text that
returns the y below it, and QR/image helpers. Keeps the layout code readable
and close to the original pdfkit drawing."""
from __future__ import annotations

import io

from reportlab.graphics import renderPDF
from reportlab.graphics.barcode.qr import QrCodeWidget
from reportlab.graphics.shapes import Drawing
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

from . import theme as T


def _c(hex_or_color):
    return HexColor(hex_or_color) if isinstance(hex_or_color, str) else hex_or_color


class Page:
    """Wraps a reportlab Canvas with a top-left coordinate system of height H."""

    def __init__(self, canvas: Canvas, width: float, height: float):
        self.c = canvas
        self.W = width
        self.H = height

    def yy(self, y: float) -> float:
        return self.H - y

    # ------------------------------------------------------------ shapes
    def rect(self, x, y, w, h, fill=None, stroke=None, line_width=1.0, radius=0.0):
        c = self.c
        if fill:
            c.setFillColor(_c(fill))
        if stroke:
            c.setStrokeColor(_c(stroke))
            c.setLineWidth(line_width)
        if radius:
            c.roundRect(x, self.yy(y + h), w, h, radius, stroke=1 if stroke else 0, fill=1 if fill else 0)
        else:
            c.rect(x, self.yy(y + h), w, h, stroke=1 if stroke else 0, fill=1 if fill else 0)

    def line(self, x1, y1, x2, y2, color=T.border, width=0.5):
        self.c.setStrokeColor(_c(color))
        self.c.setLineWidth(width)
        self.c.line(x1, self.yy(y1), x2, self.yy(y2))

    def circle(self, x, y, r, stroke=None, width=1.0):
        self.c.setStrokeColor(_c(stroke))
        self.c.setLineWidth(width)
        self.c.circle(x, self.yy(y), r, stroke=1, fill=0)

    # -------------------------------------------------------------- text
    def text(self, s, x, y, width, font=T.sans, size=10.0, color=T.text, align="left",
             char_space=0.0, leading=None) -> float:
        """Draw `s` wrapped to `width` with its top at y. Returns the y below the last line."""
        s = "" if s is None else str(s)
        leading = leading or size * 1.16
        c = self.c
        c.setFillColor(_c(color))
        lines: list[str] = []
        for para in s.split("\n"):
            lines += simpleSplit(para, font, size, max(width - char_space * 2, 1)) or [""]
        cy = y
        for ln in lines:
            base = self.yy(cy + size * 0.86)
            tw = stringWidth(ln, font, size) + char_space * max(len(ln) - 1, 0)
            if align == "center":
                tx = x + (width - tw) / 2
            elif align == "right":
                tx = x + width - tw
            else:
                tx = x
            t = c.beginText(tx, base)
            t.setFont(font, size)
            # Always set it: reportlab's character spacing outlives the text object, so a
            # spaced-out heading would otherwise stretch every line drawn after it.
            t.setCharSpace(char_space)
            t.textOut(ln)
            c.drawText(t)
            cy += leading
        return cy

    def text_height(self, s, width, font=T.sans, size=10.0, leading=None) -> float:
        leading = leading or size * 1.16
        n = 0
        for para in str(s or "").split("\n"):
            n += len(simpleSplit(para, font, size, width) or [""])
        return n * leading

    # ------------------------------------------------------------ images
    def image(self, data: bytes, x, y, w, h) -> bool:
        """Fit an image inside the box, centred. Returns False if it cannot be read."""
        try:
            img = ImageReader(io.BytesIO(data))
            iw, ih = img.getSize()
        except Exception:  # noqa: BLE001
            return False
        scale = min(w / iw, h / ih)
        dw, dh = iw * scale, ih * scale
        self.c.drawImage(img, x + (w - dw) / 2, self.yy(y + (h - dh) / 2 + dh), dw, dh, mask="auto")
        return True

    def image_cover(self, data: bytes, x, y, w, h) -> bool:
        """Fill the box exactly, cropping the overflow (like CSS object-fit: cover), so every photo is the same size."""
        try:
            img = ImageReader(io.BytesIO(data))
            iw, ih = img.getSize()
        except Exception:  # noqa: BLE001
            return False
        scale = max(w / iw, h / ih)
        dw, dh = iw * scale, ih * scale
        c = self.c
        c.saveState()
        clip = c.beginPath()
        clip.rect(x, self.yy(y + h), w, h)
        c.clipPath(clip, stroke=0, fill=0)
        c.drawImage(img, x + (w - dw) / 2, self.yy(y + (h - dh) / 2 + dh), dw, dh, mask="auto")
        c.restoreState()
        return True

    def qr(self, value: str, x, y, size, dark="#1F1A14", light=None) -> None:
        widget = QrCodeWidget(value, barBorder=0, barFillColor=_c(dark), barStrokeColor=_c(dark))
        b = widget.getBounds()
        bw, bh = b[2] - b[0], b[3] - b[1]
        d = Drawing(size, size, transform=[size / bw, 0, 0, size / bh, 0, 0])
        if light:
            self.rect(x, y, size, size, fill=light)
        d.add(widget)
        renderPDF.draw(d, self.c, x, self.yy(y + size))


# -------------------------------------------------------------- brand mark
# The exact gem silhouette used in the web app's logo (public/img/logo.svg) and on the
# sign-in page, redrawn as vector paths so a PDF carries the same mark without fetching
# or rasterising an external file. Shared by every document (certificate, receipt, ...)
# that wants an "official" look.
_GEM_OUTLINE = [(21, 18), (43, 18), (52, 28), (32, 50), (12, 28)]
_GEM_FACETS = [
    [(12, 28), (52, 28)],
    [(21, 18), (26, 28), (32, 18), (38, 28), (43, 18)],
    [(26, 28), (32, 50), (38, 28)],
]
_GEM_W = 40.0  # bounding box of the coordinates above
_GEM_CX, _GEM_CY = 32.0, 34.0


_SEAL_PNG = None


def brand_caps(name) -> str:
    """Upper-case a lab name for headings, except the brand itself ("IGI")."""
    name = str(name or "")
    return name if name.lower() == "lgl" else name.upper()


def draw_logo(p: Page, cx: float, cy: float, size: float) -> None:
    """The IGI seal (the brand mark), `size` points wide, centred at (cx, cy) in page (top-left) space."""
    global _SEAL_PNG
    if _SEAL_PNG is None:
        from pathlib import Path
        _SEAL_PNG = (Path(__file__).parent / "assets" / "IGI_seal.png").read_bytes()
    p.image(_SEAL_PNG, cx - size / 2, cy - size / 2, size, size)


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


def draw_seal(p: Page, cx: float, cy: float, r: float, name: str, caption: str = "CERTIFIED GRADING") -> None:
    """A certifying-stamp seal: two concentric rings and the gem mark, always drawn at a size
    that keeps them legible. The ring caption is cut, not shrunk, when the seal itself is too
    small for it — a shrunk caption's box narrows faster than its (fixed) font, which would
    otherwise wrap the name onto several lines that then overlap the caption below it."""
    c = p.c
    c.saveState()
    c.setStrokeAlpha(0.5)
    c.setFillAlpha(0.5)
    p.circle(cx, cy, r, stroke=T.gold, width=1.1)
    p.circle(cx, cy, r - 7, stroke=T.gold, width=0.6)
    if r >= 42:  # only this big is there room for the gem AND a two-line caption without crowding
        draw_logo(p, cx, cy - r * 0.18, r * 0.78)
        label = (name or "IGI")
        label = brand_caps(label)
        box_w = (r - 16) * 2
        p.text(label, cx - box_w / 2, cy + r * 0.38, box_w, font=T.sansBold, size=6.6,
               color=T.goldInk, align="center", char_space=1.4, leading=8)
        p.text(caption, cx - box_w / 2, cy + r * 0.38 + 9, box_w, font=T.sans, size=5.6,
               color=T.goldInk, align="center", char_space=1.1, leading=7)
    else:  # too small for text to stay on one line each - keep just the rings and gem, centred
        draw_logo(p, cx, cy, r * 0.78)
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


BADGE_W = 118  # width the footer reserves for a membership badge


def draw_member_badge(p: Page, x: float, y: float, lab: dict) -> bool:
    """A membership mark (membership wording + that body's logo) in a BADGE_W box at (x, y).
    Small and captioned as a membership, so it never reads as the certificate's issuer.
    Returns False (drawing nothing) when the lab shows no badge."""
    from ..services.labs import member_badge, member_badge_image  # lazy: keeps pdf free of db at import

    badge = member_badge(lab)
    if not badge:
        return False
    img = member_badge_image(lab)
    tx = x
    if img and p.image(img, x, y, 34, 26):
        tx = x + 40
    p.text((badge["text"] or "Member").upper(), tx, y + 8, x + BADGE_W - tx, font=T.sansBold, size=6.4,
           color=T.goldInk, char_space=0.6, leading=7.6)
    return True
