"""Atomic per-lab counters (section 3.6).

Allocation runs BEFORE the caller opens its transaction, as a statement of its
own: the row lock is held for one round trip, and a transaction never borrows a
second pool connection while holding one. A rolled-back save leaves a gap,
exactly as a Postgres sequence would."""
from __future__ import annotations

from .. import db

START = {"document_number": 1000001, "certificate_serial": 1, "invoice_number": 1}


def next_counter_block(lab_id: int, name: str, count: int) -> list[int]:
    """Reserve `count` consecutive values in one statement, in order."""
    if count <= 0:
        return []
    start = START.get(name, 1)
    row = db.one("UPDATE counters SET value = value + %s WHERE lab_id = %s AND name = %s RETURNING value",
                 [count, lab_id, name])
    if not row:
        row = db.one(
            """INSERT INTO counters (lab_id, name, value) VALUES (%s,%s,%s)
                 ON CONFLICT (lab_id, name) DO UPDATE SET value = counters.value + %s
               RETURNING value""",
            [lab_id, name, start + count - 1, count],
        )
    last = int(row["value"])
    return [last - count + 1 + i for i in range(count)]


def next_counter(lab_id: int, name: str) -> int:
    return next_counter_block(lab_id, name, 1)[0]
