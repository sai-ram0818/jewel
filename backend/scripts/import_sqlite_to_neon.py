"""One-time import of the old SQLite store database and on-disk photos into Neon.

Run from backend/ (uses NEONDB_URL from .env or the environment):

    python -m scripts.import_sqlite_to_neon                 # dry run: shows what would be copied
    python -m scripts.import_sqlite_to_neon --apply         # copy it

    --sqlite PATH   SQLite file      (default: data/sairam.db)
    --data DIR      folder holding uploads/ and lab-uploads/ (default: data)

Rows keep their ids; rows whose id (or unique email/doc_no) already exists in Neon
are skipped, so running it twice is harmless. Sign-in sessions and pending email
codes are not copied (everyone just signs in again)."""
from __future__ import annotations

import argparse
import mimetypes
import sqlite3
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from app import db, filestore  # noqa: E402
from app.store_db import TABLES, init_store, store  # noqa: E402

SKIP = {"login_codes", "store_sessions"}  # short-lived; not worth carrying over
# Columns holding an admins.id; remapped by email, since Neon may number the admins differently.
ADMIN_REFS = {"rc_customers": ["created_by_admin_id"], "uploads": ["uploaded_by_admin_id"],
              "showcase": ["created_by_admin_id"], "rc_events": ["admin_id"],
              "rc_documents": ["created_by_admin_id", "delivered_by_admin_id", "archived_by_admin_id"]}


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--sqlite", default=str(BACKEND / "data" / "sairam.db"))
    ap.add_argument("--data", default=str(BACKEND / "data"))
    ap.add_argument("--apply", action="store_true")
    a = ap.parse_args()

    src_path = Path(a.sqlite)
    if not src_path.exists():
        sys.exit(f"SQLite file not found: {src_path}")
    src = sqlite3.connect(str(src_path))
    src.row_factory = sqlite3.Row
    have = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}

    init_store(store)  # make sure the tables exist in Neon
    print(f"{'APPLY' if a.apply else 'DRY RUN'}: {src_path} -> Neon\n")

    admin_map: dict[int, int] = {}
    for table in TABLES:
        if table in SKIP or table not in have:
            continue
        rows = [dict(r) for r in src.execute(f"SELECT * FROM {table}")]
        for row in rows:
            for col in ADMIN_REFS.get(table, []):
                if row.get(col) is not None:
                    row[col] = admin_map.get(row[col], row[col])
        dest_cols = {r["column_name"] for r in db.all_(
            "SELECT column_name FROM information_schema.columns WHERE table_name = %s AND table_schema = current_schema()",
            [table])}
        added = 0
        for row in rows:
            cols = [c for c in row if c in dest_cols]
            if not a.apply:
                added += 1
                continue
            added += db.execute(
                f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({', '.join(['%s'] * len(cols))}) ON CONFLICT DO NOTHING",
                [row[c] for c in cols])
        if a.apply and "id" in dest_cols:
            db.execute(f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), "
                       f"GREATEST((SELECT COALESCE(MAX(id), 0) FROM {table}), 1))")
        if table == "admins" and a.apply:
            neon_ids = {r["email"]: r["id"] for r in db.all_("SELECT id, email FROM admins")}
            admin_map = {r["id"]: neon_ids[r["email"]] for r in rows if r["email"] in neon_ids}
        print(f"  {table:16} {len(rows):5} in SQLite, {added:5} {'copied' if a.apply else 'to copy'}")

    data = Path(a.data)
    for folder, prefix in (("uploads", "uploads"), ("lab-uploads", "lab")):
        files = [p for p in (data / folder).glob("*") if p.is_file()] if (data / folder).is_dir() else []
        for p in files:
            if a.apply:
                filestore.put(f"{prefix}/{p.name}", p.read_bytes(),
                              mimetypes.guess_type(p.name)[0] or "application/octet-stream")
        print(f"  {folder + '/':16} {len(files):5} files {'copied' if a.apply else 'to copy'}")

    if not a.apply:
        print("\nNothing written. Re-run with --apply to copy.")
    db.close_pool()


if __name__ == "__main__":
    main()
