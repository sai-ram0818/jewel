"""The full certificate report (A4): everything the customer is handed, in one document.

Same visual language as the receipt and the certificate card (cream paper, triple gold
frame with corner gems, crest header, emerald title ribbon, seal + signatory), laid out
top-down by importance:

  1. report identity    - report no., issue date, short / alpax codes
  2. grading            - description, shape, weight, colour, clarity, comments + photo/QR
  3. client             - who submitted it and when
  4. billing            - invoice (or pro-forma) with the GST split
  5. certification      - seal, signatory, verify instructions, terms
"""
from __future__ import annotations

import io

from reportlab.lib.pagesizes import A4 as _A4
from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import BADGE_W, Page, brand_caps, draw_corner_gems, draw_logo, draw_member_badge, draw_seal
from .card import _no_dashes
from .certificate import TITLES, display_weight
from ..lib.dates import format_date, format_date_time
from ..services.photos import read_photo

W, H = _A4  # 595.28 x 841.89
M = 46  # inner margin (inside the frame)


def _num(v) -> str:
    if v is None or v == "":
        return "—"
    s = str(v)
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s


def _money(v) -> str:
    return f"Rs. {float(v or 0):,.2f}"


def _frame(p: Page) -> None:
    p.rect(14, 14, W - 28, H - 28, stroke=T.gold, line_width=1.6)
    p.rect(19, 19, W - 38, H - 38, stroke=T.gold, line_width=0.5)
    p.rect(26, 26, W - 52, H - 52, stroke=T.borderStrong, line_width=0.6)
    draw_corner_gems(p, 26, 26, W - 52, H - 52)


def _section(p: Page, y: float, title: str) -> float:
    """Small-caps section heading with a hairline that runs to the margin."""
    p.text(title.upper(), M, y, 200, font=T.sansBold, size=8, color=T.goldInk, char_space=1.6)
    p.line(M + 8 + len(title) * 6.4, y + 5, W - M, y + 5, color=T.border, width=0.6)
    return y + 16


def _kv(p: Page, x, y, label, value, width, bold=False) -> float:
    p.text(str(label).upper(), x, y, width, font=T.sansBold, size=6.8, color=T.muted, char_space=0.6)
    v = "—" if value is None or value == "" else str(value)
    return p.text(v, x, y + 10, width, font=T.serifBold if bold else T.serif, size=10.5 if bold else 10) + 7


def render_full_report_pdf(cert: dict, lab: dict, photo: dict | None, customer: dict, billing: dict,
                           public_url: str, document: dict | None = None, finished_by: str | None = None) -> bytes:
    public_url = cert.get("qr_url") or public_url
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=(W, H))
    c.setTitle(f"{cert['cert_no']} - full report")
    c.setAuthor(lab.get("name") or "")
    c.setSubject(cert.get("description") or "")
    p = Page(c, W, H)
    p.rect(0, 0, W, H, fill=T.bg)

    # ------------------------------------------------------------------ header
    name = str(lab.get("name") or "IGI")
    draw_logo(p, W / 2, 50, 30)
    y = p.text(brand_caps(name), M, 66, W - 2 * M, font=T.serifBold, size=18, align="center", char_space=1.2)
    contact = " · ".join(x for x in (lab.get("address"), lab.get("phone"), f"GSTIN {lab['gstin']}" if lab.get("gstin") else None) if x)
    if contact:
        y = p.text(contact, M, y + 1, W - 2 * M, font=T.sans, size=7.5, color=T.muted, align="center")
    y += 7
    p.line(M, y, W - M, y, color=T.gold, width=1)
    p.line(M, y + 3, W - M, y + 3, color=T.emerald, width=0.6)
    y += 13

    title = TITLES.get(cert.get("report_type"), TITLES["JD"]).replace("REPORT", "GRADING REPORT")
    p.rect(W / 2 - 160, y - 4, 320, 24, fill=T.goldSoft)
    p.text(title, M, y + 1, W - 2 * M, font=T.serifBold, size=13.5, color=T.emerald, align="center", char_space=2)
    y += 30

    # ------------------------------------------------- 1. report identity strip
    strip = [("Report No.", cert.get("cert_no")),
             ("Issued", format_date(cert["finished_at"]) if cert.get("finished_at") else "Draft — not issued"),
             ("Short code", cert.get("serial_no")),
             ("Alpax code", cert.get("alpax_code"))]
    p.rect(M, y, W - 2 * M, 38, fill=T.surface, stroke=T.borderStrong, line_width=0.7)
    col = (W - 2 * M) / len(strip)
    for i, (label, value) in enumerate(strip):
        x = M + i * col
        if i:
            p.line(x, y + 7, x, y + 31, color=T.border, width=0.6)
        p.text(label.upper(), x, y + 7, col, font=T.sansBold, size=6.8, color=T.muted, align="center", char_space=0.6)
        p.text(str(value if value not in (None, "") else "—"), x, y + 18, col,
               font=T.serifBold if i == 0 else T.serif, size=12 if i == 0 else 10.5,
               color=T.goldInk if i == 0 else T.text, align="center")
    y += 52

    # ------------------------------------------------------------ 2. grading
    y = _section(p, y, "Grading results")
    photo_w = 168
    left_w = W - 2 * M - photo_w - 18
    rows = [
        ("Description", _no_dashes(cert.get("description")), False),
        ("Shape and cut", cert.get("shape_cut") or "—", False),
        ("Total est. weight", display_weight(cert.get("total_est_weight")), True),
        ("Colour", cert.get("color") or "—", True),
        ("Clarity", cert.get("clarity") or "—", True),
        ("Gross weight", f"{_num(cert.get('weight_g'))} g" if cert.get("weight_g") not in (None, "") else "—", False),
        ("Comments", cert.get("comments") or "—", False),
    ]
    ry = y
    for label, value, bold in rows:
        p.text(label.upper(), M, ry + 2, 104, font=T.sansBold, size=7.4, color=T.muted, char_space=0.5)
        end = p.text(str(value), M + 108, ry, left_w - 108, font=T.serifBold if bold else T.serif,
                     size=11 if bold else 10)
        ry = max(end, ry + 14) + 6
        p.line(M, ry - 4, M + left_w, ry - 4, color=T.border, width=0.5)

    px = W - M - photo_w
    photo_h = 150
    p.rect(px, y, photo_w, photo_h, fill=T.surface, stroke=T.borderStrong, line_width=0.8)
    data = read_photo(photo["storage_key"]) if photo else None
    if not (data and p.image(data, px + 5, y + 5, photo_w - 10, photo_h - 10)):
        p.text("Image missing", px, y + photo_h / 2 - 6, photo_w, font=T.sans, size=10, color=T.faint, align="center")
    qy = y + photo_h + 10
    try:
        p.qr(public_url, px, qy, 62, light=T.bg)
    except Exception:  # noqa: BLE001 - a QR is a convenience, never a blocker
        pass
    p.text("SCAN TO VERIFY", px + 70, qy + 4, photo_w - 70, font=T.sansBold, size=6.8, color=T.muted, char_space=0.6)
    p.text(public_url.replace("/cert/", "\n/cert/"), px + 70, qy + 15, photo_w - 70, font=T.sans, size=6.8, color=T.text)
    p.text(cert.get("long_code") or "", px + 70, qy + 44, photo_w - 70, font=T.sans, size=6.5, color=T.faint)
    y = max(ry, qy + 66) + 10

    # ------------------------------------------------------------- 3. client
    y = _section(p, y, "Client")
    half = (W - 2 * M - 20) / 2
    ly = _kv(p, M, y, "Name", customer.get("name"), half, bold=True)
    ly = _kv(p, M, ly, "Phone", customer.get("phone"), half)
    if customer.get("address"):
        ly = _kv(p, M, ly, "Address", customer.get("address"), half)
    rx = M + half + 20
    ry2 = _kv(p, rx, y, "Client code", customer.get("code"), half)
    if document:
        ry2 = _kv(p, rx, ry2, "Received on", f"Document #{document['number']} · {format_date_time(document.get('received_at'))}", half)
    else:
        ry2 = _kv(p, rx, ry2, "Received on", format_date_time(cert.get("created_at")), half)
    if customer.get("gst"):
        ry2 = _kv(p, rx, ry2, "GSTIN", customer.get("gst"), half)
    y = max(ly, ry2) + 4

    # ------------------------------------------------------------ 4. billing
    y = _section(p, y, "Invoice" if billing.get("number") else "Billing (pro-forma)")
    meta = [("Invoice no.", billing.get("number") or "Not invoiced yet"),
            ("Date", format_date(billing["date"]) if billing.get("date") else "—"),
            ("Status", (billing.get("status") or "pro-forma").replace("_", " ").title())]
    mcol = (W - 2 * M) / 3
    for i, (label, value) in enumerate(meta):
        _kv(p, M + i * mcol, y, label, value, mcol - 10, bold=i == 0)
    y += 34

    cols = [(M, 300, "Description", "left"), (M + 300, 50, "Qty", "right"),
            (M + 350, 75, "Rate", "right"), (M + 425, W - 2 * M - 425, "Amount", "right")]
    p.rect(M, y, W - 2 * M, 18, fill=T.goldSoft)
    for x, w, label, align in cols:
        p.text(label.upper(), x + 6, y + 5, w - 12, font=T.sansBold, size=7.4, color=T.goldInk, align=align)
    y += 18
    line_h = max(18, p.text_height(billing["description"], 288, size=9) + 9)
    vals = [billing["description"], "1", _money(billing["rate"]), _money(billing["amount"])]
    for (x, w, _l, align), v in zip(cols, vals):
        p.text(v, x + 6, y + 5, w - 12, font=T.sans, size=9, align=align)
    y += line_h
    p.line(M, y, W - M, y, color=T.borderStrong, width=0.6)
    y += 6

    tx, tw = W - M - 230, 230
    block_top = y
    totals = [("Subtotal", billing["amount"])]
    if float(billing.get("igst") or 0) > 0:
        totals.append((f"IGST {_num(billing['gst_rate'])}%", billing["igst"]))
    else:
        half_rate = _num(float(billing.get("gst_rate") or 0) / 2)
        totals += [(f"CGST {half_rate}%", billing["cgst"]), (f"SGST {half_rate}%", billing["sgst"])]
    for label, value in totals:
        p.text(label, tx, y, 120, font=T.sans, size=9, color=T.muted, align="right")
        y = p.text(_money(value), tx + 120, y, tw - 120, font=T.sans, size=9, align="right") + 3
    p.rect(tx, y + 1, tw, 22, fill=T.goldSoft)
    p.text("TOTAL", tx + 8, y + 7, 100, font=T.sansBold, size=9, color=T.goldInk, char_space=1)
    p.text(_money(billing["total"]), tx + 100, y + 5, tw - 108, font=T.serifBold, size=12, align="right")
    y += 24
    if not billing.get("number"):
        y = p.text("Pro-forma: priced from the current price list; the tax invoice is issued from Billing.",
                   tx, y + 2, tw, font=T.serifItalic, size=7, color=T.muted, align="right")

    # ------------------------------ 5. certification (beside the totals, where the page is empty)
    seal_r = 38
    cy = block_top + seal_r + 6
    draw_seal(p, M + seal_r + 4, cy, seal_r, lab.get("short_name") or lab.get("name"))
    sx, sw = M + seal_r * 2 + 22, tx - (M + seal_r * 2 + 22) - 16
    sig_line = cy + 16
    p.text(finished_by or (lab.get("short_name") or name), sx, sig_line - 19, sw, font=T.serifItalic, size=12, align="center")
    p.line(sx + 8, sig_line, sx + sw - 8, sig_line, color=T.borderStrong, width=0.6)
    p.text("GRADED & CERTIFIED BY", sx, sig_line + 5, sw, font=T.sansBold, size=6.6, color=T.muted, align="center", char_space=1)

    foot_y = H - 96
    p.line(M, foot_y, W - M, foot_y, color=T.border, width=0.5)
    has_badge = draw_member_badge(p, W - M - BADGE_W, foot_y + 8, lab)
    short = lab.get("short_name") or name
    terms = f" ({lab['terms_url']})" if lab.get("terms_url") else ""
    p.text(f"Important notice: this report is subject to {short}'s Terms and Conditions{terms}. It describes the "
           "item as examined on the date of issue and is not a valuation or an appraisal. To verify, scan the QR "
           "code and match the report number and photo; the physical card, the e-copy and this document carry the "
           "same report number.",
           M, foot_y + 8, W - 2 * M - (BADGE_W + 14 if has_badge else 0), font=T.serifItalic, size=7.3, color=T.muted,
           leading=9.4)
    p.text(f"{cert.get('cert_no')}  ·  {cert.get('long_code') or ''}  ·  Page 1 of 1",
           M, H - 46, W - 2 * M, font=T.sans, size=6.8, color=T.faint, align="center")

    _frame(p)
    c.showPage()
    c.save()
    return buf.getvalue()
