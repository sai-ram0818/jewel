"""Store photo library (/api/uploads) and the Showcase CMS (/api/showcase)."""
from __future__ import annotations

import base64
import re
import secrets
import time

from fastapi import APIRouter, Depends, Request

from .. import filestore
from ..deps import body, require_store_admin
from ..errors import HttpError, bad_request, not_found
from ..lib.util import num_or_null
from ..store_db import now_iso, store

router = APIRouter()

ALLOWED_MIME = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif"}
UPLOAD_COLS = "id, filename, mime, size, caption, uploaded_at, uploaded_by_name"


def _with_url(r: dict) -> dict:
    return {**r, "url": f"/uploads/{r['filename']}"}


# ================================================================ uploads
@router.get("/api/uploads")
def list_uploads(request: Request, admin: dict = Depends(require_store_admin)):
    rows = [_with_url(r) for r in store.all(f"SELECT {UPLOAD_COLS} FROM uploads ORDER BY id DESC LIMIT 400")]
    if request.query_params.get("scope") == "unused":
        used = {x["id"] for x in store.all("SELECT DISTINCT upload_id AS id FROM showcase_images")}
        rows = [r for r in rows if r["id"] not in used]
    return {"uploads": rows}


@router.post("/api/uploads")
def create_upload(b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    m = re.match(r"^data:([^;]+);base64,(.+)$", str(b.get("dataUrl") or ""), re.S)
    if not m:
        raise bad_request("Please send a valid image file.")
    mime = m.group(1).lower()
    ext = ALLOWED_MIME.get(mime)
    if not ext:
        raise bad_request("Only JPG, PNG, WEBP, GIF or AVIF images are supported.")
    try:
        buf = base64.b64decode(m.group(2), validate=False)
    except ValueError as err:
        raise bad_request("Please send a valid image file.") from err
    if len(buf) > 10 * 1024 * 1024:
        raise HttpError(413, "That image is larger than 10 MB. Please resize it and try again.")

    filename = f"{int(time.time() * 1000)}-{secrets.token_hex(8)}.{ext}"
    filestore.put(f"uploads/{filename}", buf, mime)
    new_id = store.insert("""INSERT INTO uploads (filename, mime, size, caption, uploaded_at, uploaded_by_admin_id, uploaded_by_name)
                       VALUES (?, ?, ?, ?, ?, ?, ?)""",
                    filename, mime, len(buf), str(b.get("caption") or "").strip() or None, now_iso(), admin["id"], admin["name"])
    return {"upload": _with_url(store.get(f"SELECT {UPLOAD_COLS} FROM uploads WHERE id = ?", new_id))}


@router.put("/api/uploads/{upload_id}")
def update_upload(upload_id: int, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    if not store.get("SELECT 1 AS x FROM uploads WHERE id = ?", upload_id):
        raise not_found("Upload not found.")
    caption = str(b.get("caption") or "").strip()[:200] or None
    store.run("UPDATE uploads SET caption = ? WHERE id = ?", caption, upload_id)
    return {"upload": _with_url(store.get(f"SELECT {UPLOAD_COLS} FROM uploads WHERE id = ?", upload_id))}


@router.delete("/api/uploads/{upload_id}")
def delete_upload(upload_id: int, admin: dict = Depends(require_store_admin)):
    u = store.get("SELECT * FROM uploads WHERE id = ?", upload_id)
    if not u:
        raise not_found("Upload not found.")
    if store.count("SELECT COUNT(*) AS c FROM showcase_images WHERE upload_id = ?", upload_id):
        raise HttpError(409, "This photo is used by a showcase ornament. Remove it there first.")
    store.run("DELETE FROM uploads WHERE id = ?", upload_id)
    filestore.delete(f"uploads/{u['filename']}")
    return {"ok": True}


# =============================================================== showcase
SC_STATUS = ["active", "draft", "archived", "sold"]


def _images_for(ids: list[int]) -> dict[int, list[dict]]:
    """Images of many ornaments in one query: {showcase_id: [image, ...]}."""
    out: dict[int, list[dict]] = {i: [] for i in ids}
    if not ids:
        return out
    rows = store.all("""SELECT si.showcase_id, si.upload_id, si.position, u.filename FROM showcase_images si
                         JOIN uploads u ON u.id = si.upload_id
                        WHERE si.showcase_id = ANY(?) ORDER BY si.showcase_id, si.position, si.id""", ids)
    for i in rows:
        out[i["showcase_id"]].append({"id": i["upload_id"], "url": f"/uploads/{i['filename']}", "position": i["position"]})
    return out


def sc_public(row: dict | None, images: list[dict] | None = None) -> dict | None:
    if not row:
        return None
    if images is None:
        images = _images_for([row["id"]])[row["id"]]
    first = images[0]["url"] if images else None
    hero = first
    if row["hero_image_id"]:
        hero = next((i["url"] for i in images if i["id"] == row["hero_image_id"]), first)
    return {
        **row,
        "featured": bool(row["featured"]),
        "tags": [t.strip() for t in (row["tags"] or "").split(",") if t.strip()],
        "images": images,
        "hero_url": hero,
    }


def _opt(v) -> str | None:
    t = str(v if v is not None else "").strip()
    return t or None


def _num(v):
    return None if v is None or v == "" else num_or_null(v)


def clean_sc(b: dict) -> dict:
    tags = b.get("tags")
    tag_list = tags if isinstance(tags, list) else str(tags or "").split(",")
    price = _num(b.get("price_inr"))
    return {
        "name": str(b.get("name") or "").strip(),
        "sku": _opt(b.get("sku")),
        "category": _opt(b.get("category")),
        "collection": _opt(b.get("collection")),
        "occasion": _opt(b.get("occasion")),
        "gender": _opt(b.get("gender")),
        "metal": _opt(b.get("metal")),
        "purity": _opt(b.get("purity")),
        "weight_g": _num(b.get("weight_g")),
        "stone_type": _opt(b.get("stone_type")),
        "stone_weight_ct": _num(b.get("stone_weight_ct")),
        "certification": _opt(b.get("certification")),
        "price_inr": None if price is None else round(price),
        "making_charges_pct": _num(b.get("making_charges_pct")),
        "stock": max(0, round(num_or_null(b.get("stock")) or 0)),
        "description": _opt(b.get("description")),
        "care": _opt(b.get("care")),
        "tags": ", ".join(t for t in (str(x).strip() for x in tag_list) if t) or None,
        "status": b.get("status") if b.get("status") in SC_STATUS else "active",
        "featured": 1 if b.get("featured") else 0,
        "sort_order": round(num_or_null(b.get("sort_order")) or 0),
        "hero_image_id": int(num_or_null(b.get("hero_image_id")) or 0) or None,
    }


def save_sc_images(ornament_id: int, image_ids) -> None:
    ids = [int(n) for n in (num_or_null(x) for x in image_ids) if n and n > 0] if isinstance(image_ids, list) else []
    store.run("DELETE FROM showcase_images WHERE showcase_id = ?", ornament_id)
    for pos, uid in enumerate(ids):
        try:
            store.run("INSERT INTO showcase_images (showcase_id, upload_id, position) VALUES (?, ?, ?)", ornament_id, uid, pos)
        except Exception:  # noqa: BLE001 - unknown or duplicate photo ids are skipped
            pass


@router.get("/api/showcase")
def list_showcase(request: Request, admin: dict = Depends(require_store_admin)):
    qp = request.query_params
    scope = str(qp.get("scope") or "all")
    q = str(qp.get("q") or "").strip().lower()
    where, args = "1=1", []
    if scope == "active":
        where += " AND status = 'active'"
    elif scope != "all" and scope in SC_STATUS:
        where += " AND status = ?"
        args.append(scope)
    if q:
        like = f"%{q}%"
        where += " AND (LOWER(name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(category) LIKE ? OR LOWER(tags) LIKE ?)"
        args += [like] * 4
    rows = store.all(f"SELECT * FROM showcase WHERE {where} ORDER BY featured DESC, sort_order ASC, id DESC LIMIT 400", *args)
    stats = store.get("""SELECT COUNT(*) AS total,
                                COUNT(*) FILTER (WHERE status = 'active') AS active,
                                COUNT(*) FILTER (WHERE status = 'draft') AS draft,
                                COUNT(*) FILTER (WHERE status = 'archived') AS archived,
                                COUNT(*) FILTER (WHERE featured = 1) AS featured
                           FROM showcase""")
    images = _images_for([r["id"] for r in rows])
    return {"ornaments": [sc_public(r, images[r["id"]]) for r in rows], "stats": stats}


@router.get("/api/showcase/{oid}")
def get_ornament(oid: int, admin: dict = Depends(require_store_admin)):
    row = store.get("SELECT * FROM showcase WHERE id = ?", oid)
    if not row:
        raise not_found("Ornament not found.")
    return {"ornament": sc_public(row)}


@router.post("/api/showcase")
def create_ornament(b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    data = clean_sc(b)
    if not data["name"]:
        raise bad_request("Please give the ornament a name.")
    t = now_iso()
    cols = list(data.keys())
    oid = store.insert(
        f"INSERT INTO showcase ({', '.join(cols)}, created_at, updated_at, created_by_admin_id) "
        f"VALUES ({', '.join('?' for _ in cols)}, ?, ?, ?)",
        *[data[k] for k in cols], t, t, admin["id"],
    )
    image_ids = b.get("image_ids")
    if isinstance(image_ids, list):
        save_sc_images(oid, image_ids)
        if not data["hero_image_id"] and image_ids:
            store.run("UPDATE showcase SET hero_image_id = ? WHERE id = ?", int(num_or_null(image_ids[0]) or 0) or None, oid)
    return {"ornament": sc_public(store.get("SELECT * FROM showcase WHERE id = ?", oid))}


@router.put("/api/showcase/{oid}")
def update_ornament(oid: int, b: dict = Depends(body), admin: dict = Depends(require_store_admin)):
    if not store.get("SELECT 1 AS x FROM showcase WHERE id = ?", oid):
        raise not_found("Ornament not found.")
    data = clean_sc(b)
    if not data["name"]:
        raise bad_request("Please give the ornament a name.")
    cols = list(data.keys())
    store.run(f"UPDATE showcase SET {', '.join(c + ' = ?' for c in cols)}, updated_at = ? WHERE id = ?",
              *[data[k] for k in cols], now_iso(), oid)
    if isinstance(b.get("image_ids"), list):
        save_sc_images(oid, b["image_ids"])
    return {"ornament": sc_public(store.get("SELECT * FROM showcase WHERE id = ?", oid))}


@router.delete("/api/showcase/{oid}")
def delete_ornament(oid: int, admin: dict = Depends(require_store_admin)):
    if not store.get("SELECT 1 AS x FROM showcase WHERE id = ?", oid):
        raise not_found("Ornament not found.")
    store.run("DELETE FROM showcase WHERE id = ?", oid)
    return {"ok": True}
