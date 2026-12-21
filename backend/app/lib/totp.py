"""Authenticator-app codes (RFC 6238, SHA-1, 6 digits, 30 s) and recovery codes. Standard library only."""
from __future__ import annotations

import base64
import hashlib
import hmac
import secrets
import struct
import time
from urllib.parse import quote

STEP = 30
DIGITS = 6
WINDOW = 1  # accept one step either side, for clock drift
RECOVERY_COUNT = 10
_RECOVERY_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"  # no look-alike characters


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret: str) -> bytes:
    s = str(secret or "").replace(" ", "").upper()
    return base64.b32decode(s + "=" * (-len(s) % 8))


def code_at(secret: str, step: int, digits: int = DIGITS) -> str:
    mac = hmac.new(_key(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    off = mac[-1] & 0x0F
    n = (struct.unpack(">I", mac[off:off + 4])[0] & 0x7FFFFFFF) % (10 ** digits)
    return f"{n:0{digits}d}"


def verify(secret: str, code, last_step: int | None = None, now: float | None = None) -> int | None:
    """The matching time step, or None. A step at or before last_step is refused, so one code works once."""
    c = "".join(ch for ch in str(code or "") if ch.isdigit())
    if len(c) != DIGITS:
        return None
    cur = int((time.time() if now is None else now) // STEP)
    hit = None
    for step in range(cur - WINDOW, cur + WINDOW + 1):  # no early exit: same work for every guess
        if hmac.compare_digest(code_at(secret, step), c) and hit is None:
            hit = step
    if hit is None or (last_step is not None and hit <= last_step):
        return None
    return hit


def otpauth_uri(secret: str, account: str, issuer: str = "IGI") -> str:
    return (f"otpauth://totp/{quote(issuer)}:{quote(account)}?secret={secret}&issuer={quote(issuer)}"
            f"&algorithm=SHA1&digits={DIGITS}&period={STEP}")


def new_recovery_codes(n: int = RECOVERY_COUNT) -> list[str]:
    def one():
        raw = "".join(secrets.choice(_RECOVERY_ALPHABET) for _ in range(10))
        return raw[:5] + "-" + raw[5:]
    return [one() for _ in range(n)]


def normalize_recovery(code) -> str:
    return "".join(ch for ch in str(code or "").lower() if ch.isalnum())


def hash_recovery(code) -> str:
    return hashlib.sha256(("recovery:" + normalize_recovery(code)).encode()).hexdigest()
