"""The Sairam store's SQLite database (admins, sessions, reception, uploads,
showcase). Same file and schema the Node app used, so existing data carries over.

One shared connection guarded by a re-entrant lock: SQLite serialises writes
anyway, and request volume here is a single shop counter."""
from __future__ import annotations

import re
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Iterator

from .config import SEED_ADMINS, SQLITE_PATH
from .security import hash_store_password

SCHEMA = """
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE IF NOT EXISTS login_codes (
    email TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_ms INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    sent_ms INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin','customer')),
    subject_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_ms INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    identifier TEXT NOT NULL,
    method TEXT NOT NULL,
    success INTEGER NOT NULL,
    detail TEXT,
    ip TEXT,
    day TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    purity TEXT NOT NULL,
    weight_g REAL NOT NULL,
    stone_value INTEGER NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    tag TEXT
  );
  CREATE TABLE IF NOT EXISTS rc_customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    address TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    created_by_admin_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rc_cust_name ON rc_customers(name);
  CREATE INDEX IF NOT EXISTS idx_rc_cust_phone ON rc_customers(phone);
  CREATE TABLE IF NOT EXISTS rc_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT NOT NULL UNIQUE,
    doc_type TEXT NOT NULL DEFAULT 'receipt',
    customer_id INTEGER NOT NULL REFERENCES rc_customers(id),
    status TEXT NOT NULL DEFAULT 'pending',
    total_amount INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    delivery_date TEXT,
    submitted_by TEXT,
    reception_mode TEXT,
    item_type TEXT,
    delivered_at TEXT,
    delivered_to TEXT,
    delivered_by_admin_id INTEGER,
    archived_at TEXT,
    archived_by_admin_id INTEGER,
    archive_reason TEXT,
    created_at TEXT NOT NULL,
    created_day TEXT NOT NULL,
    created_by_admin_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rc_doc_status ON rc_documents(status);
  CREATE INDEX IF NOT EXISTS idx_rc_doc_customer ON rc_documents(customer_id);
  CREATE TABLE IF NOT EXISTS rc_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES rc_documents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT,
    purity TEXT,
    weight_g REAL NOT NULL DEFAULT 0,
    ct_weight REAL,
    qty INTEGER NOT NULL DEFAULT 1,
    amount INTEGER NOT NULL DEFAULT 0,
    hallmark_no TEXT,
    report TEXT,
    metal TEXT,
    style TEXT,
    remarks TEXT,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    caption TEXT,
    uploaded_at TEXT NOT NULL,
    uploaded_by_admin_id INTEGER,
    uploaded_by_name TEXT
  );
  CREATE TABLE IF NOT EXISTS showcase (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT,
    category TEXT,
    collection TEXT,
    occasion TEXT,
    gender TEXT,
    metal TEXT,
    purity TEXT,
    weight_g REAL,
    stone_type TEXT,
    stone_weight_ct REAL,
    certification TEXT,
    price_inr INTEGER,
    making_charges_pct REAL,
    stock INTEGER DEFAULT 0,
    description TEXT,
    care TEXT,
    tags TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    featured INTEGER NOT NULL DEFAULT 0,
    hero_image_id INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by_admin_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS showcase_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    showcase_id INTEGER NOT NULL REFERENCES showcase(id) ON DELETE CASCADE,
    upload_id INTEGER NOT NULL REFERENCES uploads(id),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE(showcase_id, upload_id)
  );
  CREATE INDEX IF NOT EXISTS idx_sc_status ON showcase(status, sort_order);
  CREATE TABLE IF NOT EXISTS rc_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES rc_documents(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    admin_id INTEGER,
    admin_name TEXT,
    detail TEXT,
    created_at TEXT NOT NULL
  );
"""

DEMO_PRODUCTS = [
    ("Lakshmi Temple Necklace", "Necklaces", "22K", 48.5, 0, 3, "Bestseller"),
    ("Kundan Bridal Choker", "Necklaces", "22K", 62.0, 38000, 2, "Bridal"),
    ("Mango Mala Haram", "Necklaces", "22K", 85.2, 0, 1, "Heritage"),
    ("Solitaire Diamond Ring", "Rings", "18K", 4.2, 145000, 5, "Certified"),
    ("Rose Gold Infinity Band", "Rings", "18K", 5.1, 0, 9, "New"),
    ("Peacock Jhumka Earrings", "Earrings", "22K", 14.8, 0, 7, "Bestseller"),
    ("Diamond Halo Studs", "Earrings", "18K", 3.6, 62000, 6, "Certified"),
    ("Classic Kada Bangles (Pair)", "Bangles", "22K", 32.0, 0, 4, None),
    ("Filigree Bangle Set", "Bangles", "22K", 40.4, 0, 2, "Handcrafted"),
]


def now_iso() -> str:
    """UTC timestamp in the exact format JavaScript's toISOString() produced."""
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def today() -> str:
    """The server's local calendar day, YYYY-MM-DD (as the Node app did)."""
    return datetime.now().strftime("%Y-%m-%d")


def at_date(day: str | None) -> tuple[str, str]:
    """(created_at, created_day) for a document: `day` (YYYY-MM-DD) keeps today's
    time-of-day but moves the date, so backdated documents still sort sensibly.
    Falls back to right now when `day` is missing or malformed."""
    if isinstance(day, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
        now = datetime.now(timezone.utc)
        try:
            y, m, d = (int(x) for x in day.split("-"))
            stamped = now.replace(year=y, month=m, day=d)
        except ValueError:
            return now_iso(), today()
        return stamped.isoformat(timespec="milliseconds").replace("+00:00", "Z"), day
    return now_iso(), today()


class StoreDB:
    def __init__(self, path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(path), check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.lock = threading.RLock()

    # -- reads
    def get(self, sql: str, *args: Any) -> dict | None:
        with self.lock:
            row = self.conn.execute(sql, args).fetchone()
        return dict(row) if row else None

    def all(self, sql: str, *args: Any) -> list[dict]:
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def count(self, sql: str, *args: Any) -> int:
        row = self.get(sql, *args)
        return int(next(iter(row.values()))) if row else 0

    # -- writes
    def run(self, sql: str, *args: Any) -> sqlite3.Cursor:
        with self.lock:
            return self.conn.execute(sql, args)

    def exec(self, script: str) -> None:
        with self.lock:
            self.conn.executescript(script)

    @contextmanager
    def transaction(self) -> Iterator["StoreDB"]:
        with self.lock:
            self.conn.execute("BEGIN")
            try:
                yield self
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise
            self.conn.execute("COMMIT")


def _init(db: StoreDB) -> None:
    db.exec(SCHEMA)
    db.run("PRAGMA foreign_keys = ON")

    # v3 migration: customer sign-in is gone.
    if db.get("SELECT 1 AS x FROM sqlite_master WHERE type='table' AND name='users'"):
        kept = db.count("SELECT COUNT(*) AS c FROM users")
        db.exec("DROP TABLE IF EXISTS users; DROP TABLE IF EXISTS users_v1;")
        if kept:
            print(f"  - Removed the customer login table ({kept} record{'' if kept == 1 else 's'}).")
    db.exec("""
      DROP INDEX IF EXISTS idx_otp_target;
      DROP INDEX IF EXISTS idx_otp_day;
      DROP INDEX IF EXISTS idx_otp_phone;
      DROP TABLE IF EXISTS otp_requests;
    """)
    db.run("DELETE FROM sessions WHERE role <> 'admin'")
    db.run("DELETE FROM login_events WHERE role <> 'admin'")

    # Seed admins (only missing ones, so edited passwords survive restarts).
    # An admin with no password in config.json is email-code only: clear any stored hash.
    for a in SEED_ADMINS:
        pw_hash = hash_store_password(a["password"]) if a["password"] else ""
        if not db.get("SELECT 1 AS x FROM admins WHERE email = ?", a["email"]):
            db.run("INSERT INTO admins (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)",
                   a["email"], a["name"], pw_hash, now_iso())
        elif not a["password"]:
            db.run("UPDATE admins SET password_hash = '' WHERE email = ?", a["email"])

    if db.count("SELECT COUNT(*) AS c FROM products") == 0:
        for p in DEMO_PRODUCTS:
            db.run("INSERT INTO products (name, category, purity, weight_g, stone_value, stock, tag) "
                   "VALUES (?, ?, ?, ?, ?, ?, ?)", *p)


store = StoreDB(SQLITE_PATH)
_init(store)
