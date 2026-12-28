import io
import json

import pytest
from app.errors import HttpError
from app.pdf import card
from app.routers import printing as routes
from app.services import printing
from PIL import Image, ImageChops

CERT = {"cert_no": "TEST123456", "description": "One Yellow Gold Ring weighing in total 5.7 g. containing (12) Natural Diamonds",
        "shape_cut": "Round Brilliant", "total_est_weight": "1.19", "color": "G-H", "clarity": "VS1-VS2", "comments": "Good"}
LONG = {**CERT, "description": "assorted coloured stones and a decorative pendant " * 8, "comments": "Hallmarked and tested as received " * 10}
LAB = {"name": "Test Lab"}
ADMIN = {"id": 1, "lab_id": 1, "role": "admin"}
STAFF = {"id": 2, "lab_id": 1, "role": "staff"}


def boxes(cert=CERT, adjust=None):
    from reportlab.pdfgen.canvas import Canvas
    c = Canvas(io.BytesIO(), pagesize=(card.CW, card.CH))
    return card.draw_card_front(c, 0, 0, cert, LAB, None, "https://example.com/1", "print", True, adjust=adjust)


def same(a, b):
    a, b = (Image.open(io.BytesIO(x)).convert("RGB") for x in (a, b))
    return ImageChops.difference(a, b).getbbox() is None


@pytest.mark.parametrize("part", card.PARTS)
def test_moves_only_that_part(part):
    base, moved = boxes(), boxes(adjust={part: [-1.0, 1.0]})
    for k in card.PARTS:
        d = card.MM if k == part else 0
        assert moved[k][0] == pytest.approx(base[k][0] - d), k
        assert moved[k][1] == pytest.approx(base[k][1] + d), k


@pytest.mark.parametrize("cert", [CERT, LONG])
@pytest.mark.parametrize("part", card.PARTS)
def test_parts_stay_on_the_card_at_every_limit(part, cert):
    (x0, x1), (y0, y1) = card.ADJUST_LIMITS[part]
    for dx in (x0, x1):
        for dy in (y0, y1):
            x, y, w, h = boxes(cert, {part: [dx, dy]})[part]
            assert x >= 0 and y >= 0 and x + w <= card.CW and y + h <= card.CH, (dx, dy, x, y, w, h)


@pytest.mark.parametrize("adjust", [{"photo": [-10, -5]}, {"description": [15, 5]}, {"comments": [10, -10]}])
def test_text_wraps_before_the_photo(adjust):
    assert boxes(LONG, adjust)["lines_clear"]


def test_ecopy_ignores_adjustments():
    a = card.render_card_jpeg(CERT, LAB, None, "u", "ecopy")
    assert same(a, card.render_card_jpeg(CERT, LAB, None, "u", "ecopy", adjust={"photo": [-10, 0]}))


def test_clean_adjust():
    out = printing.clean_adjust({"qr": [999, "1.234"], "nope": [1, 1], "photo": [0, 0]})
    assert out == {"qr": [card.ADJUST_LIMITS["qr"][0][1], 1.23]}
    for bad in ({"qr": [float("nan"), 0]}, {"qr": [1]}, {"qr": "x"}, {"qr": None}, [1]):
        with pytest.raises((TypeError, ValueError)):
            printing.clean_adjust(bad)


@pytest.fixture
def store(monkeypatch):
    data = {"adjust": {"qr": [1.0, 0.0]}, "offset_x_mm": 0.5}

    def execute(sql, args):
        new = json.loads(args[1])
        data.clear()
        data.update(new)
    monkeypatch.setattr(printing.db, "one", lambda *a: {"data": dict(data)})
    monkeypatch.setattr(printing.db, "execute", execute)
    monkeypatch.setattr(routes, "audit", lambda *a, **k: None)
    return data


def test_staff_save_keeps_offsets_and_adjustments(store):
    routes.put_settings({"offset_x_mm": 9, "adjust": {}, "top_mm": 16}, STAFF)
    assert (store["offset_x_mm"], store["top_mm"], store["adjust"]) == (0.5, 16, {"qr": [1.0, 0.0]})


def test_admin_settings_form_saves_offsets_but_not_adjustments(store):
    routes.put_settings({"offset_x_mm": 2, "adjust": {}}, ADMIN)
    assert (store["offset_x_mm"], store["adjust"]) == (2, {"qr": [1.0, 0.0]})


def test_adjustments_save_whole_card_and_parts_only(store):
    out = routes.put_adjustments({"offset_x_mm": 1, "offset_y_mm": -1, "adjust": {"photo": [-1, 0]}, "cols": 1}, ADMIN)
    assert (out["offset_x_mm"], out["offset_y_mm"], out["adjust"], out["cols"]) == (1, -1, {"photo": [-1, 0]}, 2)


def test_draft_is_admin_only(store):
    st = printing.get_settings(1)
    assert routes.with_draft(st, {"adjust": {}, "offset_x_mm": 3}, STAFF) == st
    assert routes.with_draft(st, {"adjust": {}, "offset_x_mm": 3}, ADMIN)["offset_x_mm"] == 3
    for bad in ("x", [1], {"offset_x_mm": "nan"}, {"cards": {"4073": {"offset": [1]}}}, {"cards": {"x": {"offset": [1, 1]}}}):
        with pytest.raises(HttpError):
            routes.with_draft(st, bad, ADMIN)


def test_saved_moves_reach_the_a4_sheet_and_the_jpeg():
    import pypdfium2 as pdfium

    def sheet(adjust):
        pdf = printing.render_sheets([(CERT, None, False)], {**printing.DEFAULTS, "adjust": adjust}, "front", LAB, lambda c: "https://example.com/1")
        out = io.BytesIO()
        pdfium.PdfDocument(pdf)[0].render(scale=2).to_pil().convert("RGB").save(out, "PNG")
        return out.getvalue()

    def jpeg(adjust):
        return card.render_card_jpeg(CERT, LAB, None, "https://example.com/1", "print", True, adjust)

    for draw in (sheet, jpeg):
        assert same(draw({}), draw({}))
        assert not same(draw({}), draw({"qr": [5, 5]}))


def test_one_card_moves_on_top_of_all_cards_and_leaves_the_others():
    st = {**printing.DEFAULTS, "adjust": {"qr": [1, 0]}, "cards": {"4073": {"offset": [2, 0], "adjust": {"qr": [1, 3], "photo": [-1, 0]}}}}
    assert printing.for_card(st, 4073) == ([2, 0], {"qr": [2, 3], "photo": [-1, 0]})
    assert printing.for_card(st, 4074) == ([0, 0], {"qr": [1, 0]})


def test_saving_one_card_keeps_other_cards_and_clears_empty_ones(store):
    store["cards"] = {"1": {"offset": [1, 0], "adjust": {}}, "2": {"offset": [1, 0], "adjust": {}}}
    routes.put_adjustments({"cards": {"2": {"offset": [0, 0], "adjust": {}}, "3": {"offset": [99, 0], "adjust": {"qr": [1, 1]}}}}, ADMIN)
    assert store["cards"] == {"1": {"offset": [1, 0], "adjust": {}}, "3": {"offset": [10, 0], "adjust": {"qr": [1, 1]}}}
    routes.put_settings({"cards": {}, "top_mm": 15}, ADMIN)
    assert set(store["cards"]) == {"1", "3"}


def test_one_card_on_the_printed_sheet():
    import pypdfium2 as pdfium
    slots = [({**CERT, "serial_no": n}, None, False) for n in (1, 2)]

    def sheet(cards):
        pdf = printing.render_sheets(slots, {**printing.DEFAULTS, "cards": cards}, "front", LAB, lambda c: "https://example.com/1")
        return pdfium.PdfDocument(pdf)[0].render(scale=2).to_pil().convert("RGB")
    a, b = sheet({}), sheet({"2": {"offset": [3, 0], "adjust": {}}})
    left, _, _, _ = ImageChops.difference(a, b).getbbox()
    assert left > a.width / 2  # only the second column changed


def test_one_card_can_undo_the_move_for_all_cards():
    cards = printing.clean_cards({"4073": {"adjust": {"photo": [5, 0], "comments": [-20, 0]}}})
    st = {**printing.DEFAULTS, "adjust": {"photo": [-5, 0], "comments": [20, 0]}, "cards": cards}
    assert printing.for_card(st, 4073) == ([0, 0], {})


def test_one_card_move_leaves_its_back_in_place():
    import pypdfium2 as pdfium

    def back(cards):
        pdf = printing.render_sheets([({**CERT, "serial_no": 1}, None, False)], {**printing.DEFAULTS, "cards": cards}, "back", LAB, lambda c: "u")
        return pdfium.PdfDocument(pdf)[0].render(scale=2).to_pil().convert("RGB")
    assert ImageChops.difference(back({}), back({"1": {"offset": [5, 5], "adjust": {}}})).getbbox() is None
