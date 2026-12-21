from datetime import datetime, timezone

import pytest
from app.errors import HttpError
from app.lib.cleanup import cert_count, inbox_window, months_ago, parse_keep

NOW = datetime(2026, 12, 31, 10, 0, tzinfo=timezone.utc)


def test_months_ago_clamps_day():
    assert months_ago(NOW, 1) == datetime(2026, 11, 30, 10, 0, tzinfo=timezone.utc)
    assert months_ago(NOW, 12) == datetime(2025, 12, 31, 10, 0, tzinfo=timezone.utc)
    assert months_ago(datetime(2026, 3, 31, tzinfo=timezone.utc), 1) == datetime(2026, 2, 28, tzinfo=timezone.utc)


def test_inbox_window():
    assert inbox_window("none", NOW, None) is None
    assert inbox_window("oldest", NOW, None) is None
    s, e = inbox_window("oldest", NOW, datetime(2026, 12, 15, tzinfo=timezone.utc))
    assert s == datetime(2026, 12, 1, tzinfo=timezone.utc) and e == datetime(2027, 1, 1, tzinfo=timezone.utc)
    s, e = inbox_window("oldest", NOW, datetime(2026, 3, 9, tzinfo=timezone.utc))
    assert e == datetime(2026, 4, 1, tzinfo=timezone.utc)
    assert inbox_window("6", NOW, None)[1] == datetime(2026, 6, 30, 10, 0, tzinfo=timezone.utc)


def test_validation():
    assert parse_keep(None) == "none"
    with pytest.raises(HttpError):
        parse_keep("1")
    assert cert_count("5") == 5
    for bad in ("0", "101", "x", None):
        with pytest.raises(HttpError):
            cert_count(bad)
