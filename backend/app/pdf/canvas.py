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
            if char_space:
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

    def qr(self, value: str, x, y, size, dark="#1F1A14", light=None) -> None:
        widget = QrCodeWidget(value, barBorder=0, barFillColor=_c(dark), barStrokeColor=_c(dark))
        b = widget.getBounds()
        bw, bh = b[2] - b[0], b[3] - b[1]
        d = Drawing(size, size, transform=[size / bw, 0, 0, size / bh, 0, 0])
        if light:
            self.rect(x, y, size, size, fill=light)
        d.add(widget)
        renderPDF.draw(d, self.c, x, self.yy(y + size))
