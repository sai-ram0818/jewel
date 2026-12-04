"""The lab row, cached briefly (settings change rarely)."""
from __future__ import annotations

import time

from .. import db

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
