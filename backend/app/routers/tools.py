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
from ..lib.estimator import estimate_carats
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


@router.post("/tools/diamond-weight")
def diamond_weight(b: dict = Depends(body), user: dict = Depends(require_auth)):
    shape = s(b.get("shape")).lower() or "round"
    # "diameter_mm" is the round-stone name for length.
    return estimate_carats(shape, num_or_null(b.get("diameter_mm")) or num_or_null(b.get("length_mm")),
                           num_or_null(b.get("width_mm")), num_or_null(b.get("depth_mm")),
                           num_or_null(b.get("girdle_mm")), num_or_null(b.get("correction_pct")))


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


@router.get("/reports/summary")
def report_summary(user: dict = Depends(require_auth)):
    """Certificates per year -> month, per type, and the top customers (all time, not deleted)."""
    lab = user["lab_id"]
    when = "COALESCE(c.finished_at, c.created_at) AT TIME ZONE 'Asia/Kolkata'"
    months = db.all_(
        f"""SELECT extract(year FROM {when})::int AS y, extract(month FROM {when})::int AS m, count(*) AS n
              FROM certificates c WHERE c.lab_id = %s AND c.deleted_at IS NULL GROUP BY 1, 2 ORDER BY 1 DESC, 2 DESC""", [lab])
    years: dict[int, dict] = {}
    for r in months:
        y = years.setdefault(r["y"], {"year": r["y"], "total": 0, "months": []})
        y["total"] += int(r["n"])
        y["months"].append({"month": r["m"], "total": int(r["n"])})
    types = db.all_(
        """SELECT report_type, count(*) AS n FROM certificates WHERE lab_id = %s AND deleted_at IS NULL
            GROUP BY 1 ORDER BY 2 DESC""", [lab])
    top = db.all_(
        """SELECT cu.id, cu.name, count(*) AS n FROM certificates c JOIN customers cu ON cu.id = c.customer_id
            WHERE c.lab_id = %s AND c.deleted_at IS NULL GROUP BY cu.id, cu.name ORDER BY n DESC, cu.name LIMIT 10""", [lab])
    bill = db.one(
        """SELECT COALESCE(sum(total), 0) AS billed, COALESCE(sum(paid), 0) AS collected, count(*) AS n
             FROM invoices WHERE lab_id = %s AND status <> 'cancelled'""", [lab])
    by_mode = db.all_(
        """SELECT mode, COALESCE(sum(amount), 0) AS total FROM invoice_payments WHERE lab_id = %s GROUP BY mode ORDER BY 2 DESC""", [lab])
    return {
        "billing": {"invoices": int(bill["n"]), "billed": bill["billed"], "collected": bill["collected"],
                    "outstanding": f"{float(bill['billed']) - float(bill['collected']):.2f}",
                    "by_mode": [{"mode": r["mode"], "total": r["total"]} for r in by_mode]},
        "years": list(years.values()),
        "types": [{"report_type": r["report_type"], "total": int(r["n"])} for r in types],
        "top_customers": [{"id": r["id"], "name": r["name"], "total": int(r["n"])} for r in top],
    }
