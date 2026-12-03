'use strict';
/* Reception documents (§6.4, §6.5). Creating a document also creates one
   certificate per line that has a description - all in one transaction. */

const express = require('express');
const { query, one, all, tx } = require('../db');
const {
  ah, badRequest, notFound, conflict, pagination, str, nilIfEmpty, numOrNull, intOrNull,
} = require('../lib/http');
const { requireAuth, requireAdmin, audit } = require('../auth');
const { nextCounter, nextCounterBlock } = require('../services/counters');
const {
  createCertificate, pickReportFormat, receiptNotesFor, builderStateFor,
} = require('../services/certificates');
const { getLab } = require('../services/labs');
const { formatDate, formatDateTime, istDateKey } = require('../lib/dates');
const { renderReceiptPdf, renderJobSheetPdf } = require('../pdf/documents');
const { drawCertificate } = require('../pdf/certificate');
const { PUBLIC_BASE_URL } = require('../env');

const router = express.Router();
const REPORT_TYPES = new Set(['JD', 'GS', 'LD', 'RD']);

/** Normalise one line from the request body. Lines without a description are dropped. */
function cleanLine(raw) {
  const description = str(raw && raw.description);
  if (!description) return null;
  const rt = str(raw.report_type).toUpperCase() || 'JD';
  return {
    id: raw.id ? Number(raw.id) : null,
    report_type: REPORT_TYPES.has(rt) ? rt : 'JD',
    description,
    weight_g: numOrNull(raw.weight_g ?? raw.weight),
    ct_wt: numOrNull(raw.ct_wt),
    /* kept verbatim so "40.50" survives the numeric column's rounding */
    weight_text: str(raw.weight_g ?? raw.weight),
    ct_text: str(raw.ct_wt),
    pcs: intOrNull(raw.pcs),
    metal: nilIfEmpty(raw.metal),
    style: nilIfEmpty(raw.style),
  };
}

const docShape = (d) => ({
  ...d,
  received_at_display: formatDateTime(d.received_at),
  delivery_date_display: formatDate(d.delivery_date),
});

/* ------------------------------------------------------------------ list */
router.get('/documents', requireAuth, ah(async (req, res) => {
  const { page, pageSize, offset, limit } = pagination(req.query);
  const status = str(req.query.status) || 'active';
  const q = str(req.query.q);

  const params = [req.lab_id];
  let where = 'd.lab_id = $1 AND d.deleted_at IS NULL';
  if (status !== 'all') { params.push(status); where += ` AND d.status = $${params.length}`; }
  if (q) {
    params.push(`%${q}%`);
    const i = params.length;
    where += ` AND (d.number::text ILIKE $${i} OR d.customer_name_snapshot ILIKE $${i}
               OR d.phone_snapshot ILIKE $${i} OR cu.name ILIKE $${i} OR cu.phone ILIKE $${i})`;
  }

  const total = Number((await one(
    `SELECT count(*) AS n FROM documents d JOIN customers cu ON cu.id = d.customer_id WHERE ${where}`, params,
  )).n);

  params.push(limit, offset);
  const items = await all(
    `SELECT d.*, cu.name AS customer_name, cu.phone AS customer_phone,
            (SELECT count(*) FROM document_lines dl WHERE dl.document_id = d.id) AS items
       FROM documents d JOIN customers cu ON cu.id = d.customer_id
      WHERE ${where}
      ORDER BY d.number DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  res.json({
    items: items.map((d) => ({ ...docShape(d), items: Number(d.items) })),
    total,
    page,
    page_size: pageSize,
  });
}));

/* ---------------------------------------------------------------- create */
router.post('/documents', requireAuth, ah(async (req, res) => {
  const customerId = Number(req.body.customer_id);
  if (!customerId) throw badRequest('Pick a customer first');

  const customer = await one(
    'SELECT * FROM customers WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL',
    [customerId, req.lab_id],
  );
  if (!customer) throw notFound('Customer not found');

  const lines = (Array.isArray(req.body.lines) ? req.body.lines : []).map(cleanLine).filter(Boolean);
  if (!lines.length) throw badRequest('Add at least one line with a description');

  const deliveryDate = str(req.body.delivery_date) || istDateKey();
  if (req.user.role !== 'admin') {
    const yesterday = istDateKey(new Date(Date.now() - 86_400_000));
    if (deliveryDate < yesterday) throw badRequest('Delivery date cannot be in the past');
  }

  const lab = await getLab(req.lab_id);
  /* Reserve every number first, so the transaction never waits on a lock. */
  const [number] = await nextCounterBlock(lab.id, 'document_number', 1);
  const serials = await nextCounterBlock(lab.id, 'certificate_serial', lines.length);

  const out = await tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO documents
         (lab_id, number, customer_id, customer_name_snapshot, phone_snapshot, contact_person,
          submitted_by, reception_detail, item_type, comments, delivery_date, created_by, received_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now()) RETURNING *`,
      [lab.id, number, customer.id,
        str(req.body.customer_name) || customer.name,
        str(req.body.phone) || customer.phone,
        nilIfEmpty(req.body.contact_person) || customer.contact_person,
        nilIfEmpty(req.body.submitted_by), nilIfEmpty(req.body.reception_detail),
        nilIfEmpty(req.body.item_type), nilIfEmpty(req.body.comments),
        deliveryDate, req.user.id],
    );
    const document = rows[0];
    const reportFormat = pickReportFormat(customer, lab);

    const created = [];
    let serial = 0;
    for (const l of lines) {
      serial += 1;
      const ins = await client.query(
        `INSERT INTO document_lines (document_id, serial, report_type, description, weight_g, ct_wt, pcs, metal, style)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        [document.id, serial, l.report_type, l.description, l.weight_g, l.ct_wt, l.pcs, l.metal, l.style],
      );
      const line = { ...ins.rows[0], weight_text: l.weight_text, ct_text: l.ct_text };
      const cert = await createCertificate(client, lab, {
        serial_no: serials[serial - 1],
        customer_id: customer.id,
        document_id: document.id,
        document_line_id: line.id,
        report_type: line.report_type,
        description: line.description,
        weight_g: line.weight_g,
        report_format: reportFormat,
        receipt_notes: receiptNotesFor(document, line),
        builder_state: builderStateFor(line),
        created_by: req.user.id,
      });
      await client.query('UPDATE document_lines SET certificate_id = $1 WHERE id = $2', [cert.id, line.id]);
      created.push({ line_id: line.id, certificate_id: cert.id, cert_no: cert.cert_no, serial_no: cert.serial_no });
    }
    return { document, created };
  });

  await audit(req, 'document', out.document.id, 'create', { number: out.document.number, lines: lines.length });
  res.status(201).json({
    id: out.document.id,
    number: Number(out.document.number),
    certificates: out.created,
    message: `CREATED DOCUMENT #${out.document.number}`,
  });
}));

/* ------------------------------------------------------------------ read */
async function loadDocument(labId, id) {
  const d = await one(
    `SELECT d.*, cu.name AS customer_name, cu.phone AS customer_phone, cu.code AS customer_code,
            cu.gst AS customer_gst, cu.address AS customer_address
       FROM documents d JOIN customers cu ON cu.id = d.customer_id
      WHERE d.id = $1 AND d.lab_id = $2 AND d.deleted_at IS NULL`,
    [id, labId],
  );
  if (!d) throw notFound('Document not found');
  const lines = await all(
    `SELECT dl.*, c.cert_no, c.serial_no, c.status AS certificate_status, c.id AS cert_id
       FROM document_lines dl LEFT JOIN certificates c ON c.id = dl.certificate_id AND c.deleted_at IS NULL
      WHERE dl.document_id = $1 ORDER BY dl.serial`,
    [d.id],
  );
  return { document: d, lines };
}

router.get('/documents/:id', requireAuth, ah(async (req, res) => {
  const { document, lines } = await loadDocument(req.lab_id, req.params.id);
  res.json({ document: docShape(document), lines });
}));

/* ---------------------------------------------------------------- update */
router.patch('/documents/:id', requireAuth, ah(async (req, res) => {
  const { document } = await loadDocument(req.lab_id, req.params.id);
  const lab = await getLab(req.lab_id);

  const incomingLines = Array.isArray(req.body.lines) ? req.body.lines.map(cleanLine).filter(Boolean) : null;
  const newSerials = incomingLines
    ? await nextCounterBlock(lab.id, 'certificate_serial', incomingLines.filter((l) => !l.id).length)
    : [];
  let nextSerialIdx = 0;

  const result = await tx(async (client) => {
    /* header fields */
    const sets = [];
    const params = [];
    const set = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
    for (const col of ['customer_name_snapshot', 'phone_snapshot', 'contact_person', 'submitted_by',
      'reception_detail', 'item_type', 'comments']) {
      if (req.body[col] !== undefined) set(col, nilIfEmpty(req.body[col]));
    }
    if (req.body.delivery_date !== undefined) set('delivery_date', nilIfEmpty(req.body.delivery_date));
    if (sets.length) {
      params.push(document.id);
      await client.query(`UPDATE documents SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}`, params);
    }

    if (!incomingLines) return { removed: 0, added: 0, updated: 0 };

    const incoming = incomingLines;
    const existing = (await client.query(
      `SELECT dl.*, c.status AS certificate_status
         FROM document_lines dl LEFT JOIN certificates c ON c.id = dl.certificate_id AND c.deleted_at IS NULL
        WHERE dl.document_id = $1 ORDER BY dl.serial`, [document.id],
    )).rows;
    const keepIds = new Set(incoming.filter((l) => l.id).map((l) => l.id));

    /* removals */
    let removed = 0;
    for (const old of existing) {
      if (keepIds.has(old.id)) continue;
      if (old.certificate_id && old.certificate_status === 'finished') {
        throw conflict('That line\'s certificate is already finished. Delete the certificate first.');
      }
      if (old.certificate_id) {
        await client.query('UPDATE certificates SET deleted_at = now(), updated_at = now() WHERE id = $1', [old.certificate_id]);
      }
      await client.query('DELETE FROM document_lines WHERE id = $1', [old.id]);
      removed += 1;
    }

    /* upserts, renumbering serials in the given order */
    const customer = await client.query('SELECT * FROM customers WHERE id = $1', [document.customer_id]);
    const reportFormat = pickReportFormat(customer.rows[0], lab);
    let serial = 0;
    let added = 0;
    let updated = 0;
    for (const l of incoming) {
      serial += 1;
      const old = l.id ? existing.find((e) => e.id === l.id) : null;
      if (old) {
        const upd = await client.query(
          `UPDATE document_lines
              SET serial = $1, report_type = $2, description = $3, weight_g = $4, ct_wt = $5,
                  pcs = $6, metal = $7, style = $8, updated_at = now()
            WHERE id = $9 RETURNING *`,
          [serial, l.report_type, l.description, l.weight_g, l.ct_wt, l.pcs, l.metal, l.style, old.id],
        );
        const line = { ...upd.rows[0], weight_text: l.weight_text, ct_text: l.ct_text };
        if (old.certificate_id) {
          await client.query(
            `UPDATE certificates
                SET receipt_notes = $1,
                    weight_g = CASE WHEN status = 'not_finished' THEN $2 ELSE weight_g END,
                    description = CASE WHEN status = 'not_finished' THEN $3 ELSE description END,
                    updated_at = now()
              WHERE id = $4`,
            [JSON.stringify(receiptNotesFor(document, line)), line.weight_g, line.description, old.certificate_id],
          );
        }
        updated += 1;
      } else {
        const ins = await client.query(
          `INSERT INTO document_lines (document_id, serial, report_type, description, weight_g, ct_wt, pcs, metal, style)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
          [document.id, serial, l.report_type, l.description, l.weight_g, l.ct_wt, l.pcs, l.metal, l.style],
        );
        const line = { ...ins.rows[0], weight_text: l.weight_text, ct_text: l.ct_text };
        const cert = await createCertificate(client, lab, {
          serial_no: newSerials[nextSerialIdx++],
          customer_id: document.customer_id,
          document_id: document.id,
          document_line_id: line.id,
          report_type: line.report_type,
          description: line.description,
          weight_g: line.weight_g,
          report_format: reportFormat,
          receipt_notes: receiptNotesFor(document, line),
          builder_state: builderStateFor(line),
          created_by: req.user.id,
        });
        await client.query('UPDATE document_lines SET certificate_id = $1 WHERE id = $2', [cert.id, line.id]);
        added += 1;
      }
    }
    return { removed, added, updated };
  });

  await audit(req, 'document', document.id, 'update', result);
  const fresh = await loadDocument(req.lab_id, document.id);
  res.json({ document: docShape(fresh.document), lines: fresh.lines, ...result });
}));

/* ---------------------------------------------------------- close/reopen */
router.post('/documents/:id/close', requireAuth, ah(async (req, res) => {
  const { document } = await loadDocument(req.lab_id, req.params.id);
  await query(
    "UPDATE documents SET status='closed', closed_at = now(), closed_by = $1, updated_at = now() WHERE id = $2",
    [req.user.id, document.id],
  );
  await audit(req, 'document', document.id, 'close');
  res.json({ ok: true });
}));

router.post('/documents/:id/reopen', requireAuth, ah(async (req, res) => {
  const { document } = await loadDocument(req.lab_id, req.params.id);
  await query(
    "UPDATE documents SET status='active', closed_at = NULL, closed_by = NULL, updated_at = now() WHERE id = $1",
    [document.id],
  );
  await audit(req, 'document', document.id, 'reopen');
  res.json({ ok: true });
}));

router.delete('/documents/:id', requireAdmin, ah(async (req, res) => {
  const { document, lines } = await loadDocument(req.lab_id, req.params.id);
  if (lines.some((l) => l.certificate_status === 'finished')) {
    throw conflict('This document has finished certificates and cannot be deleted.');
  }
  await tx(async (client) => {
    await client.query(
      `UPDATE certificates SET deleted_at = now() WHERE document_id = $1 AND deleted_at IS NULL`, [document.id],
    );
    await client.query('UPDATE documents SET deleted_at = now() WHERE id = $1', [document.id]);
  });
  await audit(req, 'document', document.id, 'delete');
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------ PDFs */
const sendPdf = (res, buf, name) => {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${name}"`);
  res.send(buf);
};

router.get('/documents/:id/receipt.pdf', requireAuth, ah(async (req, res) => {
  const { document, lines } = await loadDocument(req.lab_id, req.params.id);
  const lab = await getLab(req.lab_id);
  sendPdf(res, await renderReceiptPdf(document, lines, lab), `receipt-${document.number}.pdf`);
}));

router.get('/documents/:id/jobsheet.pdf', requireAuth, ah(async (req, res) => {
  const { document, lines } = await loadDocument(req.lab_id, req.params.id);
  const lab = await getLab(req.lab_id);
  sendPdf(res, await renderJobSheetPdf(document, lines, lab), `jobsheet-${document.number}.pdf`);
}));

/* Merge the finished certificates of this document into one PDF. */
router.get('/documents/:id/certificates.pdf', requireAuth, ah(async (req, res) => {
  const { document } = await loadDocument(req.lab_id, req.params.id);
  const lab = await getLab(req.lab_id);
  const certs = await all(
    `SELECT * FROM certificates
      WHERE document_id = $1 AND status = 'finished' AND deleted_at IS NULL ORDER BY serial_no`,
    [document.id],
  );
  if (!certs.length) throw notFound('No finished certificates on this document yet');

  const PDFDocument = require('pdfkit');
  const merged = new PDFDocument({ size: [842, 540], margin: 0, autoFirstPage: false });
  const chunks = [];
  merged.on('data', (c) => chunks.push(c));
  const done = new Promise((resolve) => merged.on('end', () => resolve(Buffer.concat(chunks))));

  /* pdfkit cannot import pages, so each certificate is re-drawn into this document. */
  for (const cert of certs) {
    const photo = cert.primary_photo_id
      ? await one('SELECT * FROM photos WHERE id = $1', [cert.primary_photo_id]) : null;
    merged.addPage({ size: [842, 540], margin: 0 });
    await drawCertificate(merged, cert, lab, {
      photo, publicUrl: `${PUBLIC_BASE_URL}/cert/${cert.cert_no}`, print: false,
    });
  }
  merged.end();
  sendPdf(res, await done, `certificates-${document.number}.pdf`);
}));

module.exports = router;
module.exports.loadDocument = loadDocument;
