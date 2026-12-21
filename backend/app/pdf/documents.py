"""Reception PDFs: customer receipt, internal job sheet, and the GST invoice."""
from __future__ import annotations

import io

from reportlab.lib.pagesizes import A4 as _A4
from reportlab.pdfgen.canvas import Canvas

from . import theme as T
from .canvas import Page, brand_caps, draw_corner_gems, draw_logo, draw_seal
from ..lib.dates import format_date, format_date_time

A4W, A4H = _A4  # 595.28 x 841.89


def _num(v) -> str:
    """Postgres numeric as typed-ish: 50.420 -> 50.42, None -> —."""
    if v is None or v == "":
        return "—"
    s = str(v)
    if "." in s:
        s = s.rstrip("0").rstrip(".")
    return s


def _header(p: Page, lab: dict, title: str, crest: bool = False) -> float:
    """`crest` adds the brand's gem mark and a two-tone rule above the title - used for the
    customer-facing receipt so it reads as official paperwork; the internal job sheet and the
    GST invoice keep their original plain header (crest=False), unchanged from before."""
    extra = 26 if crest else 0
    p.rect(0, 0, A4W, 86 + extra, fill=T.bg)
    if crest:
        draw_logo(p, A4W / 2, 17, 26)
    y = p.text(brand_caps(lab.get("name")), 40, 24 + extra, A4W - 80, font=T.serifBold, size=16,
               align="center", char_space=1)
    if lab.get("address"):
        phone = f" · {lab['phone']}" if lab.get("phone") else ""
        p.text(f"{lab['address']}{phone}", 40, y + 1, A4W - 80, font=T.sans, size=8, color=T.muted, align="center")
    p.line(40, 72 + extra, A4W - 40, 72 + extra, color=T.gold, width=1)
    if crest:
        p.line(40, 75 + extra, A4W - 40, 75 + extra, color=T.emerald, width=0.6)
    p.text(title, 40, 94 + extra, A4W - 80, font=T.serifBold, size=13, color=T.emerald, align="center", char_space=1.5)
    return 120 + extra


def _kv(p: Page, x, y, label, value, width=230) -> float:
    y = p.text(str(label).upper(), x, y, width, font=T.sansBold, size=7.5, color=T.muted, char_space=0.5)
    value = "—" if value is None or value == "" else str(value)
    return p.text(value, x, y, width, font=T.sans, size=10) + 8


def _default_page_break(p: Page) -> None:
    p.c.showPage()


def _table(p: Page, y, cols, rows, page_break=None) -> float:
    """A table that can span pages: a row that would cross `bottom_limit` first closes the
    table border for the page it's on, breaks the page (via `page_break`, which defaults to a
    plain showPage - a caller with page chrome of its own, like the receipt's cream background
    and border, passes its own hook so that chrome still appears on the new page), and repeats
    the column header before continuing. Without this, enough rows (a long invoice, a bulk
    receipt) would simply draw past the bottom of the page and be invisible."""
    page_break = page_break or _default_page_break
    x0 = 40
    total = sum(c["w"] for c in cols)
    top_margin, bottom_limit = 50.0, A4H - 50.0

    def head(hy):
        p.rect(x0, hy, total, 20, fill=T.goldSoft)
        cx = x0
        for c in cols:
            p.text(c["label"].upper(), cx + 6, hy + 6, c["w"] - 12, font=T.sansBold, size=8, color=T.goldInk,
                   align=c.get("align", "left"))
            cx += c["w"]
        return hy + 20

    page_top = y
    ry = head(y)
    for row in rows:
        cells = [str(row.get(c["key"]) if row.get(c["key"]) is not None else "—") for c in cols]
        h = 18.0
        for c, cell in zip(cols, cells):
            h = max(h, p.text_height(cell, c["w"] - 12, size=9) + 10)
        if ry > page_top + 20 and ry + h > bottom_limit:  # don't break before even one row is placed
            p.rect(x0, page_top, total, ry - page_top, stroke=T.borderStrong, line_width=0.8)
            page_break(p)
            page_top = top_margin
            ry = head(top_margin)
        cx = x0
        for c, cell in zip(cols, cells):
            p.text(cell, cx + 6, ry + 5, c["w"] - 12, font=T.sans, size=9, align=c.get("align", "left"))
            cx += c["w"]
        ry += h
        p.line(x0, ry, x0 + total, ry, color=T.border, width=0.5)
    p.rect(x0, page_top, total, ry - page_top, stroke=T.borderStrong, line_width=0.8)
    return ry + 14


def _new(title: str) -> tuple[io.BytesIO, Canvas, Page]:
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=(A4W, A4H))
    c.setTitle(title)
    return buf, c, Page(c, A4W, A4H)


def _receipt_frame(p: Page) -> None:
    p.rect(14, 14, A4W - 28, A4H - 28, stroke=T.gold, line_width=1.6)
    p.rect(19, 19, A4W - 38, A4H - 38, stroke=T.gold, line_width=0.5)
    p.rect(26, 26, A4W - 52, A4H - 52, stroke=T.borderStrong, line_width=0.6)
    draw_corner_gems(p, 26, 26, A4W - 52, A4H - 52)


def _receipt_page_break(p: Page) -> None:
    """Close out the page with its frame, then start the next one with the same cream
    background - used both for the table's own internal page breaks and for the plain
    footer-overflow check below, so every page of a receipt looks the same."""
    _receipt_frame(p)
    p.c.showPage()
    p.rect(0, 0, A4W, A4H, fill=T.bg)


def render_receipt_pdf(document: dict, lines: list[dict], lab: dict) -> bytes:
    buf, c, p = _new(f"Receipt {document['number']}")
    p.rect(0, 0, A4W, A4H, fill=T.bg)
    y = _header(p, lab, "ITEM RECEIPT", crest=True)
    y = p.text(f"Document #{document['number']}", 40, y, A4W - 80, font=T.serifBold, size=14) + 10

    left, right = 40, A4W / 2 + 10
    ly = ry = y
    ly = _kv(p, left, ly, "Customer", document.get("customer_name_snapshot") or document.get("customer_name"))
    ly = _kv(p, left, ly, "Phone", document.get("phone_snapshot") or document.get("customer_phone"))
    ly = _kv(p, left, ly, "Contact person", document.get("contact_person"))
    ly = _kv(p, left, ly, "Submitted by", document.get("submitted_by"))
    ry = _kv(p, right, ry, "Received", format_date_time(document.get("received_at")))
    ry = _kv(p, right, ry, "Delivery date", format_date(document.get("delivery_date")))
    ry = _kv(p, right, ry, "Reception detail", document.get("reception_detail"))
    ry = _kv(p, right, ry, "Item type", document.get("item_type"))
    y = max(ly, ry) + 6

    y = _table(p, y, [
        {"key": "serial", "label": "#", "w": 30},
        {"key": "report_type", "label": "Report", "w": 50},
        {"key": "description", "label": "Description", "w": 170},
        {"key": "weight_g", "label": "Weight (g)", "w": 65, "align": "right"},
        {"key": "ct_wt", "label": "Ct wt", "w": 50, "align": "right"},
        {"key": "pcs", "label": "Pcs", "w": 40, "align": "right"},
        {"key": "metal", "label": "Metal", "w": 80},
        {"key": "style", "label": "Style", "w": 30},
    ], [{**l, "serial": str(l["serial"]).zfill(2), "weight_g": _num(l.get("weight_g")),
         "ct_wt": _num(l.get("ct_wt"))} for l in lines], page_break=_receipt_page_break)

    if document.get("comments"):
        y = _kv(p, 40, y, "Grading request / comments", document["comments"], A4W - 80)

    # The comments block isn't covered by the table's own pagination above - if it alone
    # pushes past where the footer sits, give the footer a fresh page too.
    if y > A4H - 190:
        _receipt_page_break(p)

    name = lab.get("short_name") or lab.get("name") or ""
    terms = f" ({lab['terms_url']})" if lab.get("terms_url") else ""
    draw_seal(p, A4W / 2, A4H - 150, 30, name)
    p.text(f"Goods are received for grading only. {name} is not responsible for any loss beyond its "
           f"published Terms and Conditions{terms}. Please produce this receipt at delivery.",
           40, A4H - 108, A4W - 80, font=T.serifItalic, size=7.5, color=T.muted)

    sig_y = A4H - 62
    p.line(40, sig_y, 240, sig_y, color=T.borderStrong, width=0.6)
    p.text("RECEIVED BY (LAB)", 40, sig_y + 5, 200, font=T.sansBold, size=7, color=T.muted, char_space=1)
    p.line(A4W - 240, sig_y, A4W - 40, sig_y, color=T.borderStrong, width=0.6)
    p.text("CUSTOMER SIGNATURE", A4W - 240, sig_y + 5, 200, font=T.sansBold, size=7, color=T.muted,
           align="right", char_space=1)

    _receipt_frame(p)
    c.showPage()
    c.save()
    return buf.getvalue()


def render_job_sheet_pdf(document: dict, lines: list[dict], lab: dict) -> bytes:
    buf, c, p = _new(f"Job sheet {document['number']}")
    y = _header(p, lab, "JOB SHEET (INTERNAL)")
    y = p.text(f"Document #{document['number']} · {document.get('customer_name_snapshot') or ''}", 40, y,
               A4W - 80, font=T.serifBold, size=13)
    y = p.text(f"Received {format_date_time(document.get('received_at'))} · Delivery {format_date(document.get('delivery_date'))}",
               40, y + 2, A4W - 80, font=T.sans, size=9, color=T.muted) + 14

    for l in lines:
        if y > A4H - 190:
            c.showPage()
            y = 50
        h = 150
        p.rect(40, y, A4W - 80, h, fill=T.surface, stroke=T.borderStrong, line_width=0.8, radius=8)
        p.text(f"{str(l['serial']).zfill(2)} · {l['description']}", 54, y + 12, 330, font=T.sansBold, size=11,
               color=T.goldInk)
        ty = p.text(f"Cert: {l.get('cert_no') or 'not created'}    Short code: {l.get('serial_no') or '—'}    "
                    f"Type: {l['report_type']}", 54, y + 32, 360, font=T.sans, size=9)
        ty = p.text(f"Weight {_num(l.get('weight_g'))} g    Ct wt {_num(l.get('ct_wt'))}    "
                    f"Pcs {l['pcs'] if l.get('pcs') is not None else '—'}", 54, ty + 2, 360, font=T.sans, size=9)
        p.text(f"Metal {l.get('metal') or '—'}    Style {l.get('style') or '—'}", 54, ty + 2, 360, font=T.sans, size=9)

        bx = 54
        for box in ("Color", "Clarity", "Shape / Cut"):
            p.text(box.upper(), bx, y + 98, 110, font=T.sansBold, size=7.5, color=T.muted)
            p.rect(bx, y + 110, 110, 26, stroke=T.border, line_width=0.6)
            bx += 122
        if l.get("cert_no"):
            try:
                p.qr(l["cert_no"], A4W - 128, y + 18, 72)
                p.text(l["cert_no"], A4W - 140, y + 94, 96, font=T.sans, size=7, color=T.faint, align="center")
            except Exception:  # noqa: BLE001 - QR is a convenience only
                pass
        y += h + 12

    c.showPage()
    c.save()
    return buf.getvalue()


def render_invoice_pdf(invoice: dict, customer: dict, lab: dict, payments: list | None = None) -> bytes:
    buf, c, p = _new(str(invoice["number"]))
    y = _header(p, lab, "TAX INVOICE")

    ly = ry = y
    ly = _kv(p, 40, ly, "Invoice no", invoice["number"])
    ly = _kv(p, 40, ly, "Date", format_date(invoice.get("date")))
    ry = _kv(p, A4W / 2 + 10, ry, "Billed to", f"{customer['name']}\n{customer.get('address') or ''}")
    ry = _kv(p, A4W / 2 + 10, ry, "GSTIN", customer.get("gst"))
    y = max(ly, ry) + 6

    lines = [{**l, "amount": f"{float(l.get('amount') or 0):.2f}", "qty": l.get("qty", 1)} for l in (invoice.get("lines") or [])]
    y = _table(p, y, [
        {"key": "description", "label": "Description", "w": 300},
        {"key": "qty", "label": "Qty", "w": 50, "align": "right"},
        {"key": "rate", "label": "Rate", "w": 80, "align": "right"},
        {"key": "amount", "label": "Amount", "w": 85, "align": "right"},
    ], lines)

    # A billing period with enough certificate lines can push the table onto a later page,
    # right up to its edge - give the totals block a fresh page rather than crowd it in.
    if y > A4H - 90:
        c.showPage()
        y = 50

    taxes = [("IGST", invoice["igst"])] if float(invoice.get("igst") or 0) > 0 else [("CGST", invoice["cgst"]), ("SGST", invoice["sgst"])]
    disc = [("Discount", "-" + str(invoice["discount"]))] if float(invoice.get("discount") or 0) > 0 else []
    paid = float(invoice.get("paid") or 0)
    pay_rows = [("Paid", invoice["paid"]), ("Balance due", f"{float(invoice['total']) - paid:.2f}")] if paid > 0 else []
    for label, value in [("Subtotal", invoice["subtotal"]), *disc, *taxes, ("Total", invoice["total"]), *pay_rows]:
        bold = label in ("Total", "Balance due")
        font, size, color = (T.sansBold, 11, T.text) if bold else (T.sans, 9.5, T.muted)
        p.text(label, A4W - 260, y, 120, font=font, size=size, color=color, align="right")
        y = p.text(f"Rs. {float(value or 0):.2f}", A4W - 135, y, 95, font=font, size=size, color=color, align="right") + 4
    for pay in payments or []:
        y = p.text(f"Received Rs. {float(pay['amount']):.2f} by {pay['mode']} on {format_date(pay['paid_on'])}", 40, y + 2, 400,
                   font=T.sans, size=8.5, color=T.muted) + 2

    c.showPage()
    c.save()
    return buf.getvalue()
