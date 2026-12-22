"""Identifier formats (spec section 5)."""
from __future__ import annotations

import secrets

from .dates import to_ist

ALPAX_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
CERT_SEQ_START = 110


def cert_no(created_at=None, seq: int = 1) -> str:
    """10K + a 5 digit zero-padded running number (from 110) + YY, e.g. 10K00110 + 26 = 10K0011026 (2026).
    The running number goes up by one for every certificate (the caller supplies the next one)."""
    p = to_ist(created_at)
    return f"10K{max(int(seq), CERT_SEQ_START):05d}{p.year % 100:02d}"


def long_code(lab_code: str, serial_no: int, suffix: str = "ART", created_at=None, random4: int | None = None) -> str:
    """SJ + 20261204 + 1112 + 327 + ART -> SJ202612041112327ART"""
    p = to_ist(created_at)
    rnd = random4 if random4 is not None else secrets.randbelow(10000)
    return f"{lab_code}{p.year}{p.month:02d}{p.day:02d}{int(rnd):04d}{int(serial_no):03d}{suffix}"


def alpax_code() -> str:
    """5 random uppercase alphanumerics, e.g. FAJQF. Uniqueness is checked by the caller."""
    return "".join(secrets.choice(ALPAX_ALPHABET) for _ in range(5))


def customer_code(lab_code: str, customer_id: int) -> str:
    """SJ38USR"""
    return f"{lab_code}{customer_id}USR"


def suffix_for(lab: dict | None, report_type: str) -> str:
    return ((lab or {}).get("suffix_map") or {}).get(report_type) or "ART"
