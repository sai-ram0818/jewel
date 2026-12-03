'use strict';
/* Billing (§10): a price per report type, invoices generated from a document,
   GST split CGST+SGST in-state and IGST otherwise. */

const express = require('express');
const { query, one, all, tx } = require('../db');
const { ah, badRequest, notFound, conflict, pagination, str } = require('../lib/http');
const { requireAuth, requireAdmin, audit } = require('../auth');
const { nextCounter } = require('../services/counters');
const { getLab } = require('../services/labs');
const { renderInvoicePdf } = require('../pdf/documents');
const { formatDate } = require('../lib/dates');

const router = express.Router();
router.use(requireAuth);

const stateCode = (gstin) => String(gstin || '').trim().slice(0, 2);

router.get('/price-list', ah(async (req, res) => {
  res.json({ items: await all('SELECT * FROM price_list WHERE lab_id = $1 ORDER BY report_type', [req.lab_id]) });
}));

router.put('/price-list', requireAdmin, ah(async (req, res) => {
  const items = Array.isArray(req.body.items) ? req.body.items : [];
  await tx(async (client) => {
    for (const i of items) {
      await client.query(
        `INSERT INTO price_list (lab_id, report_type, price) VALUES ($1,$2,$3)
         ON CONFLICT (lab_id, report_type) DO UPDATE SET price = EXCLUDED.price`,
        [req.lab_id, str(i.report_type).toUpperCase(), Number(i.price) || 0],
      );
    }
  });
  await audit(req, 'price_list', 'all', 'update', { count: items.length });
  res.json({ items: await all('SELECT * FROM price_list WHERE lab_id = $1 ORDER BY report_type', [req.lab_id]) });
}));

router.get('/invoices', ah(async (req, res) => {
  const { page, pageSize, offset, limit } = pagination(req.query);
  const total = Number((await one('SELECT count(*) AS n FROM invoices WHERE lab_id = $1', [req.lab_id])).n);
  const items = await all(
    `SELECT i.*, cu.name AS customer_name FROM invoices i JOIN customers cu ON cu.id = i.customer_id
      WHERE i.lab_id = $1 ORDER BY i.id DESC LIMIT $2 OFFSET $3`,
    [req.lab_id, limit, offset],
  );
  res.json({ items: items.map((i) => ({ ...i, date_display: formatDate(i.date) })), total, page, page_size: pageSize });
}));

/* Build an invoice from a document: one line per certificate on it. */
router.post('/invoices', ah(async (req, res) => {
  const documentId = Number(req.body.document_id);
  if (!documentId) throw badRequest('document_id is required');

  const doc = await one(
    `SELECT d.*, cu.gst AS customer_gst, cu.name AS customer_name
       FROM documents d JOIN customers cu ON cu.id = d.customer_id
      WHERE d.id = $1 AND d.lab_id = $2 AND d.deleted_at IS NULL`,
    [documentId, req.lab_id],
  );
  if (!doc) throw notFound('Document not found');

  const existing = await one('SELECT id, number FROM invoices WHERE lab_id = $1 AND document_id = $2',
    [req.lab_id, doc.id]);
  if (existing) throw conflict('An invoice already exists for this document', { invoice: existing });

  const certs = await all(
    'SELECT * FROM certificates WHERE document_id = $1 AND deleted_at IS NULL ORDER BY serial_no', [doc.id],
  );
  if (!certs.length) throw badRequest('This document has no certificates to bill');

  const prices = new Map((await all('SELECT report_type, price FROM price_list WHERE lab_id = $1', [req.lab_id]))
    .map((p) => [p.report_type, Number(p.price)]));

  const lines = certs.map((c) => {
    const rate = prices.get(c.report_type) || 0;
    return {
      certificate_id: c.id,
      description: `${c.cert_no} — ${c.description || c.report_type}`,
      qty: 1,
      rate: rate.toFixed(2),
      amount: rate,
    };
  });

  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const gstRate = req.body.gst_rate !== undefined ? Number(req.body.gst_rate) : 18;
  const lab = await getLab(req.lab_id);
  const labGst = str(req.body.lab_gstin) || str(lab.gstin) || '36'; // Telangana by default
  const inState = stateCode(doc.customer_gst) === stateCode(labGst) || !doc.customer_gst;
  const tax = (subtotal * gstRate) / 100;
  const cgst = inState ? tax / 2 : 0;
  const sgst = inState ? tax / 2 : 0;
  const igst = inState ? 0 : tax;

  const seq = await nextCounter(req.lab_id, 'invoice_number');
  const invoice = await tx(async (client) => {
    const number = `INV-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
    const { rows } = await client.query(
      `INSERT INTO invoices (lab_id, customer_id, document_id, number, lines, subtotal, gst_rate, cgst, sgst, igst, total, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'issued') RETURNING *`,
      [req.lab_id, doc.customer_id, doc.id, number, JSON.stringify(lines),
        subtotal.toFixed(2), gstRate, cgst.toFixed(2), sgst.toFixed(2), igst.toFixed(2),
        (subtotal + tax).toFixed(2)],
    );
    return rows[0];
  });

  await audit(req, 'invoice', invoice.id, 'create', { number: invoice.number, document_id: doc.id });
  res.status(201).json({ invoice });
}));

router.get('/invoices/:id', ah(async (req, res) => {
  const inv = await one('SELECT * FROM invoices WHERE id = $1 AND lab_id = $2', [req.params.id, req.lab_id]);
  if (!inv) throw notFound('Invoice not found');
  const customer = await one('SELECT * FROM customers WHERE id = $1', [inv.customer_id]);
  res.json({ invoice: { ...inv, date_display: formatDate(inv.date) }, customer });
}));

router.get('/invoices/:id/pdf', ah(async (req, res) => {
  const inv = await one('SELECT * FROM invoices WHERE id = $1 AND lab_id = $2', [req.params.id, req.lab_id]);
  if (!inv) throw notFound('Invoice not found');
  const customer = await one('SELECT * FROM customers WHERE id = $1', [inv.customer_id]);
  const lab = await getLab(req.lab_id);
  const buf = await renderInvoicePdf(inv, customer, lab);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${inv.number}.pdf"`);
  res.send(buf);
}));

router.post('/invoices/:id/status', requireAdmin, ah(async (req, res) => {
  const status = str(req.body.status);
  if (!['draft', 'issued', 'paid', 'cancelled'].includes(status)) throw badRequest('Unknown status');
  const { rows } = await query('UPDATE invoices SET status = $1 WHERE id = $2 AND lab_id = $3 RETURNING *',
    [status, req.params.id, req.lab_id]);
  if (!rows.length) throw notFound('Invoice not found');
  await audit(req, 'invoice', req.params.id, 'status', { status });
  res.json({ invoice: rows[0] });
}));

module.exports = router;
