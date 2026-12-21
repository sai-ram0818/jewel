"""The lab row, cached briefly (settings change rarely)."""
from __future__ import annotations

import time

from .. import db, filestore

_cache: dict | None = None
_cached_at = 0.0
TTL = 30.0


def get_lab(lab_id: int) -> dict | None:
    global _cache, _cached_at
    if _cache and _cache["id"] == lab_id and time.monotonic() - _cached_at < TTL:
        return _cache
    row = db.one("SELECT * FROM labs WHERE id = %s", [lab_id])
    if row:
        _cache, _cached_at = row, time.monotonic()
    return row


def invalidate_lab() -> None:
    global _cache
    _cache = None


def default_lab() -> dict | None:
    """The single lab used when nothing else identifies one (single-tenant install)."""
    return db.one("SELECT * FROM labs ORDER BY id LIMIT 1")


# ------------------------------------------------------- membership badge
# A body the lab belongs to, with that body's official logo, uploaded
# by an admin. It is shown as a membership, small and in the footer, never as the issuer.
BADGE_MIME = {"image/png": "png", "image/jpeg": "jpg"}  # formats reportlab can draw into the PDFs


def ensure_lab_columns() -> None:
    db.execute("""ALTER TABLE labs ADD COLUMN IF NOT EXISTS member_badge_key text;
                  ALTER TABLE labs ADD COLUMN IF NOT EXISTS member_badge_text text;
                  ALTER TABLE certificates ADD COLUMN IF NOT EXISTS qr_url text;
                  ALTER TABLE certificates ADD COLUMN IF NOT EXISTS item_code text;
                  ALTER TABLE certificates ADD COLUMN IF NOT EXISTS code_attributes jsonb NOT NULL DEFAULT '[]'::jsonb;
                  ALTER TABLE photos ADD COLUMN IF NOT EXISTS folder text NOT NULL DEFAULT '';
                  ALTER TABLE labs ADD COLUMN IF NOT EXISTS maintenance_due date;
                  ALTER TABLE certificates ADD COLUMN IF NOT EXISTS amount numeric(12,2);
                  ALTER TABLE document_lines ADD COLUMN IF NOT EXISTS amount numeric(12,2);
                  ALTER TABLE invoices ADD COLUMN IF NOT EXISTS discount numeric(12,2) NOT NULL DEFAULT 0;
                  ALTER TABLE invoices ADD COLUMN IF NOT EXISTS paid numeric(12,2) NOT NULL DEFAULT 0;
                  CREATE TABLE IF NOT EXISTS invoice_payments (
                    id         serial PRIMARY KEY,
                    invoice_id integer NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
                    lab_id     integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
                    amount     numeric(12,2) NOT NULL CHECK (amount > 0),
                    mode       text NOT NULL,
                    paid_on    date NOT NULL DEFAULT CURRENT_DATE,
                    note       text,
                    created_by integer REFERENCES users(id),
                    created_at timestamptz NOT NULL DEFAULT now()
                  );
                  CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice ON invoice_payments(invoice_id);
                  CREATE TABLE IF NOT EXISTS vendor_invoices (
                    id          serial PRIMARY KEY,
                    lab_id      integer NOT NULL REFERENCES labs(id) ON DELETE CASCADE,
                    number      text NOT NULL,
                    kind        text NOT NULL DEFAULT 'invoice' CHECK (kind IN ('invoice','maintenance')),
                    issued_on   date NOT NULL DEFAULT CURRENT_DATE,
                    description text,
                    amount      numeric(12,2) NOT NULL DEFAULT 0,
                    pdf_key     text,
                    created_at  timestamptz NOT NULL DEFAULT now(),
                    UNIQUE (lab_id, number)
                  )""")
    invalidate_lab()


def member_badge(lab: dict | None) -> dict | None:
    """{"text", "url", "key"} when the lab shows a membership badge, else None."""
    if not lab:
        return None
    key, text = lab.get("member_badge_key"), (lab.get("member_badge_text") or "").strip()
    if not key and not text:
        return None
    return {"text": text, "key": key, "url": f"/uploads/{key.split('/', 1)[1]}" if key else None}


def member_badge_image(lab: dict | None) -> bytes | None:
    b = member_badge(lab)
    found = filestore.get(b["key"]) if b and b["key"] else None
    return found[0] if found else None


def seed_saved_codes() -> None:  # noqa: C901
    """Give each lab the starting list of certificate codes once. A marker row stops it coming back
    after an admin edits or empties the list."""
    from ..lib.item_codes import DEFAULT_SAVED_CODES
    for lab in db.all_("SELECT id FROM labs"):
        if db.one("SELECT 1 FROM lookup_values WHERE lab_id = %s AND kind = 'saved_code_seeded'", [lab["id"]]):
            continue
        with db.tx() as conn:
            for i, code in enumerate(DEFAULT_SAVED_CODES, start=1):
                conn.execute("INSERT INTO lookup_values (lab_id, kind, value, sort_order) VALUES (%s,'saved_code',%s,%s) ON CONFLICT (lab_id, kind, value) DO NOTHING",
                             [lab["id"], code, i])
            conn.execute("INSERT INTO lookup_values (lab_id, kind, value, sort_order) VALUES (%s,'saved_code_seeded','1',0) ON CONFLICT (lab_id, kind, value) DO NOTHING", [lab["id"]])
