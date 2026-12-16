import pytest
from app.lib.print_list import PrintListError, parse_print_list, sheet_counts


def test_list_not_range():
    assert parse_print_list("4073-4074") == [(4073, False), (4074, False)]


def test_repeat_empty_mix():
    assert parse_print_list("4073*2-0-4074") == [(4073, False), (4073, False), (None, False), (4074, False)]


def test_reuse_partial_sheet():
    assert parse_print_list("0-0-4073") == [(None, False), (None, False), (4073, False)]


def test_back_and_range():
    assert parse_print_list("4073b") == [(4073, True)]
    assert parse_print_list("4073..4075") == [(4073, False), (4074, False), (4075, False)]
    assert parse_print_list("4073b*2") == [(4073, True), (4073, True)]


@pytest.mark.parametrize("bad", ["", "abc", "4073--4074", "4073-", "4073*0", "0b", "4080..4073", "0..5", "4073,4074"])
def test_invalid(bad):
    with pytest.raises(PrintListError):
        parse_print_list(bad)


def test_error_names_item():
    with pytest.raises(PrintListError, match="x12"):
        parse_print_list("4073-x12")


def test_cap():
    with pytest.raises(PrintListError):
        parse_print_list("1..201")
    assert len(parse_print_list("1..200")) == 200


def test_eleven_cards_two_sheets():
    assert sheet_counts(parse_print_list("1..11"), 8)["sheets"] == 2
