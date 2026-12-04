"""Password hashing, tokens and in-memory rate limits.

Both hash formats are byte-compatible with the Node app's crypto.scryptSync
(N=16384, r=8, p=1, 64-byte key), so existing passwords keep working:
  store admins:  "<salt hex>:<key hex>"         salt = the decoded bytes
  lab users:     "scrypt$<salt hex>$<key hex>"  salt = the hex text itself
"""
from __future__ import annotations

import hashlib
import hmac
import secrets
import threading
import time

_N, _R, _P, _KEYLEN = 16384, 8, 1, 64
_MAXMEM = 64 * 1024 * 1024


def _scrypt(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(str(password).encode(), salt=salt, n=_N, r=_R, p=_P, dklen=_KEYLEN, maxmem=_MAXMEM)


def sha256(s: str) -> str:
    return hashlib.sha256(s.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


# ----------------------------------------------------------- store admins
def hash_store_password(pw: str) -> str:
    salt = secrets.token_bytes(16)
    return salt.hex() + ":" + _scrypt(pw, salt).hex()


def verify_store_password(pw: str, stored: str) -> bool:
    salt_hex, _, key_hex = str(stored or "").partition(":")
    if not salt_hex or not key_hex:
        return False
    try:
        calc = _scrypt(pw, bytes.fromhex(salt_hex))
        want = bytes.fromhex(key_hex)
    except ValueError:
        return False
    return len(want) == len(calc) and hmac.compare_digest(want, calc)


DUMMY_STORE_HASH = hash_store_password(secrets.token_hex(12))


# -------------------------------------------------------------- lab users
def hash_lab_password(pw: str) -> str:
    salt = secrets.token_hex(16)
    return f"scrypt${salt}${_scrypt(pw, salt.encode()).hex()}"


def verify_lab_password(pw: str, stored: str) -> bool:
    if not isinstance(stored, str):
        return False
    parts = stored.split("$")
    if len(parts) != 3 or parts[0] != "scrypt" or not parts[1] or not parts[2]:
        return False
    try:
        want = bytes.fromhex(parts[2])
    except ValueError:
        return False
    got = _scrypt(pw, parts[1].encode())
    return len(got) == len(want) and hmac.compare_digest(got, want)


# ------------------------------------------------------------ rate limits
class SlidingWindow:
    """At most `max` hits per `window` seconds per key."""

    def __init__(self) -> None:
        self._hits: dict[str, list[float]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str, max_hits: int, window: float) -> bool:
        now = time.monotonic()
        with self._lock:
            arr = [t for t in self._hits.get(key, []) if now - t < window]
            if len(arr) >= max_hits:
                self._hits[key] = arr
                return False
            arr.append(now)
            self._hits[key] = arr
            if len(self._hits) > 10_000:  # keep memory bounded
                for k in [k for k, v in self._hits.items() if not v or now - v[-1] > window]:
                    self._hits.pop(k, None)
            return True
