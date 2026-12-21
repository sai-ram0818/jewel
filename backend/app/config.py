"""Settings: .env for secrets/infra, config.json for the store (admins, gold rates).

Real environment variables always win over .env, so Render's dashboard settings
override anything checked in locally.
"""
from __future__ import annotations

import json
import os
import shutil
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BACKEND_DIR / ".env", override=False)

PROD = os.getenv("ENV", os.getenv("NODE_ENV", "")).lower() == "production"
DATA_DIR = Path(os.getenv("DATA_DIR") or BACKEND_DIR / "data")
DATA_DIR.mkdir(parents=True, exist_ok=True)

DATABASE_URL = os.getenv("DATABASE_URL") or os.getenv("NEONDB_URL") or os.getenv("NEON_DATABASE_URL") or ""
PORT = int(os.getenv("PORT", "8000"))
TZ_IST = "Asia/Kolkata"
# Where the React app is served. QR codes and WhatsApp links point here (/cert/<no>).
PUBLIC_BASE_URL = (os.getenv("PUBLIC_BASE_URL") or "http://localhost:5173").rstrip("/")
UPLOAD_DIR = Path(os.getenv("UPLOAD_DIR") or DATA_DIR / "lab-uploads")
STORE_UPLOAD_DIR = Path(os.getenv("STORE_UPLOAD_DIR") or DATA_DIR / "uploads")
SQLITE_PATH = Path(os.getenv("SQLITE_PATH") or DATA_DIR / "sairam.db")
# Sign-ins never time out on their own: each visit pushes the expiry forward again, so a
# device stays signed in until its user signs out (or an admin removes it). 400 days is the
# longest cookie lifetime browsers accept; only a device left unused that long is signed out.
SESSION_DAYS = 400
SESSION_REFRESH_SECONDS = 6 * 3600  # how often a visit renews the cookie / records "last seen"
# Storage allowance shown in Administration -> Storage (Neon free plan = 512 MB). Display only; nothing enforces it.
STORAGE_LIMIT_MB = int(os.getenv("STORAGE_LIMIT_MB", "512"))
PG_POOL_MAX = int(os.getenv("PG_POOL_MAX", "20"))
# Comma-separated list of browser origins allowed to call the API directly
# (only needed when the frontend does NOT proxy /api through Vercel rewrites).
ALLOWED_ORIGINS = [o.strip().rstrip("/") for o in os.getenv("ALLOWED_ORIGINS", "").split(",") if o.strip()]

# ------------------------------------------------------------- config.json
CONFIG_PATH = BACKEND_DIR / "config.json"
if not CONFIG_PATH.exists() and (BACKEND_DIR / "config.example.json").exists():
    shutil.copyfile(BACKEND_DIR / "config.example.json", CONFIG_PATH)
CONFIG: dict = json.loads(CONFIG_PATH.read_text(encoding="utf-8")) if CONFIG_PATH.exists() else {}

# On hosts where config.json cannot be committed, the whole file may be given as an env var.
if os.getenv("STORE_CONFIG_JSON"):
    CONFIG = json.loads(os.environ["STORE_CONFIG_JSON"])

DEFAULT_CC = str(CONFIG.get("defaultCountryCode") or "91")
GOLD_RATES: dict = CONFIG.get("goldRates") or {"24K": 12850, "22K": 11780, "18K": 9640, "Silver": 165}
DOC_NO_START = int(CONFIG.get("docNoStart") or 1000001)


def _seed_admins() -> list[dict]:
    out = []
    for a in CONFIG.get("admins") or []:
        if not isinstance(a, dict) or not a.get("email"):
            continue
        pw = str(a.get("password") or "")
        if pw and len(pw) < 8:
            print(f"  ! Admin {a['email']}: password under 8 chars ignored; this account signs in with email codes only")
            pw = ""
        out.append({
            "email": str(a["email"]).strip().lower(),
            "name": a.get("name") or a["email"],
            "password": pw,  # empty = email-code (OTP) sign-in only
        })
    return out


SEED_ADMINS = _seed_admins()

# Email codes (OTP) are sent with Resend. RESEND_FROM must be on a domain verified in Resend;
# the default sandbox sender only delivers to the Resend account owner's own address.
RESEND_API_KEY = os.getenv("RESEND_API_KEY", "").strip()
RESEND_FROM = os.getenv("RESEND_FROM", "IGI <onboarding@resend.dev>").strip()
