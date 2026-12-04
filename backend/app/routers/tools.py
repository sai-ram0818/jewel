"""Scan, diamond weight estimator, and reports (10)."""
from __future__ import annotations

import csv
import io

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from .. import db
from ..deps import body, require_auth
from ..errors import bad_request, not_found
from ..lib.dates import format_date, ist_to_utc
from ..lib.util import num_or_null, s

router = APIRouter(prefix="/api")


@router.get("/scan/{code}")
def scan(code: str, user: dict = Depends(require_auth)):
    code = s(code)
    cert = db.one(
        """SELECT id, cert_no FROM certificates
            WHERE lab_id = %(l)s AND deleted_at IS NULL
              AND (upper(cert_no) = upper(%(c)s) OR upper(long_code) = upper(%(c)s) OR upper(alpax_code) = upper(%(c)s)
                   OR (%(c)s ~ '^[0-9]+$' AND serial_no::text = %(c)s))
            LIMIT 1""", {"l": user["lab_id"], "c": code},
    )
    if cert:
        return {"kind": "certificate", "id": cert["id"], "cert_no": cert["cert_no"]}
    if code.isdigit():
        doc = db.one("SELECT id, number FROM documents WHERE lab_id = %s AND number = %s AND deleted_at IS NULL",
                     [user["lab_id"], int(code)])
        if doc:
            return {"kind": "document", "id": doc["id"], "number": int(doc["number"])}
    raise not_found("Nothing matches that code")


# Standard trade formulas: carats = L x W x depth x factor (mm).
FACTORS = {
    "round": 0.0061, "oval": 0.0062, "pear": 0.00615, "marquise": 0.00565, "heart": 0.0059,
    "emerald": 0.0080, "princess": 0.0080, "radiant": 0.0081, "cushion": 0.00815, "asscher": 0.0080,
    "baguette": 0.00915, "trilliant": 0.0057,
}


@router.post("/tools/diamond-weight")
def diamond_weight(b: dict = Depends(body), user: dict = Depends(require_auth)):
    shape = s(b.get("shape")).lower() or "round"
    factor = FACTORS.get(shape)
    if not factor:
        raise bad_request(f"Unknown shape. Use one of: {', '.join(FACTORS)}")
    L = num_or_null(b.get("length_mm")) or 0
    W = num_or_null(b.get("width_mm")) or L
    D = num_or_null(b.get("depth_mm")) or 0
    if not (L > 0) or not (D > 0):
        raise bad_request("Length and depth in millimetres are required")
    base = ((L + W) / 2) ** 2 if shape == "round" else L * W
    carats = base * D * factor
    return {"shape": shape, "length_mm": L, "width_mm": W, "depth_mm": D, "factor": factor,
            "carats": round(carats, 3), "carats_display": f"{round(carats, 2):.2f} Carats"}


GROUPS = {
    "day": ("to_char(COALESCE(c.finished_at, c.created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')", "date"),
    "customer": ("cu.name", "customer"),
    "type": ("c.report_type", "report_type"),
    "user": ("COALESCE(u.display_name, 'Unassigned')", "user"),
}


@router.get("/reports/certificates")
def report(request: Request, user: dict = Depends(require_auth)):
    qp = request.query_params
    frm = ist_to_utc(qp.get("from"), None, False)
    to = ist_to_utc(qp.get("to"), None, True)
    group_by = s(qp.get("group_by")) or "day"
    if group_by not in GROUPS:
        raise bad_request("group_by must be day, customer, type or user")
    sql, label = GROUPS[group_by]
    params: list = [user["lab_id"]]
    where = ["c.lab_id = %s", "c.deleted_at IS NULL"]
    if frm:
        params.append(frm)
        where.append("COALESCE(c.finished_at, c.created_at) >= %s")
    if to:
        params.append(to)
        where.append("COALESCE(c.finished_at, c.created_at) <= %s")
    if s(qp.get("status")):
        params.append(s(qp.get("status")))
        where.append("c.status = %s")
    rows = db.all_(
        f"""SELECT {sql} AS key, count(*) AS certificates, COALESCE(sum(c.weight_g), 0) AS total_weight_g
              FROM certificates c
              JOIN customers cu ON cu.id = c.customer_id
              LEFT JOIN users u ON u.id = COALESCE(c.finished_by, c.created_by)
             WHERE {' AND '.join(where)}
             GROUP BY 1 ORDER BY 1""", params,
    )
    items = [{label: r["key"], "certificates": int(r["certificates"]), "total_weight_g": float(r["total_weight_g"])} for r in rows]
    if s(qp.get("format")) == "csv":
        buf = io.StringIO()
        w = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\n")
        head = [label, "certificates", "total_weight_g"]
        buf.write(",".join(head) + "\n")
        for i in items:
            w.writerow([i[h] for h in head])
        return Response(buf.getvalue().rstrip("\n"), media_type="text/csv; charset=utf-8",
                        headers={"Content-Disposition": f'attachment; filename="certificates-{group_by}.csv"'})
    return {
        "group_by": group_by, "from": format_date(frm) if frm else None, "to": format_date(to) if to else None,
        "items": items,
        "totals": {"certificates": sum(i["certificates"] for i in items),
                   "total_weight_g": round(sum(i["total_weight_g"] for i in items), 3)},
    }
