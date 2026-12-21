"""Photo-folder names and "rename in order" (no database)."""
from __future__ import annotations

import os
import re

from ..errors import bad_request

MAX_FOLDER = 60


def clean_folder(value) -> str:
    """A folder name: trimmed, single spaces, no slashes or control characters. '' means Unfiled."""
    t = re.sub(r"[\x00-\x1f\x7f/\\]", " ", str(value or ""))
    return re.sub(r"\s+", " ", t).strip()[:MAX_FOLDER]


def clean_prefix(value) -> str:
    t = re.sub(r"[\x00-\x1f\x7f/\\:*?\"<>|]", "", str(value or "")).strip()
    if not t or len(t) > 40:
        raise bad_request("Enter a name prefix of up to 40 characters")
    return t


def ordered_names(old_names: list[str], prefix: str, start: int, pad: int = 3) -> list[str]:
    """Prefix + running number, keeping each file's extension: ['a.jpg','b.png'], 'Ring-', 1 -> Ring-001.jpg, Ring-002.png."""
    if start < 0 or start > 999_999:
        raise bad_request("Start number must be between 0 and 999999")
    out = []
    for i, old in enumerate(old_names):
        ext = os.path.splitext(old or "")[1].lower()
        ext = ext if re.fullmatch(r"\.[a-z0-9]{1,5}", ext) else ".jpg"
        out.append(f"{prefix}{start + i:0{pad}d}{ext}")
    return out
