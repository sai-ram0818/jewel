'use strict';
/* The "CC" certificate card (§9.2): landscape, one page, lab header, report rows,
   photo on the right, QR to the public page, E-COPY mark unless printing. */

const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const T = require('./theme');
const { formatDate } = require('../lib/dates');
const { readPhoto } = require('../services/photos');

const CARD_W = 842;
const CARD_H = 540;

const TITLES = {
  JD: 'JEWELRY REPORT',
  GS: 'GEMSTONE REPORT',
  LD: 'DIAMOND REPORT',
  RD: 'RUDRAKSH REPORT',
};

/** "5.7" -> "5.7 Carats"; "2.75 Carats" is left alone (§9.1). */
function displayWeight(v) {
  const s = String(v || '').trim();
  if (!s) return '—';
  return /^\d+(\.\d+)?$/.test(s) ? `${s} Carats` : s;
}

const collect = (doc) => new Promise((resolve, reject) => {
  const chunks = [];
  doc.on('data', (c) => chunks.push(c));
  doc.on('end', () => resolve(Buffer.concat(chunks)));
  doc.on('error', reject);
});

/**
 * @param {object} cert certificate row (with customer fields if needed)
 * @param {object} lab lab row
 * @param {object} opts {photo, publicUrl, print}
 * @returns {Promise<Buffer>}
 */
async function renderCertificatePdf(cert, lab, opts = {}) {
  const doc = new PDFDocument({ size: [CARD_W, CARD_H], margin: 0, info: {
    Title: cert.cert_no, Author: lab.name, Subject: cert.description || '',
  } });
  const done = collect(doc);
  await drawCertificate(doc, cert, lab, opts);
  doc.end();
  return done;
}

/** Draw one certificate card onto the current page of `doc` (§9.2). */
async function drawCertificate(doc, cert, lab, opts = {}) {
  const { photo = null, publicUrl = '', print = false } = opts;
  const W = CARD_W;
  const H = CARD_H;

  /* ---- background + frame ---- */
  doc.rect(0, 0, W, H).fill(T.bg);
  doc.lineWidth(2).strokeColor(T.gold).rect(16, 16, W - 32, H - 32).stroke();
  doc.lineWidth(0.6).strokeColor(T.borderStrong).rect(24, 24, W - 48, H - 48).stroke();

  /* ---- faint seal watermark ---- */
  doc.save().opacity(0.06);
  doc.circle(W / 2, H / 2 + 20, 150).lineWidth(14).strokeColor(T.gold).stroke();
  doc.font(T.serifBold).fontSize(64).fillColor(T.gold)
    .text(lab.short_name || 'Sairam Jewelers', 0, H / 2 - 10, { width: W, align: 'center' });
  doc.restore();

  /* ---- header ---- */
  let y = 44;
  doc.font(T.serifBold).fontSize(21).fillColor(T.text)
    .text(String(lab.name || '').toUpperCase(), 48, y, { width: W - 96, align: 'center', characterSpacing: 1.2 });
  y = doc.y + 2;
  if (lab.address) {
    doc.font(T.sans).fontSize(8).fillColor(T.muted)
      .text(lab.address, 48, y, { width: W - 96, align: 'center' });
    y = doc.y;
  }
  y += 8;
  doc.moveTo(60, y).lineTo(W - 60, y).lineWidth(1).strokeColor(T.gold).stroke();
  y += 12;

  doc.font(T.serifBold).fontSize(15).fillColor(T.emerald)
    .text(TITLES[cert.report_type] || TITLES.JD, 48, y, { width: W - 96, align: 'center', characterSpacing: 2 });
  y = doc.y + 14;

  /* ---- E-COPY mark ---- */
  if (!print) {
    doc.save().rotate(-18, { origin: [W - 150, 110] });
    doc.font(T.sansBold).fontSize(26).fillColor(T.danger).opacity(0.85)
      .text('E-COPY', W - 230, 96, { width: 160, align: 'center' });
    doc.restore().opacity(1);
  }

  /* ---- layout: rows on the left, photo on the right ---- */
  const leftX = 56;
  const leftW = 490;
  const photoX = leftX + leftW + 20;
  const photoW = W - photoX - 56;

  const rows = [
    ['Report No', cert.cert_no],
    ['Description', cert.description || '—'],
    ['Shape and Cut', cert.shape_cut || '—'],
    ['Total Est. Weight', displayWeight(cert.total_est_weight), true],
    ['Color', cert.color || '—'],
    ['Clarity', cert.clarity || '—'],
    ['Comments', cert.comments || '—'],
  ];

  let ry = y;
  for (const [label, value, bold] of rows) {
    doc.font(T.sansBold).fontSize(8.5).fillColor(T.muted)
      .text(String(label).toUpperCase(), leftX, ry + 2, { width: 110, characterSpacing: 0.6 });
    doc.font(bold ? T.serifBold : T.serif).fontSize(bold ? 12 : 10.5).fillColor(T.text)
      .text(String(value), leftX + 118, ry, { width: leftW - 118 });
    ry = Math.max(doc.y, ry + 16) + 7;
    doc.moveTo(leftX, ry - 5).lineTo(leftX + leftW, ry - 5).lineWidth(0.5).strokeColor(T.border).stroke();
  }

  /* ---- photo ---- */
  const photoTop = y;
  const photoH = 215;
  doc.rect(photoX, photoTop, photoW, photoH).lineWidth(0.8).strokeColor(T.borderStrong).fillAndStroke(T.surface, T.borderStrong);
  const buf = photo ? readPhoto(photo.storage_key) : null;
  if (buf) {
    try {
      doc.image(buf, photoX + 6, photoTop + 6, { fit: [photoW - 12, photoH - 12], align: 'center', valign: 'center' });
    } catch {
      doc.font(T.sans).fontSize(10).fillColor(T.faint)
        .text('Image Missing', photoX, photoTop + photoH / 2 - 6, { width: photoW, align: 'center' });
    }
  } else {
    doc.font(T.sans).fontSize(11).fillColor(T.faint)
      .text('Image Missing', photoX, photoTop + photoH / 2 - 7, { width: photoW, align: 'center' });
  }

  /* ---- QR + codes under the photo ---- */
  if (publicUrl) {
    try {
      const qr = await QRCode.toBuffer(publicUrl, { margin: 0, width: 220, color: { dark: '#1F1A14', light: '#FAF6EE' } });
      doc.image(qr, photoX + photoW - 74, photoTop + photoH + 12, { fit: [68, 68] });
    } catch { /* a missing QR must never break the certificate */ }
  }
  doc.font(T.sans).fontSize(7.5).fillColor(T.muted)
    .text(`Verify at\n${publicUrl || ''}`, photoX, photoTop + photoH + 16, { width: photoW - 84 });
  doc.font(T.sans).fontSize(7).fillColor(T.faint)
    .text(cert.long_code, photoX, photoTop + photoH + 48, { width: photoW - 84 });

  /* ---- footer ---- */
  const footY = H - 74;
  doc.moveTo(56, footY).lineTo(W - 56, footY).lineWidth(0.5).strokeColor(T.border).stroke();
  doc.font(T.serifItalic).fontSize(7.5).fillColor(T.muted).text(
    `Important notice: This report is subject to ${lab.short_name || lab.name}'s Terms and Conditions`
    + `${lab.terms_url ? ` found at ${lab.terms_url}` : ''}. This report is not a valuation or an appraisal `
    + 'and the lab accepts no liability beyond those Terms.',
    56, footY + 8, { width: W - 112, align: 'justify' },
  );
  doc.font(T.sans).fontSize(7).fillColor(T.faint).text(
    `${cert.cert_no}  ·  Short code ${cert.serial_no}  ·  Alpax ${cert.alpax_code}`
    + `${cert.finished_at ? `  ·  Issued ${formatDate(cert.finished_at)}` : ''}`,
    56, H - 34, { width: W - 112, align: 'center' },
  );

}

module.exports = { renderCertificatePdf, drawCertificate, CARD_W, CARD_H, displayWeight, TITLES, collect };
