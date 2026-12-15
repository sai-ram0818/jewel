"""Photo storage in Neon (stored_files table, keys "lab/<storage_key>"). Every upload is re-encoded with Pillow, which also
drops EXIF (and therefore GPS) data. Two derivatives are kept: a ~1600px display
copy (the stored file) and a ~400px thumbnail."""
from __future__ import annotations

import io
import re
import secrets

from PIL import Image, ImageEnhance, ImageFilter, ImageOps

from .. import db, filestore
from ..errors import bad_request

try:  # HEIC/HEIF from phones
    from pillow_heif import register_heif_opener

    register_heif_opener()
except ImportError:  # pragma: no cover
    pass

DISPLAY_MAX = 1600
THUMB_MAX = 400
MAX_BYTES = 15 * 1024 * 1024
ACCEPTED = re.compile(r"^image/(jpeg|jpg|png|webp|heic|heif|avif)$", re.I)

def public_url(key: str | None) -> str | None:
    return f"/lab-uploads/{key}" if key else None


def _open(buffer: bytes) -> Image.Image:
    try:
        img = Image.open(io.BytesIO(buffer))
        img.load()
    except Exception as err:  # noqa: BLE001
        raise bad_request("That file is not a readable image") from err
    img = ImageOps.exif_transpose(img)  # apply EXIF orientation, then EXIF is dropped on save
    if img.mode not in ("RGB", "L"):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        rgba = img.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[-1])
        img = bg
    return img.convert("RGB")


def _jpeg(img: Image.Image, quality: int, full_chroma: bool = False) -> bytes:
    out = io.BytesIO()
    img.save(out, "JPEG", quality=quality, subsampling=0 if full_chroma else 2, optimize=True)
    return out.getvalue()


def _fit(img: Image.Image, size: int) -> Image.Image:
    copy = img.copy()
    copy.thumbnail((size, size), Image.LANCZOS)  # never enlarges
    return copy


def store_image(buffer: bytes, lab_id: int, user_id: int | None, source: str = "upload",
                original_name: str | None = None, variant_of: int | None = None) -> dict:
    if not buffer:
        raise bad_request("Empty file")
    if len(buffer) > MAX_BYTES:
        raise bad_request("Image is larger than 15 MB")
    img = _open(buffer)
    display = _fit(img, DISPLAY_MAX)
    display_bytes = _jpeg(display, 88, full_chroma=True)
    thumb_bytes = _jpeg(_fit(img, THUMB_MAX), 80)

    stem = secrets.token_hex(12)
    key, thumb_key = f"{stem}.jpg", f"{stem}_t.jpg"
    filestore.put(f"lab/{key}", display_bytes, "image/jpeg")
    filestore.put(f"lab/{thumb_key}", thumb_bytes, "image/jpeg")

    return db.one(
        """INSERT INTO photos (lab_id, storage_key, thumb_key, mime, width, height, bytes, source, variant_of, original_name, created_by)
           VALUES (%s,%s,%s,'image/jpeg',%s,%s,%s,%s,%s,%s,%s) RETURNING *""",
        [lab_id, key, thumb_key, display.width, display.height, len(display_bytes),
         source, variant_of, original_name, user_id],
    )


def read_photo(key: str | None) -> bytes | None:
    if not key:
        return None
    found = filestore.get(f"lab/{key}")
    return found[0] if found else None


def crop_variant(photo: dict, x: float, y: float, w: float, h: float, rotate: float, lab_id: int, user_id: int) -> dict:
    """Crop / rotate an existing photo into a new variant (the original is kept)."""
    src = read_photo(photo["storage_key"])
    if not src:
        raise bad_request("Original image file is missing")
    img = _open(src)
    # Rotate first, then crop: the crop box is drawn on the rotated picture the user sees.
    if rotate:
        img = img.rotate(-float(rotate), expand=True, fillcolor=(255, 255, 255))  # clockwise, like sharp
    if w > 0 and h > 0:
        left, top = max(0, round(x)), max(0, round(y))
        right, bottom = left + round(w), top + round(h)
        if right > img.width or bottom > img.height:
            raise bad_request("The crop box goes outside the image")
        img = img.crop((left, top, right, bottom))
    return store_image(_jpeg(img, 92), lab_id, user_id, source=photo["source"], variant_of=photo["id"])


def enhance_variant(photo: dict, whiten: bool, lab_id: int, user_id: int) -> dict:
    """Auto contrast / saturation / sharpen, optionally whitening the background."""
    src = read_photo(photo["storage_key"])
    if not src:
        raise bad_request("Original image file is missing")
    img = ImageOps.autocontrast(_open(src), cutoff=0.5)
    img = ImageEnhance.Color(img).enhance(1.05)
    img = img.filter(ImageFilter.UnsharpMask(radius=1.2, percent=80, threshold=2))
    if whiten:
        img = img.point(lambda v: max(0, min(255, round(v * 1.12 - 10))))
    return store_image(_jpeg(img, 92), lab_id, user_id, source=photo["source"], variant_of=photo["id"])


def get_photo(lab_id: int, photo_id) -> dict | None:
    try:
        pid = int(photo_id)
    except (TypeError, ValueError):
        return None
    return db.one("SELECT * FROM photos WHERE id = %s AND lab_id = %s AND deleted_at IS NULL", [pid, lab_id])
