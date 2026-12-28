# Adjustable certificate: design

**Why:** admins need to move what is printed on the certificate cards left, right, up and down
themselves, on the print page, just before printing. Positions used to be fixed in code.

**Behaviour (revised with the owner, 2026-12-28)**
- The dashboard's Print cards page stays as it was. No position controls there.
- "Print front sheets" opens a full-screen print page (`/print-sheets/<list>`) with every selected card in
  its place on the A4 sheet.
- Admins move **all cards** or **one card** (from the list, or by clicking it): the whole card, QR code,
  report number, description, details, photo or comments, in steps of 0.1 / 0.5 / 1 mm.
- Positions are saved and used for the next print. Printing waits until changes are saved or undone.
- Staff see the same page without the controls. The X/Y offsets in Printer settings are admin-only too.
- Parts cannot leave the card. The e-copy never changes.
- "Print card" on a finished certificate opens the Print cards page; drafts keep the old draft print.

**Rejected:** controls on the dashboard's Print cards page (built first; the owner wants them on the print
page); a separate Administration tab; dragging with the mouse.

**How**
- All in `print_settings.data`. All cards: `offset_x_mm` / `offset_y_mm`, and `adjust` as
  `{part: [right_mm, down_mm]}`. One card: `cards[short code] = {offset, adjust}`, added on top.
- `PUT /api/print/adjustments` (admin) saves; only the certificates it names change.
  `POST /api/print/sheet-preview` draws one sheet as a picture, with an admin's unsaved values.

**Not included:** the large certificate from Intake ("Print certificates"), text on card backs, font sizes.
