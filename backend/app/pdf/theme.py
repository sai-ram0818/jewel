"""PDF palette - mirrors the frontend's base.css so print and screen match."""

bg = "#FAF6EE"
surface = "#FFFFFF"
text = "#1F1A14"
muted = "#6E6557"
faint = "#9A9183"
border = "#E9E0CF"
borderStrong = "#D9CBB0"
gold = "#B07D1F"
goldInk = "#8A5F10"
goldSoft = "#F3E8CF"
emerald = "#0E5A4C"
danger = "#C0392B"

serif = "Times-Roman"
serifBold = "Times-Bold"
serifItalic = "Times-Italic"
sans = "Helvetica"
sansBold = "Helvetica-Bold"

# URW Gothic (the Avant Garde look of the IGI card) is used for the certificate (card and full PDF) only.
# It ships with the app in assets/fonts. If the files are missing the certificate falls back to Helvetica/Times.
gothic, gothicBold, gothicItalic = sans, sansBold, serifItalic


def _register_urw() -> bool:
    from pathlib import Path

    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    d = Path(__file__).parent / "assets" / "fonts"
    try:
        for name, file in (("URWGothic", "URWGothic-Book.ttf"), ("URWGothic-Bold", "URWGothic-Demi.ttf"),
                           ("URWGothic-Italic", "URWGothic-BookOblique.ttf")):
            if name not in pdfmetrics.getRegisteredFontNames():
                pdfmetrics.registerFont(TTFont(name, str(d / file)))
        return True
    except Exception:  # noqa: BLE001 - a missing or broken font file must not break the PDFs
        return False


URW = _register_urw()
if URW:
    gothic, gothicBold, gothicItalic = "URWGothic", "URWGothic-Bold", "URWGothic-Italic"
