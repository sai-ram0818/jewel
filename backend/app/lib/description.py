"""Description Builder / "Magic Wand" (spec section 8). Pure functions, also used by
POST /api/description/build and by the unit tests."""
from __future__ import annotations

import math
import re

from .numwords import number_to_words

DEFAULT_COMMENT = "Grading & Identification as mounting permits. Description and Weights purported by the client."

# Plural list entries that read as a single item in the sentence.
SINGULAR = {"Attachments": "Attachment", "Earrings": "Earring", "Bangles": "Bangle"}

# Items that already begin with a count word: the metal goes after the count.
COUNT_WORDS = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
               "Half", "Single", "Pair"]


class BuildError(Exception):
    status = 400


def _s(v) -> str:
    return "" if v is None else str(v).strip()


def _num(s: str) -> float | None:
    try:
        n = float(s)
    except (TypeError, ValueError):
        return None
    return n if math.isfinite(n) else None


def count_of(v) -> int:
    """"" / None / 0 all mean "skip this part"."""
    n = _num(_s(v))
    return int(n) if n is not None and n > 0 else 0


def phrase_item(item: str, metal: str) -> str:
    """"One Pair of Earrings" + "Gold" -> "One Gold Pair of Earrings"."""
    words = item.split()
    m = f"{metal} " if metal else ""
    if words and words[0] in COUNT_WORDS and len(words) > 1:
        return f"{words[0]} {m}{' '.join(words[1:])}".strip()
    return f"One {m}{SINGULAR.get(item, item)}".strip()


def two_dp(v) -> str:
    """A plain number with exactly 2 decimals: 110 -> 110.00, 110.000 -> 110.00, 19.5 -> 19.50 (half-up)."""
    from decimal import ROUND_HALF_UP, Decimal
    return str(Decimal(str(v).strip()).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def stone_list(colored_count: int, gem_count: int, pcs: int, stone: str) -> str:
    """Fixed order, skip empty counts, " & " before the last part."""
    parts = []
    if colored_count > 0:
        parts.append(f"{number_to_words(colored_count)} ({colored_count}) Colored Stones")
    if gem_count > 0:
        parts.append(f"{number_to_words(gem_count)} ({gem_count}) Gemstones")
    if pcs > 0:
        parts.append(f"{number_to_words(pcs)} ({pcs}) {stone}")
    if not parts:
        return ""
    if len(parts) == 1:
        return parts[0]
    return f"{', '.join(parts[:-1])} & {parts[-1]}"


def _pick(d: dict, *keys):
    for k in keys:
        if d.get(k) is not None:
            return d.get(k)
    return None


def build_description(inp: dict | None = None, current: dict | None = None) -> dict:
    inp = inp or {}
    current = current or {}
    metal = _s(inp.get("metal"))
    item = _s(inp.get("item"))
    polish = _s(inp.get("polish"))
    weight = _s(_pick(inp, "weight_g", "weight"))
    stone = _s(inp.get("stone"))
    pcs = count_of(inp.get("pcs"))
    gem_count = count_of(_pick(inp, "gem_count", "gemCount"))
    colored_count = count_of(_pick(inp, "colored_count", "coloredCount"))
    ct_wt = _s(_pick(inp, "ct_wt", "carat_weight", "ctWt"))

    w = _num(weight)
    missing = []
    if not item:
        missing.append("Item")
    if not weight or w is None or not w > 0:
        missing.append("Gross weight (g)")
    if pcs <= 0:
        missing.append("Stone pieces count")
    if not stone:
        missing.append("Stone")
    if missing:
        err = BuildError("The magic wand needs these boxes in the Description builder: " + ", ".join(missing)
                         + ". Fill them in and press the wand again.")
        err.missing = missing
        raise err

    head = phrase_item(item, metal)
    polish_clause = f", {polish}" if polish else ""
    lst = stone_list(colored_count, gem_count, pcs, stone)
    description = f"{head}{polish_clause}, weighing in total {two_dp(weight)} g., containing {lst}."

    current_shape = _s(current.get("shape_cut"))
    shape_cut = current_shape or (f"({pcs}) Round Brilliant" if re.search("diamond", stone, re.I) else current_shape)

    return {
        "description": description,
        "shape_cut": shape_cut or "",
        "total_est_weight": ct_wt or _s(current.get("total_est_weight")),
        "comments": _s(current.get("comments")) or DEFAULT_COMMENT,
        "stone_list": lst,
    }
