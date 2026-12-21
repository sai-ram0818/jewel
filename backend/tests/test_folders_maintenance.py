from datetime import date

import pytest
from app.errors import HttpError
from app.lib.folders import clean_folder, clean_prefix, ordered_names
from app.lib.maintenance_due import maintenance_status


def test_clean_folder():
    assert clean_folder("  Nov  batch/2 ") == "Nov batch 2"
    assert clean_folder(None) == ""
    assert len(clean_folder("x" * 200)) == 60


def test_ordered_names_keep_extension():
    assert ordered_names(["a.JPG", "b.png", "c"], "Ring-", 8) == ["Ring-008.jpg", "Ring-009.png", "Ring-010.jpg"]


def test_prefix_and_start_validation():
    assert clean_prefix(" A/B ") == "AB"
    with pytest.raises(HttpError):
        clean_prefix("///")
    with pytest.raises(HttpError):
        ordered_names(["a.jpg"], "x", -1)


def test_maintenance_status():
    t = date(2026, 12, 21)
    assert maintenance_status(None, t)["state"] == "none"
    assert maintenance_status(date(2026, 12, 31), t) == {"due": "2026-12-31", "days_left": 10, "state": "soon"}
    assert maintenance_status(date(2027, 6, 1), t)["state"] == "ok"
    assert maintenance_status(date(2026, 12, 1), t)["state"] == "overdue"
