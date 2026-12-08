"""One certificate per store reception item (rc_items.cert_id).

Each line of a reception document gets its own certificate, carrying the line's
receipt data (report type, document number, serial, pcs, ct wt, metal, weight,
description) into "Notes from Receipt" and the Description Builder, exactly as
lab intake does. Store and lab tables share one Postgres database, so the whole
link is written in one transaction under a per-document advisory lock."""
from __future__ import annotations

import json

from .. import db
from ..lib.ids import customer_code
from ..lib.util import normalize_lab_phone
from .certificates import create_certificate, pick_report_format
from .counters import next_counter_block
from .labs import default_lab

# Store report codes -> the certificate report types (JD, GS, LD, RD). The store code
# itself is kept in the receipt notes.
REPORT_MAP = {"JD": "JD", "LG": "JD", "LD": "LD", "LL": "LD", "UD": "LD", "GS": "GS", "RD": "RD"}
LOCK_NS = 7101


def ensure_columns() -> None:
    db.execute("""ALTER TABLE rc_items ADD COLUMN IF NOT EXISTS cert_id integer;
                  ALTER TABLE customers ADD COLUMN IF NOT EXISTS store_customer_id integer""")


def _num(v) -> str:
    if v is None or v == "":
        return ""
    f = float(v)
    return str(int(f)) if f.is_integer() else repr(round(f, 3))


def _notes(doc: dict, it: dict) -> dict:
    report = it.get("report") or "JD"
    return {
        "report_type": report,
        "report_number": doc["doc_no"],
        "report_serial": str((it.get("position") or 0) + 1).zfill(2),
        "pcs": it.get("qty"),
        "ctwt": _num(it.get("ct_weight")),
        "metal": it.get("metal"),
        "report": report,
        "weight": _num(it.get("weight_g")),
        "description": it.get("name"),
        "style": it.get("style"),
    }


def _builder(it: dict) -> dict:
    return {
        "metal": it.get("metal") or "", "item": it.get("name") or "", "polish": "",
        "weight_g": _num(it.get("weight_g")), "pcs": it.get("qty") if it.get("qty") is not None else "",
        "stone": "", "gem_count": "", "colored_count": "", "ct_wt": _num(it.get("ct_weight")),
    }


def _lab_customer(conn, lab: dict, rc_customer_id: int) -> dict:
    """The lab customer for a store reception customer: linked before, same phone, or new."""
    found = conn.execute("SELECT * FROM customers WHERE lab_id = %s AND store_customer_id = %s AND deleted_at IS NULL",
                         [lab["id"], rc_customer_id]).fetchone()
    if found:
        return found
    rc = conn.execute("SELECT * FROM rc_customers WHERE id = %s", [rc_customer_id]).fetchone()
    try:
        phone = normalize_lab_phone(rc.get("phone"), allow_foreign=True)
    except Exception:  # noqa: BLE001 - walk-in with no usable phone
        phone = f"RC{rc_customer_id}"
    found = conn.execute("SELECT * FROM customers WHERE lab_id = %s AND phone = %s AND deleted_at IS NULL",
                         [lab["id"], phone]).fetchone()
    if found:
        if not found.get("store_customer_id"):
            conn.execute("UPDATE customers SET store_customer_id = %s WHERE id = %s", [rc_customer_id, found["id"]])
        return found
    row = conn.execute(
        """INSERT INTO customers (lab_id, phone, name, address, store_customer_id)
           VALUES (%s,%s,%s,%s,%s) RETURNING *""",
        [lab["id"], phone, rc.get("name") or phone, rc.get("address"), rc_customer_id],
    ).fetchone()
    return conn.execute("UPDATE customers SET code = %s WHERE id = %s RETURNING *",
                        [customer_code(lab["lab_code"], row["id"]), row["id"]]).fetchone()


def ensure_item_certificates(doc_id: int) -> None:
    """Create the missing certificates of a document's items, and refresh the receipt
    data of linked certificates that are not finished yet. Safe to call repeatedly."""
    lab = default_lab()
    if not lab:
        return
    missing = db.one("SELECT count(*) AS n FROM rc_items WHERE document_id = %s AND cert_id IS NULL", [doc_id])["n"]
    # Serials are reserved before the transaction (see counters); an unused one leaves a gap.
    serials = next_counter_block(lab["id"], "certificate_serial", int(missing)) if missing else []

    with db.tx() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(%s, %s)", [LOCK_NS, doc_id])
        doc = conn.execute("SELECT * FROM rc_documents WHERE id = %s", [doc_id]).fetchone()
        if not doc:
            return
        items = conn.execute("SELECT * FROM rc_items WHERE document_id = %s ORDER BY position, id", [doc_id]).fetchall()
        customer = None
        for it in items:
            notes = _notes(doc, it)
            report_type = REPORT_MAP.get((it.get("report") or "JD").upper(), "JD")
            if it.get("cert_id"):
                # Keep the receipt snapshot in step while the certificate is still being worked on;
                # the builder/description only while nobody has saved the certificate yet.
                conn.execute(
                    """UPDATE certificates SET receipt_notes = %s, weight_g = %s, report_type = %s,
                              builder_state = CASE WHEN updated_at = created_at THEN %s::jsonb ELSE builder_state END,
                              description   = CASE WHEN updated_at = created_at THEN %s ELSE description END
                        WHERE id = %s AND status = 'not_finished' AND deleted_at IS NULL""",
                    [json.dumps(notes), it.get("weight_g"), report_type, json.dumps(_builder(it)), it.get("name"), it["cert_id"]],
                )
                continue
            if not serials:
                continue  # another request filled these in meanwhile
            if customer is None:
                customer = _lab_customer(conn, lab, doc["customer_id"])
            cert = create_certificate(conn, lab, {
                "serial_no": serials.pop(0), "customer_id": customer["id"], "report_type": report_type,
                "description": it.get("name"), "weight_g": it.get("weight_g"),
                "report_format": pick_report_format(customer, lab),
                "receipt_notes": notes, "builder_state": _builder(it),
            })
            conn.execute("UPDATE rc_items SET cert_id = %s WHERE id = %s", [cert["id"], it["id"]])


def retire_unlinked(cert_ids: set[int]) -> None:
    """Certificates whose reception line was removed: drop them unless already finished."""
    if cert_ids:
        db.execute("""UPDATE certificates SET deleted_at = now()
                       WHERE id = ANY(%s) AND status = 'not_finished' AND deleted_at IS NULL""", [list(cert_ids)])


def certificate_info(cert_ids: list[int]) -> dict[int, dict]:
    ids = [i for i in cert_ids if i]
    if not ids:
        return {}
    rows = db.all_("SELECT id, cert_no, serial_no, status FROM certificates WHERE id = ANY(%s) AND deleted_at IS NULL", [ids])
    return {r["id"]: r for r in rows}
