"""Everything is stored in UTC; everything shown to a human is IST (Asia/Kolkata)."""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta, timezone

IST_OFFSET = timedelta(minutes=330)  # +05:30, no DST
IST = timezone(IST_OFFSET)


def _as_dt(d) -> datetime | None:
    if d is None or d == "":
        return None
    if isinstance(d, datetime):
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)
    if isinstance(d, date):
        return None
    s = str(d).strip().replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s)
    except ValueError:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def to_ist(d: datetime | None = None) -> datetime:
    d = d or datetime.now(timezone.utc)
    return _as_dt(d).astimezone(IST)


def ist_date_key(d: datetime | None = None) -> str:
    """YYYY-MM-DD for the IST calendar day of `d`."""
    return to_ist(d).strftime("%Y-%m-%d")


def format_date(d) -> str:
    """DD-MM-YYYY. A plain date (a Postgres `date`) is shown as-is, no tz shift."""
    if d is None or d == "":
        return ""
    if isinstance(d, date) and not isinstance(d, datetime):
        return d.strftime("%d-%m-%Y")
    if isinstance(d, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", d):
        y, m, dd = d.split("-")
        return f"{dd}-{m}-{y}"
    dt = _as_dt(d)
    return dt.astimezone(IST).strftime("%d-%m-%Y") if dt else ""


def format_date_time(d) -> str:
    """DD-MM-YYYY, HH:mm (24h, IST)."""
    dt = _as_dt(d)
    return dt.astimezone(IST).strftime("%d-%m-%Y, %H:%M") if dt else ""


def ist_to_utc(date_str, time_str=None, end_of_day: bool = False) -> datetime | None:
    """A UTC instant from an IST wall-clock date (YYYY-MM-DD, DD/MM/YYYY or DD-MM-YYYY) + time."""
    if not date_str:
        return None
    s = str(date_str).strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", s):
        y, m, d = map(int, s.split("-"))
    elif re.fullmatch(r"\d{2}/\d{2}/\d{4}", s):
        d, m, y = map(int, s.split("/"))
    elif re.fullmatch(r"\d{2}-\d{2}-\d{4}", s):
        d, m, y = map(int, s.split("-"))
    else:
        return None
    hh, mi, ss = (23, 59, 59) if end_of_day else (0, 0, 0)
    t = str(time_str or "").strip()
    if t:
        ampm = re.fullmatch(r"(\d{1,2}):(\d{2})\s*([AaPp])[Mm]?", t)
        h24 = re.fullmatch(r"(\d{1,2}):(\d{2})", t)
        if ampm:
            hh = int(ampm.group(1)) % 12 + (12 if ampm.group(3) in "Pp" else 0)
            mi = int(ampm.group(2))
        elif h24:
            hh, mi = int(h24.group(1)), int(h24.group(2))
    try:
        return datetime(y, m, d, hh, mi, ss, tzinfo=IST).astimezone(timezone.utc)
    except ValueError:
        return None


def ist_range_start(kind: str, ref: datetime | None = None) -> datetime:
    """Start (UTC instant) of the IST day/week/month/year containing `ref`."""
    p = to_ist(ref)
    if kind == "day":
        start = p.replace(hour=0, minute=0, second=0, microsecond=0)
    elif kind == "month":
        start = p.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    elif kind == "year":
        start = p.replace(month=1, day=1, hour=0, minute=0, second=0, microsecond=0)
    elif kind == "week":  # Monday
        start = p.replace(hour=0, minute=0, second=0, microsecond=0) - timedelta(days=p.weekday())
    else:
        raise ValueError(f"unknown range {kind}")
    return start.astimezone(timezone.utc)
