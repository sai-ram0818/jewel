from decimal import Decimal as D

import pytest
from app.errors import HttpError
from app.lib.billing import check_payment, invoice_totals, payment_status, to_money


def test_to_money():
    assert to_money("1,250.5") == D("1250.50")
    assert to_money("", allow_none=True) is None
    assert to_money("0.005") == D("0.01")
    for bad in ("abc", "-1", "NaN", "Infinity", "99999999"):
        with pytest.raises(HttpError):
            to_money(bad)


def test_totals_in_state_splits_exactly():
    t = invoice_totals([D("500"), D("250.50")], 18, "50", True)
    assert t["subtotal"] == D("750.50") and t["taxable"] == D("700.50")
    assert t["cgst"] + t["sgst"] == D("126.09")           # 18% of 700.50, rounded
    assert t["total"] == D("826.59") and t["igst"] == 0


def test_totals_out_of_state_and_zero_gst():
    t = invoice_totals([D("1000")], 18, None, False)
    assert t["igst"] == D("180.00") and t["cgst"] == 0 and t["total"] == D("1180.00")
    assert invoice_totals([D("1000")], 0, None, True)["total"] == D("1000.00")


def test_discount_limits():
    with pytest.raises(HttpError):
        invoice_totals([D("100")], 18, "101", True)
    with pytest.raises(HttpError):
        invoice_totals([D("100")], 150, None, True)


def test_payments():
    assert payment_status(D("100"), D("0")) == "issued"
    assert payment_status(D("100"), D("40")) == "partial"
    assert payment_status(D("100"), D("100")) == "paid"
    check_payment(D("60"), D("100"), D("40"))
    for amt in (D("0"), D("61")):
        with pytest.raises(HttpError):
            check_payment(amt, D("100"), D("40"))
