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
