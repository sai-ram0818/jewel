import pytest
from app.errors import HttpError
from app.lib.estimator import estimate_carats


def test_round_matches_old_formula():
    r = estimate_carats("round", 6.5, None, 3.9)
    assert r["carats"] == round(6.5 ** 2 * 3.9 * 0.0061, 3)


def test_girdle_and_correction():
    base = estimate_carats("round", 6.5, None, 3.9)["carats"]
    r = estimate_carats("round", 6.5, None, 3.9, girdle=0.3, correction_pct=-5)
    assert r["carats"] == round(6.5 ** 2 * 4.2 * 0.0061 * 0.95, 3)
    assert r["carats"] > 0 and base > 0


def test_rejects_bad_input():
    with pytest.raises(HttpError):
        estimate_carats("round", 6.5, None, 3.9, girdle=9)
    with pytest.raises(HttpError):
        estimate_carats("round", 6.5, None, 3.9, correction_pct=80)
    with pytest.raises(HttpError):
        estimate_carats("blob", 6.5, None, 3.9)
