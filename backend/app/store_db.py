"""The store's tables (admins, sessions, reception, uploads, showcase), kept
in the same Neon Postgres database as the certificate lab.

Routers keep the small SQLite-style API they were written against: `?`
placeholders and positional arguments (store.get(sql, a, b)). Statements run on
the shared psycopg pool in autocommit mode; inside `store.transaction()` every
call on the same thread uses one connection and one transaction.

Timestamps stay as ISO-8601 TEXT (created_at, created_day, ...) so the API keeps
returning exactly what the frontend already expects."""
from __future__ import annotations

import re
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Iterator

from psycopg.rows import dict_row

from . import db
from .config import SEED_ADMINS
from .security import hash_store_password

SCHEMA = """
  CREATE TABLE IF NOT EXISTS admins (
    id SERIAL PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE IF NOT EXISTS login_codes (
    email TEXT PRIMARY KEY,
    code_hash TEXT NOT NULL,
    expires_ms BIGINT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    sent_ms BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS store_sessions (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin','customer')),
    subject_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_ms BIGINT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_events (
    id SERIAL PRIMARY KEY,
    role TEXT NOT NULL,
    identifier TEXT NOT NULL,
    method TEXT NOT NULL,
    success INTEGER NOT NULL,
    detail TEXT,
    ip TEXT,
    day TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_login_events_day ON login_events(day);
  CREATE TABLE IF NOT EXISTS products (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    purity TEXT NOT NULL,
    weight_g DOUBLE PRECISION NOT NULL,
    stone_value BIGINT NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    tag TEXT
  );
  CREATE TABLE IF NOT EXISTS rc_customers (
    id SERIAL PRIMARY KEY,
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
    id SERIAL PRIMARY KEY,
    doc_no TEXT NOT NULL UNIQUE,
    doc_type TEXT NOT NULL DEFAULT 'receipt',
    customer_id INTEGER NOT NULL REFERENCES rc_customers(id),
    status TEXT NOT NULL DEFAULT 'pending',
    total_amount BIGINT NOT NULL DEFAULT 0,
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
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES rc_documents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    category TEXT,
    purity TEXT,
    weight_g DOUBLE PRECISION NOT NULL DEFAULT 0,
    ct_weight DOUBLE PRECISION,
    qty INTEGER NOT NULL DEFAULT 1,
    amount BIGINT NOT NULL DEFAULT 0,
    hallmark_no TEXT,
    report TEXT,
    metal TEXT,
    style TEXT,
    remarks TEXT,
    position INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS idx_rc_items_doc ON rc_items(document_id);
  CREATE TABLE IF NOT EXISTS uploads (
    id SERIAL PRIMARY KEY,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    size BIGINT NOT NULL,
    caption TEXT,
    uploaded_at TEXT NOT NULL,
    uploaded_by_admin_id INTEGER,
    uploaded_by_name TEXT
  );
  CREATE TABLE IF NOT EXISTS showcase (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    sku TEXT,
    category TEXT,
    collection TEXT,
    occasion TEXT,
    gender TEXT,
    metal TEXT,
    purity TEXT,
    weight_g DOUBLE PRECISION,
    stone_type TEXT,
    stone_weight_ct DOUBLE PRECISION,
    certification TEXT,
    price_inr BIGINT,
    making_charges_pct DOUBLE PRECISION,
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
    id SERIAL PRIMARY KEY,
    showcase_id INTEGER NOT NULL REFERENCES showcase(id) ON DELETE CASCADE,
    upload_id INTEGER NOT NULL REFERENCES uploads(id),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE(showcase_id, upload_id)
  );
  CREATE INDEX IF NOT EXISTS idx_sc_status ON showcase(status, sort_order);
  CREATE TABLE IF NOT EXISTS rc_events (
    id SERIAL PRIMARY KEY,
    document_id INTEGER NOT NULL REFERENCES rc_documents(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    admin_id INTEGER,
    admin_name TEXT,
    detail TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_rc_events_doc ON rc_events(document_id);
  CREATE TABLE IF NOT EXISTS stored_files (
    key TEXT PRIMARY KEY,
    mime TEXT NOT NULL,
    size BIGINT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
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

# Tables in foreign-key order (parents first); used by the SQLite import script.
TABLES = ["admins", "login_codes", "store_sessions", "login_events", "products", "rc_customers",
          "rc_documents", "rc_items", "rc_events", "uploads", "showcase", "showcase_images"]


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


def _plain(v: Any) -> Any:
    """Postgres SUM() over integers yields numeric; hand back int/float like SQLite did."""
    if isinstance(v, Decimal):
        return int(v) if v == v.to_integral_value() else float(v)
    return v


def _row_factory(cursor):
    make = dict_row(cursor)

    def row(values):
        return {k: _plain(v) for k, v in make(values).items()}

    return row


def _pg(sql: str) -> str:
    """SQLite-style `?` placeholders -> psycopg `%s`."""
    return sql.replace("?", "%s")


class StoreDB:
    def __init__(self) -> None:
        self._local = threading.local()

    @contextmanager
    def _conn(self):
        conn = getattr(self._local, "conn", None)
        if conn is not None:  # inside store.transaction()
            yield conn
        else:
            with db.pool().connection() as conn:
                yield conn

    def _fetch(self, sql: str, args: tuple) -> list[dict]:
        with self._conn() as conn:
            cur = conn.cursor(row_factory=_row_factory)
            cur.execute(_pg(sql), args or None)
            return cur.fetchall() if cur.description else []

    # -- reads
    def get(self, sql: str, *args: Any) -> dict | None:
        rows = self._fetch(sql, args)
        return rows[0] if rows else None

    def all(self, sql: str, *args: Any) -> list[dict]:
        return self._fetch(sql, args)

    def count(self, sql: str, *args: Any) -> int:
        row = self.get(sql, *args)
        return int(next(iter(row.values())) or 0) if row else 0

    # -- writes
    def run(self, sql: str, *args: Any) -> int:
        """Run one statement; returns the affected row count."""
        with self._conn() as conn:
            return conn.execute(_pg(sql), args or None).rowcount

    def insert(self, sql: str, *args: Any) -> int:
        """Run an INSERT and return the new row's id."""
        row = self.get(sql.rstrip().rstrip(";") + " RETURNING id", *args)
        return int(row["id"])

    def exec(self, script: str) -> None:
        with self._conn() as conn:
            conn.execute(script)

    @contextmanager
    def transaction(self) -> Iterator["StoreDB"]:
        if getattr(self._local, "conn", None) is not None:  # already inside one
            yield self
            return
        with db.pool().connection() as conn:
            with conn.transaction():
                self._local.conn = conn
                try:
                    yield self
                finally:
                    self._local.conn = None


def _has_column(s: "StoreDB", table: str, column: str) -> bool:
    return bool(s.get("SELECT 1 AS x FROM information_schema.columns "
                      "WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?", table, column))


def init_store(s: "StoreDB") -> None:
    """Create the store tables (idempotent) and seed admins / demo products."""
    s.exec(SCHEMA)
    # Devices: each sign-in session gets a public id and what it was opened from.
    if not _has_column(s, "store_sessions", "id"):
        s.exec("ALTER TABLE store_sessions ADD COLUMN id BIGSERIAL UNIQUE")
    s.exec("""ALTER TABLE store_sessions ADD COLUMN IF NOT EXISTS user_agent TEXT;
              ALTER TABLE store_sessions ADD COLUMN IF NOT EXISTS ip TEXT;
              ALTER TABLE store_sessions ADD COLUMN IF NOT EXISTS last_seen_at TEXT;
              CREATE INDEX IF NOT EXISTS idx_store_sessions_subject ON store_sessions(subject_id);
              ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_secret TEXT;
              ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_enabled INTEGER NOT NULL DEFAULT 0;
              ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_last_step BIGINT;
              ALTER TABLE admins ADD COLUMN IF NOT EXISTS totp_recovery TEXT;""")
    s.run("DELETE FROM store_sessions WHERE role <> 'admin'")
    s.run("DELETE FROM login_events WHERE role <> 'admin'")

    # Seed admins (only missing ones, so edited passwords survive restarts).
    # An admin with no password in config.json is email-code only: clear any stored hash.
    for a in SEED_ADMINS:
        pw_hash = hash_store_password(a["password"]) if a["password"] else ""
        if not s.get("SELECT 1 AS x FROM admins WHERE email = ?", a["email"]):
            s.run("INSERT INTO admins (email, name, password_hash, created_at) VALUES (?, ?, ?, ?) "
                  "ON CONFLICT (email) DO NOTHING", a["email"], a["name"], pw_hash, now_iso())
        elif not a["password"]:
            s.run("UPDATE admins SET password_hash = '' WHERE email = ?", a["email"])
        else:  # a password newly added in config.json for an admin that has none yet
            s.run("UPDATE admins SET password_hash = ? WHERE email = ? AND COALESCE(password_hash, '') = ''", pw_hash, a["email"])

    with s.transaction():
        s.run("SELECT pg_advisory_xact_lock(7002)")  # two workers starting at once seed only once
        if s.count("SELECT COUNT(*) AS c FROM products") == 0:
            for p in DEMO_PRODUCTS:
                s.run("INSERT INTO products (name, category, purity, weight_g, stone_value, stock, tag) "
                      "VALUES (?, ?, ?, ?, ?, ?, ?)", *p)


store = StoreDB()
