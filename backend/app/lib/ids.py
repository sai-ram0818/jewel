"""Identifier formats (spec section 5). These must match the legacy system exactly."""
from __future__ import annotations

import secrets

from .dates import to_ist

ALPAX_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"


def cert_no(cert_prefix: str, serial_no: int, created_at=None) -> str:
    """80J + 00326 + 26 + 12 -> 80J003262612 (YY/MM = creation month, IST)."""
    p = to_ist(created_at)
    return f"{cert_prefix}{int(serial_no):05d}{p.year % 100:02d}{p.month:02d}"


def long_code(lab_code: str, serial_no: int, suffix: str = "ART", created_at=None, random4: int | None = None) -> str:
    """IGI2V + 20261203 + 8022 + 326 + ART -> IGI2V202612038022326ART"""
    p = to_ist(created_at)
    rnd = random4 if random4 is not None else secrets.randbelow(10000)
    return f"{lab_code}{p.year}{p.month:02d}{p.day:02d}{int(rnd):04d}{int(serial_no):03d}{suffix}"


def alpax_code() -> str:
    """5 random uppercase alphanumerics, e.g. FAJQF. Uniqueness is checked by the caller."""
    return "".join(secrets.choice(ALPAX_ALPHABET) for _ in range(5))


def customer_code(lab_code: str, customer_id: int) -> str:
    """IGI2V38USR"""
    return f"{lab_code}{customer_id}USR"


def suffix_for(lab: dict | None, report_type: str) -> str:
    return ((lab or {}).get("suffix_map") or {}).get(report_type) or "ART"
