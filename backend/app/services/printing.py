"""Sheet settings, print-job log and the A4 sheet PDF (fronts, backs, test sheet)."""
from __future__ import annotations

import io
import json

from reportlab.pdfgen.canvas import Canvas

from .. import db
from ..pdf.card import CH, CW, MM, draw_card_back, draw_card_front

A4_W, A4_H = 210 * MM, 297 * MM

DEFAULTS = {
    "cols": 2, "rows": 4,
    # 2 x 4 cards of 85.6 x 54 mm, placed from the crop marks of the card stock ("IGI Front.pdf"):
    # the stock's cards are 86 x 54 mm at x = 12.5 / 111.5 mm and y = 15 / 86 / 157 / 228 mm, so the
    # 85.6 mm card is centred in its slot (+0.2 mm), 99 mm between columns and 71 mm between rows.
    "left_mm": 12.7, "top_mm": 15.0,
    "gap_x_mm": 13.4, "gap_y_mm": 17.0,
    "offset_x_mm": 0.0, "offset_y_mm": 0.0,    # printer alignment, applied to every card
    "back_offset_x_mm": 0.0, "back_offset_y_mm": 0.0,
    "preprinted_stock": True,
    "flip": "long",                            # long | short edge
    "back_text": "",
}
LIMITS = {"cols": (1, 2), "rows": (1, 5)}


def ensure_tables() -> None:
    db.execute("""
        CREATE TABLE IF NOT EXISTS print_settings (
          lab_id integer PRIMARY KEY REFERENCES labs(id) ON DELETE CASCADE,
          data jsonb NOT NULL DEFAULT '{}'::jsonb,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS print_jobs (
          id bigserial PRIMARY KEY,
          lab_id integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
          user_id integer REFERENCES users(id),
          created_at timestamptz NOT NULL DEFAULT now(),
          codes text NOT NULL,
          side text NOT NULL,
          copies integer NOT NULL DEFAULT 1,
          method text NOT NULL,
          printer text,
          status text NOT NULL DEFAULT 'sent to printer'
        );
        CREATE INDEX IF NOT EXISTS idx_print_jobs_lab ON print_jobs(lab_id, created_at DESC);""")


def get_settings(lab_id: int) -> dict:
    row = db.one("SELECT data FROM print_settings WHERE lab_id = %s", [lab_id])
    data = (row and row["data"]) or {}
    return {**DEFAULTS, **{k: v for k, v in data.items() if k in DEFAULTS}}


def clean_settings(raw: dict) -> dict:
    out: dict = {}
    for k, default in DEFAULTS.items():
        if k not in raw:
            continue
        v = raw[k]
        if isinstance(default, bool):
            out[k] = bool(v)
        elif k == "flip":
            out[k] = "short" if v == "short" else "long"
        elif k == "back_text":
            out[k] = str(v or "")[:1500]
        elif k in LIMITS:
            lo, hi = LIMITS[k]
            out[k] = max(lo, min(hi, int(float(v))))
        else:
            out[k] = max(-50.0, min(300.0, float(v)))  # mm
    return out


def save_settings(lab_id: int, raw: dict) -> dict:
    merged = {**get_settings(lab_id), **clean_settings(raw)}
    db.execute("""INSERT INTO print_settings (lab_id, data) VALUES (%s, %s)
                  ON CONFLICT (lab_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()""",
               [lab_id, json.dumps(merged)])
    return merged


def log_job(lab_id: int, user_id, codes: str, side: str, copies: int, method: str, printer: str | None = None) -> None:
    db.execute("INSERT INTO print_jobs (lab_id, user_id, codes, side, copies, method, printer) VALUES (%s,%s,%s,%s,%s,%s,%s)",
               [lab_id, user_id, codes[:2000], side, max(1, copies), method, printer])


def per_sheet(st: dict) -> int:
    return st["cols"] * st["rows"]


def _slot_xy(st: dict, col: int, row: int, back: bool) -> tuple[float, float]:
    """Top-left of a cell in points. Backs mirror the columns (long-edge flip) or rows (short-edge)
    so each back lands behind its own front."""
    if back:
        if st["flip"] == "long":
            col = st["cols"] - 1 - col
        else:
            row = st["rows"] - 1 - row
    ox = st["offset_x_mm"] + (st["back_offset_x_mm"] if back else 0)
    oy = st["offset_y_mm"] + (st["back_offset_y_mm"] if back else 0)
    x = (st["left_mm"] + ox) * MM + col * (CW + st["gap_x_mm"] * MM)
    y = (st["top_mm"] + oy) * MM + row * (CH + st["gap_y_mm"] * MM)
    return x, y


def render_sheets(slots: list, st: dict, side: str, lab: dict, url_for, test: bool = False) -> bytes:
    """slots: list of (cert, photo, back_flag) or None for an empty position.
    side: "front" | "back". One A4 page per `cols*rows` positions."""
    buf = io.BytesIO()
    c = Canvas(buf, pagesize=(A4_W, A4_H))
    c.setTitle("Certificate cards")
    n = per_sheet(st)
    pages = max(1, -(-len(slots) // n)) if not test else 1
    back = side == "back"
    for pg in range(pages):
        for i in range(n):
            col, row = i % st["cols"], i // st["cols"]
            x, y = _slot_xy(st, col, row, back)
            if test:
                c.setStrokeColorRGB(0.2, 0.2, 0.2)
                c.setLineWidth(0.4)
                c.rect(x, A4_H - y - CH, CW, CH)
                cx, cy = x + CW / 2, A4_H - y - CH / 2
                c.line(cx - 8, cy, cx + 8, cy)
                c.line(cx, cy - 8, cx, cy + 8)
                c.setFont("Helvetica", 6)
                c.drawString(x + 4, A4_H - y - 9, f"{col + 1},{row + 1}")
                continue
            idx = pg * n + i
            slot = slots[idx] if idx < len(slots) else None
            if not slot:
                continue
            cert, photo, only_back = slot
            if back:
                draw_card_back(c, x, y, st.get("back_text") or None, page_h=A4_H)
            elif not only_back:
                draw_card_front(c, x, y, cert, lab, photo, url_for(cert), "print", st["preprinted_stock"], page_h=A4_H)
        c.showPage()
    c.save()
    return buf.getvalue()
