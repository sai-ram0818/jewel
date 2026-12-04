"""Photo inbox and editing (10 "Upload photos", 6.6 Crop / Enhance)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Request
from fastapi.concurrency import run_in_threadpool

from .. import db
from ..deps import audit, body, require_auth
from ..errors import bad_request, not_found
from ..lib.util import num_or_null, s, truthy
from ..services import photos

router = APIRouter(prefix="/api")


def view(p: dict) -> dict:
    return {
        "id": p["id"], "certificate_id": p.get("certificate_id"),
        "url": photos.public_url(p["storage_key"]), "thumb": photos.public_url(p["thumb_key"]),
        "width": p.get("width"), "height": p.get("height"), "bytes": p.get("bytes"),
        "original_name": p.get("original_name"), "created_at": p.get("created_at"),
    }


@router.post("/photos/inbox", status_code=201)
async def inbox_upload(request: Request, user: dict = Depends(require_auth)):
    form = await request.form()
    files = [f for f in form.getlist("photos") if not isinstance(f, str)][:25]
    if not files:
        raise bad_request("No images received")
    payload = []
    for f in files:
        if not photos.ACCEPTED.match(f.content_type or ""):
            continue
        data = await f.read()
        if len(data) > photos.MAX_BYTES:
            raise bad_request(f"{f.filename} is too large (max 15 MB)")
        payload.append((data, f.filename or ""))

    def work():
        out = []
        for data, name in payload:
            photo = photos.store_image(data, user["lab_id"], user["id"], "inbox", name)
            match = db.one(
                """SELECT id FROM certificates
                    WHERE lab_id = %s AND deleted_at IS NULL
                      AND (%s ILIKE '%%' || cert_no || '%%' OR %s ILIKE '%%' || long_code || '%%')
                    LIMIT 1""", [user["lab_id"], name, name],
            )
            if match:
                db.execute("UPDATE photos SET certificate_id = %s WHERE id = %s", [match["id"], photo["id"]])
                db.execute("UPDATE certificates SET primary_photo_id = COALESCE(primary_photo_id, %s), pdf_cache_key = NULL WHERE id = %s",
                           [photo["id"], match["id"]])
                photo = {**photo, "certificate_id": match["id"]}
            out.append(view(photo))
        audit(user, "photo", ",".join(str(p["id"]) for p in out), "inbox_upload", {"count": len(out)})
        return out

    out = await run_in_threadpool(work)
    return {"items": out, "total": len(out)}


@router.get("/photos/inbox")
def inbox_list(request: Request, user: dict = Depends(require_auth)):
    unassigned = s(request.query_params.get("unassigned")) != "0"
    items = db.all_(
        f"""SELECT * FROM photos WHERE lab_id = %s AND deleted_at IS NULL
            {'AND certificate_id IS NULL' if unassigned else ''} ORDER BY id DESC LIMIT 200""", [user["lab_id"]],
    )
    return {"items": [view(p) for p in items], "total": len(items)}


def _adopt(photo: dict, variant: dict) -> dict:
    if photo.get("certificate_id"):
        db.execute("UPDATE photos SET certificate_id = %s WHERE id = %s", [photo["certificate_id"], variant["id"]])
        db.execute("UPDATE certificates SET primary_photo_id = %s, pdf_cache_key = NULL, updated_at = now() WHERE id = %s",
                   [variant["id"], photo["certificate_id"]])
        variant = {**variant, "certificate_id": photo["certificate_id"]}
    return variant


def _get(user, pid) -> dict:
    photo = photos.get_photo(user["lab_id"], pid)
    if not photo:
        raise not_found("Photo not found")
    return photo


def _n(v) -> float:
    return num_or_null(v) or 0


@router.post("/photos/{pid:int}/crop")
def crop(pid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    photo = _get(user, pid)
    variant = photos.crop_variant(photo, _n(b.get("x")), _n(b.get("y")), _n(b.get("w")), _n(b.get("h")),
                                  _n(b.get("rotate")), user["lab_id"], user["id"])
    variant = _adopt(photo, variant)
    audit(user, "photo", photo["id"], "crop", {"variant": variant["id"]})
    return {"photo": view(variant)}


@router.post("/photos/{pid:int}/enhance")
def enhance(pid: int, b: dict = Depends(body), user: dict = Depends(require_auth)):
    photo = _get(user, pid)
    variant = _adopt(photo, photos.enhance_variant(photo, truthy(b.get("whiten")), user["lab_id"], user["id"]))
    audit(user, "photo", photo["id"], "enhance", {"variant": variant["id"]})
    return {"photo": view(variant)}


@router.delete("/photos/{pid:int}")
def delete_photo(pid: int, user: dict = Depends(require_auth)):
    photo = _get(user, pid)
    db.execute("UPDATE photos SET deleted_at = now() WHERE id = %s", [photo["id"]])
    db.execute("UPDATE certificates SET primary_photo_id = NULL WHERE primary_photo_id = %s", [photo["id"]])
    audit(user, "photo", photo["id"], "delete")
    return {"ok": True}
