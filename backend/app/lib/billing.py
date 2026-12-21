"""Money rules for invoices and payments (no database). Amounts are Decimal, in rupees, to the paisa."""
from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from ..errors import bad_request

CENT = Decimal("0.01")
MAX_AMOUNT = Decimal("10000000")  # 1 crore per item
PAYMENT_MODES = ("Cash", "UPI", "Card", "Bank transfer", "Cheque")


def to_money(value, what: str = "Amount", allow_none: bool = False) -> Decimal | None:
    """A non-negative amount rounded to 0.01. Blank is None when allowed."""
    t = str(value if value is not None else "").strip().replace(",", "")
    if t == "":
        if allow_none:
            return None
        raise bad_request(f"Enter the {what.lower()}")
    try:
        d = Decimal(t)
    except InvalidOperation:
        raise bad_request(f"{what} must be a number")
    if not d.is_finite() or d < 0:
        raise bad_request(f"{what} cannot be negative")
    if d > MAX_AMOUNT:
        raise bad_request(f"{what} is too large")
    return d.quantize(CENT, ROUND_HALF_UP)


def invoice_totals(amounts: list[Decimal], gst_rate, discount, in_state: bool) -> dict:
    """GST is charged on (subtotal - discount). In-state splits it into CGST + SGST that add up exactly."""
    rate = Decimal(str(gst_rate if gst_rate not in (None, "") else 18))
    if rate < 0 or rate > 100:
        raise bad_request("GST rate must be between 0 and 100")
    subtotal = sum(amounts, Decimal("0")).quantize(CENT)
    disc = to_money(discount, "Discount", allow_none=True) or Decimal("0.00")
    if disc > subtotal:
        raise bad_request("The discount cannot be more than the subtotal")
    taxable = subtotal - disc
    tax = (taxable * rate / 100).quantize(CENT, ROUND_HALF_UP)
    if in_state:
        sgst = (tax / 2).quantize(CENT, ROUND_HALF_UP)
        cgst, igst = tax - sgst, Decimal("0.00")
    else:
        cgst = sgst = Decimal("0.00")
        igst = tax
    return {"subtotal": subtotal, "discount": disc, "taxable": taxable, "gst_rate": rate,
            "cgst": cgst, "sgst": sgst, "igst": igst, "total": taxable + tax}


def payment_status(total: Decimal, paid: Decimal) -> str:
    if paid <= 0:
        return "issued"
    return "paid" if paid >= total else "partial"


def check_payment(amount: Decimal, total: Decimal, paid: Decimal) -> None:
    if amount <= 0:
        raise bad_request("Enter an amount above zero")
    if amount > total - paid:
        raise bad_request(f"That is more than the balance of Rs. {total - paid:.2f}")
