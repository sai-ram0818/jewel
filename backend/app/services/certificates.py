"""Certificate creation - shared by reception intake (section 6.5) and
"+ New certificate" (section 6.7). Always called inside a transaction."""
from __future__ import annotations

import json
from datetime import datetime, timezone

from psycopg import Connection

from ..lib.ids import alpax_code, cert_no, long_code, suffix_for


def _unique_alpax(conn: Connection, lab_id: int) -> str:
    for _ in range(25):
        code = alpax_code()
        if not conn.execute("SELECT 1 FROM certificates WHERE lab_id = %s AND alpax_code = %s", [lab_id, code]).fetchone():
            return code
    raise RuntimeError("Could not allocate a unique alpax code")


def _unique_cert_no(conn: Connection, lab_id: int, created_at=None) -> str:
    # Global (every lab): public lookup resolves cert_no without a lab. The 5 digit middle part counts up by one
    # across all new-format numbers 09J + 5 digits + YY (10 chars; older longer numbers are left alone), starting at
    # 10100; the lock stops two creations taking the same one.
    conn.execute("SELECT pg_advisory_xact_lock(90100)")
    row = conn.execute(
        r"""SELECT COALESCE(MAX(substring(cert_no FROM 4 FOR 5)::int), 10099) + 1 AS n
              FROM certificates WHERE cert_no ~ '^09J[0-9]{5}[0-9]{2}$'""").fetchone()
    n = row["n"] if isinstance(row, dict) else row[0]
    return cert_no(created_at, n)


def _unique_long_code(conn: Connection, lab: dict, serial_no: int, suffix: str, created_at) -> str:
    for _ in range(25):
        code = long_code(lab["lab_code"], serial_no, suffix, created_at)
        if not conn.execute("SELECT 1 FROM certificates WHERE lab_id = %s AND long_code = %s", [lab["id"], code]).fetchone():
            return code
    raise RuntimeError("Could not allocate a unique long code")


def create_certificate(conn: Connection, lab: dict, data: dict) -> dict:
    """Create one certificate. data["serial_no"] must already be reserved (see counters)."""
    created_at = data.get("created_at") or datetime.now(timezone.utc)
    serial_no = int(data.get("serial_no") or 0)
    if not serial_no:
        raise RuntimeError("create_certificate needs a reserved serial_no")
    report_type = data.get("report_type") or "JD"
    suffix = data.get("code_suffix") or suffix_for(lab, report_type)

    return conn.execute(
        """INSERT INTO certificates
             (lab_id, serial_no, cert_no, long_code, alpax_code, customer_id, document_id,
              document_line_id, report_type, status, description, weight_g, report_format,
              receipt_notes, builder_state, created_by, created_at, updated_at, item_code, code_attributes, color, amount)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,'not_finished',%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
           RETURNING *""",
        [
            lab["id"], serial_no, _unique_cert_no(conn, lab["id"], created_at),
            _unique_long_code(conn, lab, serial_no, suffix, created_at), _unique_alpax(conn, lab["id"]),
            data["customer_id"], data.get("document_id"), data.get("document_line_id"), report_type,
            data.get("description"), data.get("weight_g"),
            data.get("report_format") or lab.get("default_report_format") or "CC",
            json.dumps(data.get("receipt_notes") or {}), json.dumps(data.get("builder_state") or {}),
            data.get("created_by"), created_at, created_at,
            data.get("item_code"), json.dumps(data.get("code_attributes") or []), data.get("color"), data.get("amount"),
        ],
    ).fetchone()


def pick_report_format(customer: dict, lab: dict) -> str:
    """customer default -> last used -> lab default -> CC."""
    return (customer.get("default_report_format") or customer.get("last_report_format_used")
            or lab.get("default_report_format") or "CC")


def as_typed(text, numeric) -> str:
    """Weights are shown exactly as typed ("40.50" keeps its trailing zero), so the raw
    text wins over the numeric column (which arrives as its exact string, e.g. "40.500")."""
    if text is not None and text != "":
        return str(text)
    return "" if numeric is None else str(numeric)


def _plain(v):
    return v


def receipt_notes_for(document: dict, line: dict) -> dict:
    """The "Notes from Receipt" snapshot stored on the certificate (section 6.5)."""
    return {
        "report_type": line.get("report_type"),
        "report_number": int(document["number"]),
        "report_serial": str(line.get("serial")).zfill(2),
        "pcs": line.get("pcs"),
        "ctwt": as_typed(line.get("ct_text"), _plain(line.get("ct_wt"))),
        "metal": line.get("metal"),
        "report": line.get("report_type"),
        "weight": as_typed(line.get("weight_text"), _plain(line.get("weight_g"))),
        "description": line.get("description"),
        "style": line.get("style"),
    }


def builder_state_for(line: dict) -> dict:
    """Builder inputs pre-filled from the receipt line (section 8 prefill column)."""
    return {
        "metal": line.get("metal") or "",
        "item": line.get("description") or "",
        "polish": "",
        "weight_g": as_typed(line.get("weight_text"), _plain(line.get("weight_g"))),
        "pcs": line.get("pcs") if line.get("pcs") is not None else "",
        "stone": "",
        "gem_count": "",
        "colored_count": "",
        "ct_wt": as_typed(line.get("ct_text"), _plain(line.get("ct_wt"))),
    }
