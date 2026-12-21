import pytest
from app.lib.item_codes import ItemCodeError, build_item_code, clean_colour, normalize_base


def test_reference_example():
    assert build_item_code("GEM", "E-F", ["untreated"]) == "GEM@E-F@ut"


def test_drops_empty_parts():
    assert build_item_code("GEM") == "GEM"
    assert build_item_code("GEM", "E-F") == "GEM@E-F"
    assert build_item_code("GEM", "", ["untreated"]) == "GEM@@ut"


def test_attribute_order_is_stable_and_deduped():
    assert build_item_code("GEM", "", ["heated", "untreated", "heated"]) == "GEM@@ut,ht"


def test_colour_spaces_removed_and_at_rejected():
    assert clean_colour(" E - F ") == "E-F"
    with pytest.raises(ItemCodeError):
        clean_colour("E@F")


def test_bad_inputs():
    with pytest.raises(ItemCodeError):
        build_item_code("", "E")
    with pytest.raises(ItemCodeError):
        build_item_code("GEM", "", ["nope"])


def test_normalize_base():
    assert normalize_base("gem") == "GEM"
    assert normalize_base("amy") == "amy"


def test_codes_with_spaces_and_defaults():
    from app.lib.item_codes import DEFAULT_SAVED_CODES, default_report_type, is_valid_base, long_code_suffix
    assert build_item_code("Red Coral", "E-F", ["untreated"]) == "Red Coral@E-F@ut"
    assert long_code_suffix("Red Coral") == "REDCORAL" and long_code_suffix("R10") == "R10"
    assert all(is_valid_base(c) for c in DEFAULT_SAVED_CODES) and len(DEFAULT_SAVED_CODES) == 52
    assert not is_valid_base("a@b") and not is_valid_base("") and not is_valid_base(" x")
    assert default_report_type("R12") == "RD" and default_report_type("Ruby") == "GS" and default_report_type("gem") == "GS"
    assert default_report_type("ART") == "JD" and default_report_type("rdr") == "RD"
