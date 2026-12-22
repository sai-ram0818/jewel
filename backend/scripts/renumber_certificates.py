"""One-time: give every certificate that is not yet in the new format (10K + 5 digit number from 00110 + YY)
a new report number, oldest first, so they continue the same running sequence.

Run from backend/ (uses the database in .env):

    python -m scripts.renumber_certificates            # dry run: shows the old -> new mapping, changes nothing
    python -m scripts.renumber_certificates --apply    # writes the mapping CSV, then renumbers in one transaction

Certificates already in the new format keep their number and are counted first, so running it twice is harmless.
The old -> new mapping is saved to renumber_map_<timestamp>.csv (old printed cards / QR codes that carry
the old number stop resolving, so keep it)."""
from __future__ import annotations

import argparse
import csv
import re
import sys
from datetime import datetime
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from app import db  # noqa: E402
from app.lib.ids import CERT_SEQ_START, cert_no  # noqa: E402

NEW = re.compile(r"^10K(\d{5})(\d{2})$")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--apply", action="store_true")
    args = ap.parse_args()

    rows = db.query("SELECT id, lab_id, cert_no, created_at FROM certificates ORDER BY created_at, id")
    done = [int(m.group(1)) for r in rows if (m := NEW.match(r["cert_no"]))]
    nxt = max([CERT_SEQ_START - 1] + done) + 1
    todo = [r for r in rows if not NEW.match(r["cert_no"])]
    plan = []
    for r in todo:
        plan.append((r["id"], r["cert_no"], cert_no(r["created_at"], nxt)))
        nxt += 1
    print(f"{len(rows)} certificates, {len(done)} already new format, {len(plan)} to renumber")
    for _id, old, new in plan[:10]:
        print(f"  {old} -> {new}")
    if len(plan) > 10:
        print(f"  ... last: {plan[-1][1]} -> {plan[-1][2]}")
    if not args.apply or not plan:
        print("dry run - nothing changed" if not args.apply else "nothing to do")
        return

    out = BACKEND / f"renumber_map_{datetime.now():%Y%m%d_%H%M%S}.csv"
    with out.open("w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["certificate_id", "old_cert_no", "new_cert_no"])
        w.writerows(plan)
    print("mapping saved to", out)
    with db.tx() as conn:
        conn.execute("SELECT pg_advisory_xact_lock(90100)")
        for _id, _old, new in plan:
            conn.execute("UPDATE certificates SET cert_no = %s WHERE id = %s", [new, _id])
    print("renumbered", len(plan))


if __name__ == "__main__":
    main()
