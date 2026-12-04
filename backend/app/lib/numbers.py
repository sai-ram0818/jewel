"""The "Numbers e.g. 12,20-30,>5" mini-language for filtering on serial_no (section 6.2).

Grammar: comma-separated terms; each is N, A-B (inclusive), >N, <N, >=N, <=N.
Terms are OR-ed. Invalid input raises FilterError (the route turns it into a 400)."""
from __future__ import annotations

import re


class FilterError(Exception):
    status = 400


def parse_numbers_filter(raw: str | None, column: str = "serial_no") -> tuple[str, list[int]] | None:
    """Returns (sql, params) using %s placeholders, or None when the input is empty."""
    text = str(raw or "").strip()
    if not text:
        return None
    clauses: list[str] = []
    params: list[int] = []
    for term in text.split(","):
        t = term.strip()
        if not t:
            continue
        m = re.fullmatch(r"(>=|<=|>|<)\s*(\d+)", t)
        if m:
            clauses.append(f"{column} {m.group(1)} %s")
            params.append(int(m.group(2)))
            continue
        m = re.fullmatch(r"(\d+)\s*-\s*(\d+)", t)
        if m:
            a, b = int(m.group(1)), int(m.group(2))
            clauses.append(f"{column} BETWEEN %s AND %s")
            params += [min(a, b), max(a, b)]
            continue
        if re.fullmatch(r"\d+", t):
            clauses.append(f"{column} = %s")
            params.append(int(t))
            continue
        raise FilterError(f'Invalid number filter: "{t}". Use e.g. 12,20-30,>5')
    if not clauses:
        return None
    return f"({' OR '.join(clauses)})", params
