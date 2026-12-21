"""Authenticator-app second factor for store admins. The secret is encrypted at rest when
TOTP_ENCRYPTION_KEY (a Fernet key) is set; otherwise it is stored as is. Never returned by any API after setup."""
from __future__ import annotations

import json
import os

from ..lib import totp
from ..store_db import store


def _fernet():
    key = os.getenv("TOTP_ENCRYPTION_KEY", "").strip()
    if not key:
        return None
    from cryptography.fernet import Fernet
    return Fernet(key.encode())


def seal(secret: str) -> str:
    f = _fernet()
    return "f1:" + f.encrypt(secret.encode()).decode() if f else "p:" + secret


def unseal(stored: str | None) -> str | None:
    if not stored:
        return None
    kind, _, val = stored.partition(":")
    if kind == "p":
        return val
    if kind == "f1":
        f = _fernet()
        if not f:
            print("2FA secret is encrypted but TOTP_ENCRYPTION_KEY is not set")
            return None
        try:
            return f.decrypt(val.encode()).decode()
        except Exception:  # noqa: BLE001 - wrong key: fail closed
            return None
    return None


def row(admin_id: int) -> dict | None:
    return store.get("SELECT id, email, name, totp_secret, totp_enabled, totp_last_step, totp_recovery FROM admins WHERE id = ?", admin_id)


def is_enabled(a: dict | None) -> bool:
    return bool(a and a.get("totp_enabled"))


def recovery_hashes(a: dict) -> list[str]:
    try:
        return list(json.loads(a.get("totp_recovery") or "[]"))
    except ValueError:
        return []


def check(a: dict, code) -> str | None:
    """'totp' or 'recovery' when the code is valid (and is now used up), else None."""
    secret = unseal(a.get("totp_secret"))
    if secret:
        step = totp.verify(secret, code, a.get("totp_last_step"))
        if step is not None:
            # The WHERE clause makes one code work once, even for two simultaneous requests.
            took = store.run("UPDATE admins SET totp_last_step = ? WHERE id = ? AND (totp_last_step IS NULL OR totp_last_step < ?)",
                             step, a["id"], step)
            return "totp" if took else None
    hashes = recovery_hashes(a)
    h = totp.hash_recovery(code)
    if len(totp.normalize_recovery(code)) == 10 and h in hashes:
        left = [x for x in hashes if x != h]
        took = store.run("UPDATE admins SET totp_recovery = ? WHERE id = ? AND totp_recovery = ?",
                         json.dumps(left), a["id"], a.get("totp_recovery"))
        return "recovery" if took else None
    return None


def issue_recovery(admin_id: int) -> list[str]:
    codes = totp.new_recovery_codes()
    store.run("UPDATE admins SET totp_recovery = ? WHERE id = ?", json.dumps([totp.hash_recovery(c) for c in codes]), admin_id)
    return codes
