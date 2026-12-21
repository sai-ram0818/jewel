"""Administration: storage, clean-up, instance info and a data copy. Admin role only.

Clean-up never touches photos or certificates that are in use:
  * photos: only unassigned inbox photos (by age), photos already deleted by staff, and photos
    of certificates that were deleted. A live certificate's photo is never removed here.
  * certificates: the oldest ones (at least 12 months old, 100 at a time) are soft-deleted, the
    same way the Delete button does it, so they can be restored from the database.
Every action is previewed first and written to the audit log."""
from __future__ import annotations

import csv
import io
import platform
import sys
import zipfile
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response

from .. import db, filestore
from ..config import DATABASE_URL, PROD, PUBLIC_BASE_URL, STORAGE_LIMIT_MB, TZ_IST
from ..deps import audit, body, require_admin
from ..errors import bad_request
from ..lib.cleanup import MIN_CERT_AGE_MONTHS, cert_count, inbox_window, months_ago, parse_keep
from ..lib.util import s, truthy

router = APIRouter(prefix="/api/admin")


def _mb(n) -> float:
    return round(int(n or 0) / 1024 / 1024, 2)


# ------------------------------------------------------------------ storage
TABLE_LABELS = {
    "certificates": "Certificates", "customers": "Customers", "documents": "Reception documents", "document_lines": "Document lines",
    "photos": "Photo records", "stored_files": "Stored files (photos, PDFs)", "invoices": "Invoices", "invoice_payments": "Payments",
    "vendor_invoices": "Software invoices", "audit_log": "Audit log", "sessions": "Lab sign-ins", "store_sessions": "Store sign-ins",
    "login_events": "Sign-in activity", "users": "Lab users", "admins": "Store admins", "uploads": "Store photo library",
    "showcase": "Showcase items", "rc_items": "Store reception items", "rc_documents": "Store reception documents",
    "rc_customers": "Store customers", "lookup_values": "Reference lists", "counters": "Number counters",
}
FILE_KINDS = (("lab/", "Certificate photos"), ("uploads/", "Store photos and badge"), ("vendor/", "Software invoice PDFs"))


def _classify(lab: int) -> dict:
    """What is stored, grouped: files by kind, records by table, and work done per user."""
    files = {label: {"files": 0, "bytes": 0} for _, label in FILE_KINDS}
    files["Other"] = {"files": 0, "bytes": 0}
    for r in db.all_("SELECT split_part(key, '/', 1) || '/' AS p, count(*) AS n, COALESCE(sum(size), 0) AS b FROM stored_files GROUP BY 1"):
        label = next((lbl for pre, lbl in FILE_KINDS if r["p"] == pre), "Other")
        files[label]["files"] += int(r["n"])
        files[label]["bytes"] += int(r["b"])
    tables = db.all_(
        """SELECT relname AS name, pg_total_relation_size(relid) AS bytes, n_live_tup AS rows
             FROM pg_stat_user_tables ORDER BY 2 DESC LIMIT 14""")
    users = db.all_(
        """SELECT u.id, u.display_name AS name, u.role,
                  (SELECT count(*) FROM certificates c WHERE c.created_by = u.id AND c.deleted_at IS NULL) AS certificates,
                  (SELECT count(*) FROM documents d WHERE d.created_by = u.id AND d.deleted_at IS NULL) AS documents,
                  (SELECT count(*) FROM photos p WHERE p.created_by = u.id AND p.deleted_at IS NULL) AS photos
             FROM users u WHERE u.lab_id = %s AND u.is_active ORDER BY u.id""", [lab])
    return {
        "files": [{"kind": k, "files": v["files"], "mb": _mb(v["bytes"])} for k, v in files.items() if v["files"]],
        "tables": [{"table": TABLE_LABELS.get(r["name"], r["name"].replace("_", " ")), "rows": int(r["rows"] or 0), "mb": _mb(r["bytes"])} for r in tables],
        "users": [{"id": u["id"], "name": u["name"], "role": u["role"], "certificates": int(u["certificates"]),
                   "documents": int(u["documents"]), "photos": int(u["photos"])} for u in users],
    }


@router.get("/storage")
def storage(user: dict = Depends(require_admin)):
    lab = user["lab_id"]
    files = db.one(
        """SELECT COALESCE(sum(size) FILTER (WHERE key LIKE 'lab/%%'), 0) AS lab_bytes,
                  COALESCE(sum(size) FILTER (WHERE key LIKE 'uploads/%%'), 0) AS store_bytes,
                  COALESCE(sum(size), 0) AS all_bytes, count(*) AS n FROM stored_files""")
    photos = db.one(
        """SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS live,
                  count(*) FILTER (WHERE deleted_at IS NULL AND certificate_id IS NULL) AS inbox,
                  count(*) FILTER (WHERE deleted_at IS NOT NULL) AS deleted
             FROM photos WHERE lab_id = %s""", [lab])
    db_bytes = db.one("SELECT pg_database_size(current_database()) AS b")["b"]
    certs = db.one("SELECT count(*) AS n FROM certificates WHERE lab_id = %s AND deleted_at IS NULL", [lab])["n"]
    limit = STORAGE_LIMIT_MB * 1024 * 1024
    return {
        "database_mb": _mb(db_bytes), "files_mb": _mb(files["all_bytes"]), "certificate_photos_mb": _mb(files["lab_bytes"]),
        "store_photos_mb": _mb(files["store_bytes"]), "file_count": int(files["n"]), "limit_mb": STORAGE_LIMIT_MB,
        "used_pct": round(int(db_bytes) / limit * 100, 1) if limit else None,
        "photos": {k: int(v) for k, v in photos.items()}, "certificates": int(certs),
        "breakdown": _classify(lab),
    }


# --------------------------------------------------------- photo clean-up
def _photo_targets(lab: int, keep: str, deleted: bool, deleted_certs: bool) -> list[dict]:
    size = """COALESCE((SELECT size FROM stored_files WHERE key = 'lab/' || p.storage_key), 0)
            + COALESCE((SELECT size FROM stored_files WHERE key = 'lab/' || p.thumb_key), 0)"""
    still_stored = """(EXISTS (SELECT 1 FROM stored_files WHERE key = 'lab/' || p.storage_key)
                    OR EXISTS (SELECT 1 FROM stored_files WHERE key = 'lab/' || p.thumb_key))"""
    out: dict[int, dict] = {}

    def add(rows, why):
        for r in rows:
            out.setdefault(r["id"], {**r, "why": why})

    now = datetime.now(timezone.utc)
    oldest = db.one("SELECT min(created_at) AS t FROM photos WHERE lab_id = %s AND deleted_at IS NULL AND certificate_id IS NULL", [lab])
    oldest_dt = datetime.fromisoformat(oldest["t"].replace("Z", "+00:00")) if oldest and oldest["t"] else None
    win = inbox_window(keep, now, oldest_dt)
    if win:
        add(db.all_(
            f"""SELECT p.id, p.storage_key, p.thumb_key, {size} AS bytes FROM photos p
                 WHERE p.lab_id = %s AND p.deleted_at IS NULL AND p.certificate_id IS NULL
                   AND p.created_at >= %s AND p.created_at < %s""", [lab, win[0], win[1]]), "inbox")
    if deleted:
        add(db.all_(
            f"""SELECT p.id, p.storage_key, p.thumb_key, {size} AS bytes FROM photos p
                 WHERE p.lab_id = %s AND p.deleted_at IS NOT NULL AND {still_stored}""", [lab]), "deleted")
    if deleted_certs:
        add(db.all_(
            f"""SELECT p.id, p.storage_key, p.thumb_key, {size} AS bytes FROM photos p
                  JOIN certificates c ON c.id = p.certificate_id
                 WHERE p.lab_id = %s AND p.deleted_at IS NULL AND c.deleted_at IS NOT NULL""", [lab]), "deleted_certificate")
    return list(out.values())


def _photo_args(src: dict) -> tuple[str, bool, bool]:
    return parse_keep(src.get("inbox")), truthy(src.get("deleted")), truthy(src.get("deleted_certs"))


def _summary(rows: list[dict]) -> dict:
    by: dict[str, dict] = {}
    for r in rows:
        g = by.setdefault(r["why"], {"photos": 0, "mb": 0})
        g["photos"] += 1
        g["mb"] += int(r["bytes"] or 0)
    for g in by.values():
        g["mb"] = _mb(g["mb"])
    return {"photos": len(rows), "mb": _mb(sum(int(r["bytes"] or 0) for r in rows)), "by": by}


@router.get("/cleanup/photos")
def look_photos(request: Request, user: dict = Depends(require_admin)):
    """Preview only: what the three photo checks would remove. Changes nothing."""
    return _summary(_photo_targets(user["lab_id"], *_photo_args(request.query_params)))


@router.post("/cleanup/photos")
def delete_photos(b: dict = Depends(body), user: dict = Depends(require_admin)):
    rows = _photo_targets(user["lab_id"], *_photo_args(b))
    if not rows:
        return {"removed": 0, "mb": 0}
    for r in rows:
        for key in (r["storage_key"], r["thumb_key"]):
            if key:
                filestore.delete(f"lab/{key}")
    ids = [r["id"] for r in rows]
    db.execute("UPDATE photos SET deleted_at = COALESCE(deleted_at, now()) WHERE id = ANY(%s)", [ids])
    db.execute("UPDATE certificates SET primary_photo_id = NULL WHERE primary_photo_id = ANY(%s)", [ids])
    out = _summary(rows)
    audit(user, "lab", user["lab_id"], "cleanup_photos", {"photos": len(ids), "mb": out["mb"], "by": out["by"]})
    return {"removed": len(ids), "mb": out["mb"]}


# ----------------------------------------------------- certificate clean-up
def _oldest_certs(lab: int, n: int) -> list[dict]:
    cutoff = months_ago(datetime.now(timezone.utc), MIN_CERT_AGE_MONTHS)
    return db.all_(
        """SELECT id, cert_no, serial_no, created_at FROM certificates
            WHERE lab_id = %s AND deleted_at IS NULL AND created_at < %s
            ORDER BY created_at, id LIMIT %s""", [lab, cutoff, n])


@router.get("/cleanup/certificates")
def look_certificates(request: Request, user: dict = Depends(require_admin)):
    rows = _oldest_certs(user["lab_id"], cert_count(request.query_params.get("count") or 10))
    return {"count": len(rows), "min_age_months": MIN_CERT_AGE_MONTHS,
            "first": rows[0]["cert_no"] if rows else None, "last": rows[-1]["cert_no"] if rows else None,
            "oldest_date": rows[0]["created_at"] if rows else None, "newest_date": rows[-1]["created_at"] if rows else None}


@router.post("/cleanup/certificates")
def delete_certificates(b: dict = Depends(body), user: dict = Depends(require_admin)):
    if s(b.get("confirm")).upper() != "DELETE":
        raise bad_request('Type DELETE to confirm')
    rows = _oldest_certs(user["lab_id"], cert_count(b.get("count")))
    if not rows:
        return {"removed": 0}
    db.execute("UPDATE certificates SET deleted_at = now(), updated_at = now() WHERE id = ANY(%s)", [[r["id"] for r in rows]])
    audit(user, "lab", user["lab_id"], "cleanup_certificates",
          {"count": len(rows), "first": rows[0]["cert_no"], "last": rows[-1]["cert_no"]})
    return {"removed": len(rows)}


# ------------------------------------------------------------ instance info
@router.get("/instance")
def instance(user: dict = Depends(require_admin)):
    tables = {}
    for t in ("certificates", "customers", "documents", "photos", "users", "audit_log"):
        tables[t] = int(db.one(f"SELECT count(*) AS n FROM {t}")["n"])
    ver = db.one("SELECT version() AS v, now() AS t")
    return {
        "environment": "production" if PROD else "development", "public_url": PUBLIC_BASE_URL, "timezone": TZ_IST,
        "database": (ver["v"] or "").split(" on ")[0], "database_configured": bool(DATABASE_URL),
        "python": sys.version.split()[0], "platform": platform.system(), "server_time": ver["t"], "rows": tables,
    }


# ------------------------------------------------------------- data copy
def _safe(v):
    """Stop spreadsheet programs running a cell that starts like a formula."""
    if isinstance(v, str) and v[:1] in ("=", "+", "@", "\t", "\r") or (isinstance(v, str) and v[:1] == "-" and v[1:2] and not v[1:2].isdigit()):
        return "'" + v
    return v


def _csv(rows: list[dict]) -> str:
    buf = io.StringIO()
    if not rows:
        return ""
    w = csv.writer(buf, quoting=csv.QUOTE_ALL, lineterminator="\n")
    cols = list(rows[0].keys())
    w.writerow(cols)
    for r in rows:
        w.writerow([_safe(r[c]) if not isinstance(r[c], (dict, list)) else _safe(str(r[c])) for c in cols])
    return buf.getvalue()


@router.get("/export.zip")
def export_zip(user: dict = Depends(require_admin)):
    """A copy of the lab's records as CSV files in one zip. Photos are not included."""
    lab = user["lab_id"]
    sets = {
        "customers.csv": ("SELECT * FROM customers WHERE lab_id = %s ORDER BY id", [lab]),
        "certificates.csv": ("SELECT * FROM certificates WHERE lab_id = %s ORDER BY id", [lab]),
        "documents.csv": ("SELECT * FROM documents WHERE lab_id = %s ORDER BY id", [lab]),
        "document_lines.csv": ("""SELECT l.* FROM document_lines l JOIN documents d ON d.id = l.document_id
                                   WHERE d.lab_id = %s ORDER BY l.id""", [lab]),
    }
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for name, (sql, params) in sets.items():
            z.writestr(name, _csv(db.all_(sql, params)))
    audit(user, "lab", lab, "export_data")
    stamp = datetime.now(timezone.utc).strftime("%Y%m%d")
    return Response(out.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="lab-data-{stamp}.zip"'})
