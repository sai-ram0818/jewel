"""Certificate item codes: BASE@COLOUR@attrs, e.g. GEM@E-F@ut.

Only "ut" (Untreated) was seen in the reference recording; the other abbreviations are assumptions
and live in ATTRIBUTES so they are easy to change."""
from __future__ import annotations

import re

# Main codes and the report type each one implies.
MAIN_CODES = {"ART": "JD", "DIA": "LD", "GEM": "GS", "RDR": "RD"}

# key -> (label, abbreviation)
ATTRIBUTES = {
    "untreated": ("Untreated", "ut"),
    "mounted": ("Mounted", "mt"),
    "bangkok": ("Bangkok", "bk"),
    "cats_eye": ("Cat's Eye", "ce"),
    "synthetic": ("Synthetic", "sy"),
    "bead": ("Bead", "bd"),
    "heated": ("Heated", "ht"),
}

_BASE_OK = re.compile(r"^[A-Za-z0-9_-]{1,12}$")


def is_valid_base(v) -> bool:
    return bool(_BASE_OK.match(str(v or "")))


class ItemCodeError(ValueError):
    pass


def clean_colour(colour) -> str:
    c = re.sub(r"\s+", "", str(colour or ""))
    if "@" in c:
        raise ItemCodeError("Colour cannot contain @")
    return c[:20]


def build_item_code(base, colour="", attributes=()) -> str:
    """GEM + E-F + [untreated] -> GEM@E-F@ut. Empty parts are dropped from the right:
    GEM@E-F, GEM@@ut (attributes but no colour), GEM."""
    base = str(base or "").strip()
    if not _BASE_OK.match(base):
        raise ItemCodeError("Pick a code first")
    keys = []
    for a in attributes or ():
        if a not in ATTRIBUTES:
            raise ItemCodeError(f"Unknown attribute: {a}")
        if a not in keys:
            keys.append(a)
    # Stable order, so the same ticks always give the same code.
    keys.sort(key=list(ATTRIBUTES).index)
    attrs = ",".join(ATTRIBUTES[k][1] for k in keys)
    col = clean_colour(colour)
    if attrs:
        return f"{base}@{col}@{attrs}"
    return f"{base}@{col}" if col else base


def normalize_base(base) -> str:
    """Main codes are upper-case; saved codes keep the case they were saved in."""
    b = str(base or "").strip()
    return b.upper() if b.upper() in MAIN_CODES else b
