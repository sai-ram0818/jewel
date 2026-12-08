"""Uploaded files (showcase photos, lab photos) kept in Neon instead of on local disk,
so they survive redeploys and restarts on hosts with an ephemeral filesystem.

Keys are namespaced: "uploads/<filename>" for the store's photo library and
"lab/<storage_key>" for certificate-lab photos."""
from __future__ import annotations

from . import db


def put(key: str, data: bytes, mime: str) -> None:
    db.execute(
        """INSERT INTO stored_files (key, mime, size, data) VALUES (%s, %s, %s, %s)
           ON CONFLICT (key) DO UPDATE SET mime = EXCLUDED.mime, size = EXCLUDED.size, data = EXCLUDED.data""",
        [key, mime, len(data), data],
    )


def get(key: str) -> tuple[bytes, str] | None:
    """(bytes, mime) for a stored file, or None."""
    with db.pool().connection() as conn:
        row = conn.execute("SELECT data, mime FROM stored_files WHERE key = %s", [key]).fetchone()
    if not row:
        return None
    return bytes(row["data"]), row["mime"]


def delete(key: str) -> None:
    db.execute("DELETE FROM stored_files WHERE key = %s", [key])
