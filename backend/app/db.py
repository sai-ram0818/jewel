"""PostgreSQL (Neon) access for the certificate lab: a lazily-opened pool and
small helpers. Queries use psycopg placeholders (%s or %(name)s)."""
from __future__ import annotations

import threading
from contextlib import contextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
from typing import Any, Iterator

from psycopg import Connection
from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

from .config import DATABASE_URL, PG_POOL_MAX

_pool: ConnectionPool | None = None
_lock = threading.Lock()


def _js(v: Any) -> Any:
    """Values as node-pg handed them to the old app (and the frontend expects):
    numeric -> exact string ("50.420"), timestamptz -> ISO-8601 with Z, date -> YYYY-MM-DD."""
    if isinstance(v, Decimal):
        return str(v)
    if isinstance(v, datetime):
        if v.tzinfo is None:
            v = v.replace(tzinfo=timezone.utc)
        return v.astimezone(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    if isinstance(v, date):
        return v.isoformat()
    return v


def js_row(cursor):
    make = dict_row(cursor)

    def row(values):
        return {k: _js(v) for k, v in make(values).items()}

    return row

if not DATABASE_URL:
    print("! No DATABASE_URL / NEONDB_URL found in .env - the lab API will fail on every request.")


def pool() -> ConnectionPool:
    global _pool
    if _pool is None:
        with _lock:
            if _pool is None:
                _pool = ConnectionPool(
                    DATABASE_URL,
                    min_size=1,
                    max_size=PG_POOL_MAX,
                    kwargs={"row_factory": js_row, "autocommit": True,
                            "keepalives": 1, "keepalives_idle": 30, "keepalives_interval": 10, "keepalives_count": 3},
                    # Neon drops idle connections (and suspends the database): test each connection as it is handed
                    # out and replace a dead one, instead of failing the request with "SSL connection has been closed".
                    check=ConnectionPool.check_connection,
                    timeout=30,
                    max_idle=30,
                    open=True,
                )
    return _pool


def close_pool() -> None:
    global _pool
    if _pool is not None:
        _pool.close()
        _pool = None


def query(sql: str, params: Any = None) -> list[dict]:
    """Run one statement; returns its rows ([] when it returns none)."""
    with pool().connection() as conn:
        cur = conn.execute(sql, params)
        return cur.fetchall() if cur.description else []


def execute(sql: str, params: Any = None) -> int:
    """Run one statement; returns the affected row count."""
    with pool().connection() as conn:
        return conn.execute(sql, params).rowcount


def one(sql: str, params: Any = None) -> dict | None:
    rows = query(sql, params)
    return rows[0] if rows else None


def all_(sql: str, params: Any = None) -> list[dict]:
    return query(sql, params)


@contextmanager
def tx() -> Iterator[Connection]:
    """A connection inside a transaction; rolls back on any exception."""
    with pool().connection() as conn:
        with conn.transaction():
            yield conn
