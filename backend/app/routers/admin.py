"""Administration (10): users, lab settings, lookup lists, comment templates,
and a read-only audit trail. Admin role only."""
from __future__ import annotations

import base64
import json
import re
import secrets

from fastapi import APIRouter, Depends, Request

from .. import db, filestore
from ..deps import audit, body, require_admin
from ..errors import bad_request, conflict, not_found
from ..lib.util import nil_if_empty, num_or_null, pagination, s, truthy
from ..security import hash_lab_password
from ..services.labs import BADGE_MIME, invalidate_lab

router = APIRouter(prefix="/api/admin")
ROLES = ("admin", "staff", "grader")
USER_COLS = "id, username, display_name, role, is_active"


@router.get("/users")
def users(user: dict = Depends(require_admin)):
    return {"items": db.all_(f"SELECT {USER_COLS}, created_at FROM users WHERE lab_id = %s ORDER BY id", [user["lab_id"]])}


@router.post("/users", status_code=201)
def create_user(b: dict = Depends(body), user: dict = Depends(require_admin)):
    username, password, role = s(b.get("username")).lower(), s(b.get("password")), s(b.get("role")) or "staff"
    if not username:
        raise bad_request("Username is required")
    if len(password) < 8:
        raise bad_request("Password must be at least 8 characters")
    if role not in ROLES:
        raise bad_request("Role must be admin, staff or grader")
    if db.one("SELECT id FROM users WHERE lab_id = %s AND username = %s", [user["lab_id"], username]):
        raise conflict("That username is taken")
    row = db.one(
        f"""INSERT INTO users (lab_id, username, display_name, password_hash, role)
            VALUES (%s,%s,%s,%s,%s) RETURNING {USER_COLS}""",
        [user["lab_id"], username, s(b.get("display_name")) or username, hash_lab_password(password), role],
    )
    audit(user, "user", row["id"], "create", {"username": username, "role": role})
    return {"user": row}


@router.patch("/users/{uid:int}")
def update_user(uid: int, b: dict = Depends(body), user: dict = Depends(require_admin)):
    target = db.one("SELECT * FROM users WHERE id = %s AND lab_id = %s", [uid, user["lab_id"]])
    if not target:
        raise not_found("User not found")
    sets, params = [], []

    def put(c, v):
        sets.append(f"{c} = %s")
        params.append(v)

    if "display_name" in b:
        put("display_name", s(b.get("display_name")))
    if "role" in b:
        role = s(b.get("role"))
        if role not in ROLES:
            raise bad_request("Unknown role")
        if target["id"] == user["id"] and role != "admin":
            raise bad_request("You cannot remove your own admin role")
        put("role", role)
    if "is_active" in b:
        active = truthy(b.get("is_active"))
        if target["id"] == user["id"] and not active:
            raise bad_request("You cannot deactivate yourself")
        put("is_active", active)
    if "password" in b:
        pw = s(b.get("password"))
        if len(pw) < 8:
            raise bad_request("Password must be at least 8 characters")
        put("password_hash", hash_lab_password(pw))
    if not sets:
        raise bad_request("Nothing to change")
    row = db.one(f"UPDATE users SET {', '.join(sets)}, updated_at = now() WHERE id = %s RETURNING {USER_COLS}",
                 [*params, target["id"]])
    audit(user, "user", target["id"], "update", {"fields": list(b.keys())})
    return {"user": row}


LAB_FIELDS = ("name", "short_name", "cert_prefix", "plan_name", "logo_url", "address", "phone",
              "terms_url", "gstin", "whatsapp_template", "member_badge_text", "default_report_format", "plan_period_start", "plan_period_end")


@router.get("/lab")
def get_lab_settings(user: dict = Depends(require_admin)):
    return {"lab": db.one("SELECT * FROM labs WHERE id = %s", [user["lab_id"]])}


@router.patch("/lab")
def update_lab(b: dict = Depends(body), user: dict = Depends(require_admin)):
    sets, params = [], []
    for f in LAB_FIELDS:
        if f in b:
            sets.append(f"{f} = %s")
            params.append(nil_if_empty(b.get(f)))
    if "plan_cert_quota" in b:
        sets.append("plan_cert_quota = %s")
        params.append(int(num_or_null(b.get("plan_cert_quota")) or 0) or None)
    if "suffix_map" in b:
        sets.append("suffix_map = %s")
        params.append(json.dumps(b.get("suffix_map") or {}))
    if not sets:
        raise bad_request("Nothing to change")
    row = db.one(f"UPDATE labs SET {', '.join(sets)}, updated_at = now() WHERE id = %s RETURNING *", [*params, user["lab_id"]])
    invalidate_lab()
    audit(user, "lab", user["lab_id"], "update", {"fields": list(b.keys())})
    return {"lab": row}


@router.post("/lab/member-badge")
def upload_member_badge(b: dict = Depends(body), user: dict = Depends(require_admin)):
    """The official logo of a body the lab is a member of (PNG or JPG, as sent by that body)."""
    m = re.match(r"^data:([^;]+);base64,(.+)$", str(b.get("dataUrl") or ""), re.S)
    ext = BADGE_MIME.get(m.group(1).lower()) if m else None
    if not ext:
        raise bad_request("Upload the logo as a PNG or JPG file.")
    data = base64.b64decode(m.group(2))
    if len(data) > 2 * 1024 * 1024:
        raise bad_request("The logo must be under 2 MB.")
    old = db.one("SELECT member_badge_key FROM labs WHERE id = %s", [user["lab_id"]])
    key = f"uploads/member-badge-{secrets.token_hex(6)}.{ext}"
    filestore.put(key, data, m.group(1).lower())
    row = db.one("UPDATE labs SET member_badge_key = %s, updated_at = now() WHERE id = %s RETURNING *", [key, user["lab_id"]])
    if old and old["member_badge_key"]:
        filestore.delete(old["member_badge_key"])
    invalidate_lab()
    audit(user, "lab", user["lab_id"], "member_badge_upload")
    return {"lab": row}


@router.delete("/lab/member-badge")
def remove_member_badge(user: dict = Depends(require_admin)):
    old = db.one("SELECT member_badge_key FROM labs WHERE id = %s", [user["lab_id"]])
    row = db.one("UPDATE labs SET member_badge_key = NULL, updated_at = now() WHERE id = %s RETURNING *", [user["lab_id"]])
    if old and old["member_badge_key"]:
        filestore.delete(old["member_badge_key"])
    invalidate_lab()
    audit(user, "lab", user["lab_id"], "member_badge_remove")
    return {"lab": row}


@router.get("/lookups")
def lookups(user: dict = Depends(require_admin)):
    by_kind: dict[str, list] = {}
    for r in db.all_("SELECT * FROM lookup_values WHERE lab_id = %s AND kind <> 'saved_code_seeded' ORDER BY kind, sort_order, value", [user["lab_id"]]):
        by_kind.setdefault(r["kind"], []).append(r)
    by_kind.setdefault("saved_code", [])  # so admins can add saved certificate codes before any exist
    return {"kinds": by_kind}


@router.put("/lookups/{kind}")
def put_lookups(kind: str, b: dict = Depends(body), user: dict = Depends(require_admin)):
    kind = s(kind)
    values = [v for v in (s(x) for x in (b.get("values") if isinstance(b.get("values"), list) else [])) if v]
    if kind == "saved_code":
        from ..lib.item_codes import MAIN_CODES, is_valid_base
        bad = [v for v in values if not is_valid_base(v) or v.upper() in MAIN_CODES]
        if bad:
            raise bad_request(f"Saved codes use 1-20 letters, digits, spaces, - or _, and cannot repeat ART, DIA, GEM or RDR: {', '.join(bad[:3])}")
    with db.tx() as conn:
        conn.execute("DELETE FROM lookup_values WHERE lab_id = %s AND kind = %s", [user["lab_id"], kind])
        for i, v in enumerate(values, start=1):
            conn.execute(
                """INSERT INTO lookup_values (lab_id, kind, value, sort_order) VALUES (%s,%s,%s,%s)
                   ON CONFLICT (lab_id, kind, value) DO UPDATE SET sort_order = EXCLUDED.sort_order""",
                [user["lab_id"], kind, v, i],
            )
    audit(user, "lookup", kind, "replace", {"count": len(values)})
    return {"kind": kind, "values": values}


@router.get("/comment-templates")
def templates(user: dict = Depends(require_admin)):
    return {"items": db.all_("SELECT * FROM comment_templates WHERE lab_id = %s ORDER BY sort_order, id", [user["lab_id"]])}


@router.put("/comment-templates")
def put_templates(b: dict = Depends(body), user: dict = Depends(require_admin)):
    items = [t for t in (s(x) for x in (b.get("items") if isinstance(b.get("items"), list) else [])) if t]
    with db.tx() as conn:
        conn.execute("DELETE FROM comment_templates WHERE lab_id = %s", [user["lab_id"]])
        for i, text in enumerate(items, start=1):
            conn.execute("INSERT INTO comment_templates (lab_id, text, sort_order) VALUES (%s,%s,%s) ON CONFLICT DO NOTHING",
                         [user["lab_id"], text, i])
    audit(user, "comment_templates", "all", "replace", {"count": len(items)})
    return {"items": items}


@router.get("/audit")
def audit_log(request: Request, user: dict = Depends(require_admin)):
    qp = request.query_params
    page, size, offset, limit = pagination(qp)
    params: list = [user["lab_id"]]
    where = ["a.lab_id = %s"]
    for col in ("entity", "entity_id"):
        if s(qp.get(col)):
            params.append(s(qp.get(col)))
            where.append(f"a.{col} = %s")
    w = " AND ".join(where)
    total = int(db.one(f"SELECT count(*) AS n FROM audit_log a WHERE {w}", params)["n"])
    items = db.all_(
        f"""SELECT a.*, u.display_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
             WHERE {w} ORDER BY a.id DESC LIMIT %s OFFSET %s""", [*params, limit, offset],
    )
    return {"items": items, "total": total, "page": page, "page_size": size}
