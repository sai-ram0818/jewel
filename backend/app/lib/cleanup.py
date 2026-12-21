"""Pure helpers for the clean-up tools (no database)."""
from __future__ import annotations

from datetime import datetime

from ..errors import bad_request

KEEP_CHOICES = ("none", "oldest", "3", "6")
MIN_CERT_AGE_MONTHS = 12
MAX_CERTS_PER_RUN = 100


def months_ago(now: datetime, n: int) -> datetime:
    """The same moment n calendar months earlier (day clamped to the month length)."""
    total = now.year * 12 + (now.month - 1) - n
    y, m = divmod(total, 12)
    m += 1
    for day in (now.day, 30, 29, 28):
        try:
            return now.replace(year=y, month=m, day=day)
        except ValueError:
            continue
    return now.replace(year=y, month=m, day=28)


def parse_keep(value) -> str:
    v = str(value if value is not None else "none").strip().lower()
    if v not in KEEP_CHOICES:
        raise bad_request("Choose none, oldest, 3 or 6")
    return v


def inbox_window(keep: str, now: datetime, oldest: datetime | None):
    """(start, end) created_at window of inbox photos to remove, end exclusive; None = remove nothing.
    '3'/'6' = everything older than that many months. 'oldest' = only the oldest calendar month that has photos."""
    if keep == "none":
        return None
    if keep == "oldest":
        if not oldest:
            return None
        start = oldest.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
        y, m = divmod(start.year * 12 + start.month, 12)  # next month
        end = start.replace(year=y, month=m + 1, day=1)
        return start, end
    return datetime.min.replace(tzinfo=now.tzinfo), months_ago(now, int(keep))


def cert_count(value) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        raise bad_request("Enter how many certificates")
    if not 1 <= n <= MAX_CERTS_PER_RUN:
        raise bad_request(f"Choose between 1 and {MAX_CERTS_PER_RUN} certificates at a time")
    return n
