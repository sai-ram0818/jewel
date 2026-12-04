"""Small request helpers: value coercion, pagination, phone/email normalisers."""
from __future__ import annotations

import math
import re

from ..errors import bad_request


def s(v) -> str:
    """str(v).strip(), with None -> ''."""
    if v is None:
        return ""
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def nil_if_empty(v):
    t = s(v)
    return None if t == "" else t


def num_or_null(v) -> float | None:
    t = s(v)
    if t == "":
        return None
    try:
        n = float(t)
    except ValueError:
        return None
    return n if math.isfinite(n) else None


def int_or_null(v) -> int | None:
    n = num_or_null(v)
    return None if n is None else int(n)


def to_int(v, default: int = 0) -> int:
    n = num_or_null(v)
    return int(n) if n is not None else default


def truthy(v) -> bool:
    if isinstance(v, str):
        return v.strip().lower() not in ("", "0", "false", "no", "off")
    return bool(v)


def pagination(q, default_size: int = 50) -> tuple[int, int, int, int]:
    """(page, page_size, offset, limit) from query params."""
    page = max(1, to_int(q.get("page"), 1) or 1)
    size = min(500, max(1, to_int(q.get("page_size"), default_size) or default_size))
    return page, size, (page - 1) * size, size


def normalize_lab_phone(value, allow_foreign: bool = False) -> str:
    """Indian mobile: strip spaces/+91, require 10 digits starting 6-9."""
    t = re.sub(r"[\s\-()]", "", s(value))
    if not t:
        raise bad_request("Phone is required")
    t = re.sub(r"^\+?91", "", t)
    t = re.sub(r"^0+", "", t)
    if re.fullmatch(r"[6-9]\d{9}", t):
        return t
    if allow_foreign:
        digits = re.sub(r"[^\d+]", "", s(value))
        if len(re.sub(r"\D", "", digits)) >= 6:
            return digits
    raise bad_request("Enter a valid 10-digit mobile number starting with 6-9")


# ---------------------------------------------------- store normalisers
def _format_display(e164: str) -> str:
    if re.fullmatch(r"\+91\d{10}", e164):
        return f"+91 {e164[3:8]} {e164[8:]}"
    if re.fullmatch(r"\+1\d{10}", e164):
        return f"+1 {e164[2:5]} {e164[5:8]} {e164[8:]}"
    return e164


def normalize_phone(value, default_cc: str = "91") -> dict:
    """Almost any human format -> E.164 (+919876543210). Mirrors public/js/phone.js."""
    cc = re.sub(r"\D", "", str(default_cc or "91")) or "91"
    empty = {"ok": False, "error": "Please enter your mobile number."}
    if value is None:
        return empty
    text = str(value).strip()
    text = "".join(chr(ord(c) - 0xFF10 + 48) if "０" <= c <= "９" else c for c in text)
    text = "".join(chr(ord(c) - 0x0966 + 48) if "०" <= c <= "९" else c for c in text)
    cleaned = re.sub(r"[^\d+]", "", text)
    has_plus = cleaned.startswith("+")
    digits = re.sub(r"\D", "", cleaned)
    if not digits:
        return empty
    if not has_plus and digits.startswith("00"):
        has_plus, digits = True, digits[2:]
    if has_plus:
        if digits.startswith(cc + "0"):
            digits = cc + digits[len(cc):].lstrip("0")
        full = digits
    else:
        digits = digits.lstrip("0")
        if len(digits) == 10:
            full = cc + digits
        elif len(digits) == 10 + len(cc) and digits.startswith(cc):
            full = digits
        elif len(digits) < 10:
            return {"ok": False, "error": "That number looks too short. Mobile numbers have 10 digits."}
        elif len(digits) <= 15:
            full = digits
        else:
            return {"ok": False, "error": "That number looks too long. Please check it."}
    if len(full) < 8 or len(full) > 15:
        return {"ok": False, "error": "Please enter a valid mobile number."}
    if full.startswith("91"):
        if len(full) != 12:
            return {"ok": False, "error": "Indian mobile numbers have exactly 10 digits."}
        if not re.match(r"[6-9]", full[2:]):
            return {"ok": False, "error": "Indian mobile numbers start with 6, 7, 8 or 9."}
    e164 = "+" + full
    return {"ok": True, "e164": e164, "display": _format_display(e164)}


_EMAIL_RE = re.compile(
    r"^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$"
)


def normalize_email(value) -> dict:
    """Forgiving email cleanup. Mirrors public/js/email.js."""
    empty = {"ok": False, "error": "Please enter your email address."}
    if value is None:
        return empty
    t = str(value).replace("＠", "@").replace("。", ".").replace("．", ".").strip()
    t = re.sub(r"^mailto:", "", t, flags=re.I)
    t = re.sub(r"^<+|>+$", "", t)
    t = re.sub(r"\s+", "", t)
    t = re.sub(r"[.,;:]+$", "", t).lower()
    if not t:
        return empty
    if len(t) > 254:
        return {"ok": False, "error": "That email address is too long."}
    at = t.split("@")
    if len(at) < 2:
        return {"ok": False, "error": "Add the @ and your provider, e.g. name@gmail.com"}
    if len(at) > 2:
        return {"ok": False, "error": "An email address can only have one @."}
    if not at[0]:
        return {"ok": False, "error": "Add your name before the @."}
    if not re.search(r"\.[a-z]{2,}$", at[1]):
        return {"ok": False, "error": "Finish the domain, e.g. gmail.com"}
    if ".." in t or not _EMAIL_RE.match(t):
        return {"ok": False, "error": "That email doesn't look right. Please check it."}
    return {"ok": True, "email": t, "display": t}
