"""Maintenance-due status (no database)."""
from __future__ import annotations

from datetime import date

SOON_DAYS = 30


def maintenance_status(due: date | None, today: date) -> dict:
    if not due:
        return {"due": None, "days_left": None, "state": "none"}
    left = (due - today).days
    state = "overdue" if left < 0 else "soon" if left <= SOON_DAYS else "ok"
    return {"due": due.isoformat(), "days_left": left, "state": state}
