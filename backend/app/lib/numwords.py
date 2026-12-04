"""Number -> Indian-English words, title case (spec section 8.5).

1 -> One, 14 -> Fourteen, 562 -> Five Hundred and Sixty-Two,
120000 -> One Lakh Twenty Thousand. Supports up to 99,99,99,999."""
from __future__ import annotations

import math

ONES = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine",
        "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
        "Eighteen", "Nineteen"]
TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]


def under_hundred(n: int) -> str:
    if n < 20:
        return ONES[n]
    t, r = TENS[n // 10], n % 10
    return f"{t}-{ONES[r]}" if r else t


def under_thousand(n: int) -> str:
    if n < 100:
        return under_hundred(n)
    h = f"{ONES[n // 100]} Hundred"
    r = n % 100
    return f"{h} and {under_hundred(r)}" if r else h


def number_to_words(value) -> str:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return ""
    if not math.isfinite(f):
        return ""
    n = int(f)
    if n == 0:
        return "Zero"
    neg = n < 0
    n = abs(n)
    parts = []
    crore, n = divmod(n, 10_000_000)
    if crore:
        parts.append(f"{under_thousand(crore)} Crore")
    lakh, n = divmod(n, 100_000)
    if lakh:
        parts.append(f"{under_hundred(lakh)} Lakh")
    thousand, n = divmod(n, 1000)
    if thousand:
        parts.append(f"{under_hundred(thousand)} Thousand")
    if n:
        parts.append(under_thousand(n))
    out = " ".join(parts)
    return f"Minus {out}" if neg else out
