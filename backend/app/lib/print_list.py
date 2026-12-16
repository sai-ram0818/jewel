"""Print-list syntax (pure, no I/O).  Items are joined by "-":

    4073-4074   certificates 4073 and 4074 (a list, NOT a range)
    4073*2      4073 twice
    0           leave one position empty
    4073b       the back of 4073
    4073..4080  every certificate from 4073 to 4080
Combinations such as 4073b*2 work. Returns [(short_code | None, back)], None = empty slot."""
from __future__ import annotations

import re

MAX_CARDS = 200


class PrintListError(ValueError):
    pass


_ITEM = re.compile(r"^(\d+)(?:\.\.(\d+))?(b)?(?:\*(\d+))?$", re.I)


def parse_print_list(text: str, max_cards: int = MAX_CARDS) -> list[tuple[int | None, bool]]:
    raw = (text or "").strip()
    if not raw:
        raise PrintListError("Enter at least one certificate number.")
    out: list[tuple[int | None, bool]] = []
    for part in raw.split("-"):
        item = part.strip().replace(" ", "")
        if not item:
            raise PrintListError("There is an empty item in the list (check for a doubled or trailing '-').")
        m = _ITEM.match(item)
        if not m:
            raise PrintListError(f"“{item}” is not valid. Use numbers like 4073, 4073*2, 4073b, 4073..4080 or 0.")
        a, b, back, times = int(m[1]), m[2], bool(m[3]), int(m[4]) if m[4] else 1
        if times < 1 or times > max_cards:
            raise PrintListError(f"“{item}”: the repeat count must be between 1 and {max_cards}.")
        if b is not None:
            hi = int(b)
            if hi < a:
                raise PrintListError(f"“{item}”: the range runs backwards.")
            if hi - a + 1 > max_cards:
                raise PrintListError(f"“{item}”: a range can hold at most {max_cards} certificates.")
            codes = list(range(a, hi + 1))
        else:
            codes = [a]
        if a == 0 and b is None:
            if back:
                raise PrintListError("“0” is an empty position; it has no back.")
            out += [(None, False)] * times
            continue
        if a == 0:
            raise PrintListError(f"“{item}”: ranges start at 1 or higher.")
        for _ in range(times):
            out += [(code, back) for code in codes]
        if len(out) > max_cards:
            raise PrintListError(f"One print job can hold at most {max_cards} cards.")
    if len(out) > max_cards:
        raise PrintListError(f"One print job can hold at most {max_cards} cards.")
    return out


def format_print_list(items: list[tuple[int | None, bool]]) -> str:
    return "-".join("0" if c is None else f"{c}{'b' if b else ''}" for c, b in items)


def sheet_counts(items, per_sheet: int) -> dict:
    n = len(items)
    sheets = -(-n // per_sheet) if n else 0
    return {"cards": sum(1 for c, _ in items if c is not None), "positions": n, "sheets": sheets}
