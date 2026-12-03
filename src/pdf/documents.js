'use strict';
/* Reception PDFs: customer receipt, internal job sheet, and the GST invoice. */

const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const T = require('./theme');
const { collect } = require('./certificate');
const { formatDate, formatDateTime } = require('../lib/dates');

const A4 = [595.28, 841.89];

function header(doc, lab, title) {
  doc.rect(0, 0, A4[0], 86).fill(T.bg);
  doc.font(T.serifBold).fontSize(16).fillColor(T.text)
    .text(String(lab.name || '').toUpperCase(), 40, 24, { width: A4[0] - 80, align: 'center', characterSpacing: 1 });
  if (lab.address) {
    doc.font(T.sans).fontSize(8).fillColor(T.muted)
      .text(`${lab.address}${lab.phone ? ` · ${lab.phone}` : ''}`, 40, doc.y + 1, { width: A4[0] - 80, align: 'center' });
  }
  doc.moveTo(40, 72).lineTo(A4[0] - 40, 72).lineWidth(1).strokeColor(T.gold).stroke();
  doc.font(T.serifBold).fontSize(13).fillColor(T.emerald)
    .text(title, 40, 94, { width: A4[0] - 80, align: 'center', characterSpacing: 1.5 });
  return 120;
}

function kv(doc, x, y, label, value, width = 230) {
  doc.font(T.sansBold).fontSize(7.5).fillColor(T.muted).text(String(label).toUpperCase(), x, y, { width, characterSpacing: 0.5 });
  doc.font(T.sans).fontSize(10).fillColor(T.text).text(value === null || value === undefined || value === '' ? '—' : String(value), x, doc.y, { width });
  return doc.y + 8;
}

function table(doc, y, cols, rows) {
  const x0 = 40;
  const total = cols.reduce((s, c) => s + c.w, 0);
  doc.rect(x0, y, total, 20).fill(T.goldSoft);
  let cx = x0;
  for (const c of cols) {
    doc.font(T.sansBold).fontSize(8).fillColor(T.goldInk)
      .text(c.label.toUpperCase(), cx + 6, y + 6, { width: c.w - 12, align: c.align || 'left' });
    cx += c.w;
  }
  let ry = y + 20;
  for (const row of rows) {
    let h = 18;
    cx = x0;
    const cells = cols.map((c) => String(row[c.key] ?? '—'));
    cols.forEach((c, i) => {
      const need = doc.font(T.sans).fontSize(9).heightOfString(cells[i], { width: c.w - 12 }) + 10;
      if (need > h) h = need;
    });
    cols.forEach((c, i) => {
      doc.font(T.sans).fontSize(9).fillColor(T.text)
        .text(cells[i], cx + 6, ry + 5, { width: c.w - 12, align: c.align || 'left' });
      cx += c.w;
    });
    ry += h;
    doc.moveTo(x0, ry).lineTo(x0 + total, ry).lineWidth(0.5).strokeColor(T.border).stroke();
  }
  doc.rect(x0, y, total, ry - y).lineWidth(0.8).strokeColor(T.borderStrong).stroke();
  return ry + 14;
}

async function renderReceiptPdf(document, lines, lab) {
  const doc = new PDFDocument({ size: A4, margin: 40 });
  const done = collect(doc);
  let y = header(doc, lab, 'ITEM RECEIPT');

  doc.font(T.serifBold).fontSize(14).fillColor(T.text).text(`Document #${document.number}`, 40, y);
  y = doc.y + 10;

  const left = 40;
  const right = A4[0] / 2 + 10;
  let ly = y;
  let ry = y;
  ly = kv(doc, left, ly, 'Customer', document.customer_name_snapshot || document.customer_name);
  ly = kv(doc, left, ly, 'Phone', document.phone_snapshot || document.customer_phone);
  ly = kv(doc, left, ly, 'Contact person', document.contact_person);
  ly = kv(doc, left, ly, 'Submitted by', document.submitted_by);
  ry = kv(doc, right, ry, 'Received', formatDateTime(document.received_at));
  ry = kv(doc, right, ry, 'Delivery date', formatDate(document.delivery_date));
  ry = kv(doc, right, ry, 'Reception detail', document.reception_detail);
  ry = kv(doc, right, ry, 'Item type', document.item_type);
  y = Math.max(ly, ry) + 6;

  y = table(doc, y, [
    { key: 'serial', label: '#', w: 30 },
    { key: 'report_type', label: 'Report', w: 50 },
    { key: 'description', label: 'Description', w: 170 },
    { key: 'weight_g', label: 'Weight (g)', w: 65, align: 'right' },
    { key: 'ct_wt', label: 'Ct wt', w: 50, align: 'right' },
    { key: 'pcs', label: 'Pcs', w: 40, align: 'right' },
    { key: 'metal', label: 'Metal', w: 80 },
    { key: 'style', label: 'Style', w: 30 },
  ], lines.map((l) => ({ ...l, serial: String(l.serial).padStart(2, '0') })));

  if (document.comments) y = kv(doc, 40, y, 'Grading request / comments', document.comments, A4[0] - 80);

  doc.font(T.sans).fontSize(8).fillColor(T.muted).text(
    `Goods are received for grading only. ${lab.short_name || lab.name} is not responsible for any loss beyond its `
    + `published Terms and Conditions${lab.terms_url ? ` (${lab.terms_url})` : ''}. Please produce this receipt at delivery.`,
    40, A4[1] - 110, { width: A4[0] - 80, align: 'justify' },
  );
  doc.font(T.sans).fontSize(9).fillColor(T.text)
    .text('Received by ______________________', 40, A4[1] - 70)
    .text('Customer signature ______________________', A4[0] - 260, A4[1] - 70, { width: 220, align: 'right' });

  doc.end();
  return done;
}

async function renderJobSheetPdf(document, lines, lab) {
  const doc = new PDFDocument({ size: A4, margin: 40 });
  const done = collect(doc);
  let y = header(doc, lab, 'JOB SHEET (INTERNAL)');
  doc.font(T.serifBold).fontSize(13).fillColor(T.text)
    .text(`Document #${document.number} · ${document.customer_name_snapshot || ''}`, 40, y);
  doc.font(T.sans).fontSize(9).fillColor(T.muted)
    .text(`Received ${formatDateTime(document.received_at)} · Delivery ${formatDate(document.delivery_date)}`, 40, doc.y + 2);
  y = doc.y + 14;

  for (const l of lines) {
    if (y > A4[1] - 190) { doc.addPage(); y = 50; }
    const h = 150;
    doc.roundedRect(40, y, A4[0] - 80, h, 8).lineWidth(0.8).strokeColor(T.borderStrong).fillAndStroke(T.surface, T.borderStrong);
    doc.font(T.sansBold).fontSize(11).fillColor(T.goldInk)
      .text(`${String(l.serial).padStart(2, '0')} · ${l.description}`, 54, y + 12, { width: 330 });
    doc.font(T.sans).fontSize(9).fillColor(T.text).text(
      `Cert: ${l.cert_no || 'not created'}    Short code: ${l.serial_no || '—'}    Type: ${l.report_type}`,
      54, y + 32, { width: 360 },
    );
    doc.text(`Weight ${l.weight_g ?? '—'} g    Ct wt ${l.ct_wt ?? '—'}    Pcs ${l.pcs ?? '—'}`, 54, doc.y + 2, { width: 360 });
    doc.text(`Metal ${l.metal || '—'}    Style ${l.style || '—'}`, 54, doc.y + 2, { width: 360 });

    let bx = 54;
    for (const box of ['Color', 'Clarity', 'Shape / Cut']) {
      doc.font(T.sansBold).fontSize(7.5).fillColor(T.muted).text(box.toUpperCase(), bx, y + 98);
      doc.rect(bx, y + 110, 110, 26).lineWidth(0.6).strokeColor(T.border).stroke();
      bx += 122;
    }
    if (l.cert_no) {
      try {
        const qr = await QRCode.toBuffer(l.cert_no, { margin: 0, width: 200 });
        doc.image(qr, A4[0] - 128, y + 18, { fit: [72, 72] });
        doc.font(T.sans).fontSize(7).fillColor(T.faint)
          .text(l.cert_no, A4[0] - 140, y + 94, { width: 96, align: 'center' });
      } catch { /* QR is a convenience only */ }
    }
    y += h + 12;
  }

  doc.end();
  return done;
}

async function renderInvoicePdf(invoice, customer, lab) {
  const doc = new PDFDocument({ size: A4, margin: 40 });
  const done = collect(doc);
  let y = header(doc, lab, 'TAX INVOICE');

  let ly = y; let ry = y;
  ly = kv(doc, 40, ly, 'Invoice no', invoice.number);
  ly = kv(doc, 40, ly, 'Date', formatDate(invoice.date));
  ry = kv(doc, A4[0] / 2 + 10, ry, 'Billed to', `${customer.name}\n${customer.address || ''}`);
  ry = kv(doc, A4[0] / 2 + 10, ry, 'GSTIN', customer.gst);
  y = Math.max(ly, ry) + 6;

  const lines = (invoice.lines || []).map((l) => ({
    ...l, amount: Number(l.amount || 0).toFixed(2), qty: l.qty ?? 1,
  }));
  y = table(doc, y, [
    { key: 'description', label: 'Description', w: 300 },
    { key: 'qty', label: 'Qty', w: 50, align: 'right' },
    { key: 'rate', label: 'Rate', w: 80, align: 'right' },
    { key: 'amount', label: 'Amount', w: 85, align: 'right' },
  ], lines);

  const totals = [
    ['Subtotal', invoice.subtotal],
    ...(Number(invoice.igst) > 0 ? [['IGST', invoice.igst]] : [['CGST', invoice.cgst], ['SGST', invoice.sgst]]),
    ['Total', invoice.total],
  ];
  for (const [label, value] of totals) {
    const bold = label === 'Total';
    doc.font(bold ? T.sansBold : T.sans).fontSize(bold ? 11 : 9.5).fillColor(bold ? T.text : T.muted)
      .text(label, A4[0] - 260, y, { width: 120, align: 'right' })
      .text(`Rs. ${Number(value || 0).toFixed(2)}`, A4[0] - 135, y, { width: 95, align: 'right' });
    y = doc.y + 4;
  }

  doc.end();
  return done;
}

module.exports = { renderReceiptPdf, renderJobSheetPdf, renderInvoicePdf };
