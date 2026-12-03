'use strict';
/* Certificates: list/filter (§6.2), finish page (§6.6), standalone create (§6.7),
   description builder (§8), photos, WhatsApp share, bulk actions. */

const express = require('express');
const multer = require('multer');
const { query, one, all, tx } = require('../db');
const {
  ah, badRequest, notFound, conflict, pagination, str, nilIfEmpty, numOrNull,
} = require('../lib/http');
const { requireAuth, requireAdmin, audit } = require('../auth');
const { parseNumbersFilter } = require('../lib/numbers');
const { buildDescription, BuildError, DEFAULT_COMMENT } = require('../lib/description');
const { createCertificate, pickReportFormat } = require('../services/certificates');
const { nextCounterBlock } = require('../services/counters');
const { getLab } = require('../services/labs');
const photos = require('../services/photos');
const { istToUtc, formatDateTime, formatDate } = require('../lib/dates');
const { renderCertificatePdf, drawCertificate, displayWeight } = require('../pdf/certificate');
const { PUBLIC_BASE_URL } = require('../env');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: photos.MAX_BYTES } });

const certUrl = (certNo) => `${PUBLIC_BASE_URL}/cert/${certNo}`;

async function loadCert(labId, id) {
  const c = await one(
    `SELECT c.*, cu.name AS customer_name, cu.phone AS customer_phone, cu.code AS customer_code
       FROM certificates c JOIN customers cu ON cu.id = c.customer_id
      WHERE c.id = $1 AND c.lab_id = $2 AND c.deleted_at IS NULL`,
    [id, labId],
  );
  if (!c) throw notFound('Certificate not found');
  return c;
}

/* ------------------------------------------------------------------ list */
router.get('/certificates', requireAuth, ah(async (req, res) => {
  const { page, pageSize, offset, limit } = pagination(req.query);
  const params = [req.lab_id];
  const where = ['c.lab_id = $1', 'c.deleted_at IS NULL'];
  const add = (v) => { params.push(v); return `$${params.length}`; };

  const status = str(req.query.status) || 'all';
  if (status === 'finished' || status === 'not_finished') where.push(`c.status = ${add(status)}`);

  const types = []
    .concat(req.query.type || [])
    .flatMap((t) => String(t).split(','))
    .map((t) => t.trim().toUpperCase())
    .filter((t) => ['JD', 'GS', 'LD', 'RD'].includes(t));
  if (types.length) where.push(`c.report_type = ANY(${add(types)})`);

  const q = str(req.query.q);
  if (q) {
    const p = add(`%${q}%`);
    where.push(`(c.cert_no ILIKE ${p} OR c.long_code ILIKE ${p} OR c.alpax_code ILIKE ${p}
                 OR cu.name ILIKE ${p} OR cu.phone ILIKE ${p} OR c.description ILIKE ${p}
                 OR c.color ILIKE ${p} OR c.comments ILIKE ${p})`);
  }

  const numbers = str(req.query.numbers);
  if (numbers) {
    const parsed = parseNumbersFilter(numbers, 'c.serial_no', params.length + 1);
    if (parsed) { where.push(parsed.sql); params.push(...parsed.params); }
  }

  const customer = str(req.query.customer);
  if (customer) {
    if (/^\d+$/.test(customer) && customer.length < 8) {
      where.push(`c.customer_id = ${add(Number(customer))}`);
    } else {
      const p = add(`%${customer}%`);
      where.push(`(cu.name ILIKE ${p} OR cu.phone ILIKE ${p})`);
    }
  }

  const from = istToUtc(req.query.issued_from, req.query.issued_from_time, false);
  const to = istToUtc(req.query.issued_to, req.query.issued_to_time, true);
  if (from) where.push(`COALESCE(c.finished_at, c.created_at) >= ${add(from)}`);
  if (to) where.push(`COALESCE(c.finished_at, c.created_at) <= ${add(to)}`);

  for (const col of ['report_format', 'color', 'clarity']) {
    const v = str(req.query[col]);
    if (v) where.push(`c.${col} ILIKE ${add(`%${v}%`)}`);
  }
  if (str(req.query.created_by)) where.push(`c.created_by = ${add(Number(req.query.created_by))}`);
  if (str(req.query.document_number)) where.push(`d.number = ${add(Number(req.query.document_number))}`);

  const sortMap = {
    'serial_no desc': 'c.serial_no DESC',
    'serial_no asc': 'c.serial_no ASC',
    'date desc': 'COALESCE(c.finished_at, c.created_at) DESC',
    'date asc': 'COALESCE(c.finished_at, c.created_at) ASC',
    'customer asc': 'cu.name ASC',
  };
  const sort = sortMap[str(req.query.sort).toLowerCase()] || 'c.serial_no DESC';

  const base = `FROM certificates c
                  JOIN customers cu ON cu.id = c.customer_id
                  LEFT JOIN documents d ON d.id = c.document_id
                 WHERE ${where.join(' AND ')}`;
  const total = Number((await one(`SELECT count(*) AS n ${base}`, params)).n);

  params.push(limit, offset);
  const rows = await all(
    `SELECT c.*, cu.name AS customer_name, cu.phone AS customer_phone, d.number AS document_number
       ${base} ORDER BY ${sort} LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );

  res.json({
    items: rows.map((r) => ({
      id: r.id,
      serial_no: r.serial_no,
      cert_no: r.cert_no,
      long_code: r.long_code,
      alpax_code: r.alpax_code,
      customer: { id: r.customer_id, name: r.customer_name, phone: r.customer_phone },
      description: r.description,
      weight_g: r.weight_g,
      report_type: r.report_type,
      report_format: r.report_format,
      color: r.color,
      clarity: r.clarity,
      status: r.status,
      document_number: r.document_number ? Number(r.document_number) : null,
      date: r.finished_at || r.created_at,
      date_display: formatDateTime(r.finished_at || r.created_at),
    })),
    total,
    page,
    page_size: pageSize,
  });
}));

/* -------------------------------------------------- standalone creation */
router.post('/certificates', requireAuth, ah(async (req, res) => {
  const customerId = Number(req.body.customer_id);
  if (!customerId) throw badRequest('Pick a customer first');
  const customer = await one(
    'SELECT * FROM customers WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL', [customerId, req.lab_id],
  );
  if (!customer) throw notFound('Customer not found');

  const lab = await getLab(req.lab_id);
  const reportType = ['JD', 'GS', 'LD', 'RD'].includes(str(req.body.report_type).toUpperCase())
    ? str(req.body.report_type).toUpperCase() : 'JD';

  const [serialNo] = await nextCounterBlock(lab.id, 'certificate_serial', 1);
  const cert = await tx((client) => createCertificate(client, lab, {
    serial_no: serialNo,
    customer_id: customer.id,
    report_type: reportType,
    description: nilIfEmpty(req.body.description),
    weight_g: numOrNull(req.body.weight_g),
    report_format: pickReportFormat(customer, lab),
    receipt_notes: {},
    builder_state: {
      metal: '', item: str(req.body.description), polish: '',
      weight_g: numOrNull(req.body.weight_g) ?? '', pcs: '', stone: '', gem_count: '', colored_count: '', ct_wt: '',
    },
    created_by: req.user.id,
  }));

  await audit(req, 'certificate', cert.id, 'create', { cert_no: cert.cert_no, standalone: true });
  res.status(201).json({ id: cert.id, cert_no: cert.cert_no, long_code: cert.long_code, serial_no: cert.serial_no });
}));

/* -------------------------------------------------------- finish page data */
router.get('/certificates/:id/edit', requireAuth, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  const photo = c.primary_photo_id ? await photos.getPhoto(req.lab_id, c.primary_photo_id) : null;

  const [templates, lookups, frequent] = await Promise.all([
    all('SELECT id, text FROM comment_templates WHERE lab_id = $1 ORDER BY sort_order, id', [req.lab_id]),
    all('SELECT kind, value FROM lookup_values WHERE lab_id = $1 AND is_active ORDER BY kind, sort_order, value', [req.lab_id]),
    all(
      `SELECT 'color' AS kind, color AS value, count(*) AS n FROM certificates
        WHERE lab_id = $1 AND deleted_at IS NULL AND color IS NOT NULL AND color <> '' GROUP BY color
        UNION ALL
       SELECT 'clarity', clarity, count(*) FROM certificates
        WHERE lab_id = $1 AND deleted_at IS NULL AND clarity IS NOT NULL AND clarity <> '' GROUP BY clarity
        UNION ALL
       SELECT 'shape_cut', shape_cut, count(*) FROM certificates
        WHERE lab_id = $1 AND deleted_at IS NULL AND shape_cut IS NOT NULL AND shape_cut <> '' GROUP BY shape_cut
        ORDER BY n DESC LIMIT 60`,
      [req.lab_id],
    ),
  ]);

  const suggestions = {};
  for (const l of lookups) (suggestions[l.kind] = suggestions[l.kind] || []).push(l.value);
  for (const f of frequent) {
    const list = suggestions[f.kind] = suggestions[f.kind] || [];
    if (!list.includes(f.value)) list.push(f.value);
  }

  res.json({
    certificate: {
      id: c.id,
      cert_no: c.cert_no,
      long_code: c.long_code,
      alpax_code: c.alpax_code,
      serial_no: c.serial_no,
      report_type: c.report_type,
      status: c.status,
      description: c.description,
      shape_cut: c.shape_cut,
      total_est_weight: c.total_est_weight,
      color: c.color,
      clarity: c.clarity,
      comments: c.comments,
      report_format: c.report_format,
      weight_g: c.weight_g,
      customer: { id: c.customer_id, name: c.customer_name, phone: c.customer_phone, code: c.customer_code },
      finished_at: c.finished_at,
      finished_at_display: formatDateTime(c.finished_at),
      public_url: certUrl(c.cert_no),
    },
    heading: `Finish ${(await getLab(req.lab_id)).suffix_map[c.report_type] || 'ART'}`,
    photo: photo ? { id: photo.id, url: photos.publicUrl(photo.storage_key), thumb: photos.publicUrl(photo.thumb_key) } : null,
    receipt_notes: c.receipt_notes || {},
    builder_state: c.builder_state || {},
    comment_templates: templates,
    default_comment: DEFAULT_COMMENT,
    suggestions,
  });
}));

/* --------------------------------------------------------------- draft save */
const EDITABLE = ['description', 'shape_cut', 'total_est_weight', 'color', 'clarity', 'comments', 'report_format'];

router.patch('/certificates/:id', requireAuth, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  const sets = [];
  const params = [];
  const set = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };
  for (const col of EDITABLE) if (req.body[col] !== undefined) set(col, nilIfEmpty(req.body[col]));
  if (req.body.builder_state !== undefined) set('builder_state', JSON.stringify(req.body.builder_state || {}));
  if (!sets.length) return res.json({ certificate: c });

  params.push(c.id);
  const { rows } = await query(
    `UPDATE certificates SET ${sets.join(', ')}, updated_at = now(), pdf_cache_key = NULL
      WHERE id = $${params.length} RETURNING *`, params,
  );
  await audit(req, 'certificate', c.id, 'save_draft');
  return res.json({ certificate: rows[0] });
}));

/* ------------------------------------------------------------------ finish */
router.post('/certificates/:id/finish', requireAuth, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);

  const description = str(req.body.description);
  const reportFormat = str(req.body.report_format) || c.report_format;
  if (description.length < 10) throw badRequest('Description is required (at least 10 characters)');
  if (!reportFormat) throw badRequest('Report format is required');

  const warnings = [];
  const shapeCut = str(req.body.shape_cut);
  const totalEst = str(req.body.total_est_weight);
  const color = str(req.body.color);
  const clarity = str(req.body.clarity);
  if (!shapeCut) warnings.push('Shape / Cut is empty');
  if (!totalEst) warnings.push('Total estimated weight is empty');
  if (!color) warnings.push('Color is empty');
  if (!clarity) warnings.push('Clarity is empty');
  if (warnings.length && !req.body.force) {
    return res.status(200).json({ ok: false, warnings, needs_confirmation: true });
  }

  const updated = await tx(async (client) => {
    const { rows } = await client.query(
      `UPDATE certificates
          SET description = $1, shape_cut = $2, total_est_weight = $3, color = $4, clarity = $5,
              comments = $6, report_format = $7, status = 'finished',
              finished_at = COALESCE(finished_at, now()), finished_by = $8,
              builder_state = COALESCE($9::jsonb, builder_state),
              pdf_cache_key = NULL, updated_at = now()
        WHERE id = $10 RETURNING *`,
      [description, nilIfEmpty(shapeCut), nilIfEmpty(totalEst), nilIfEmpty(color), nilIfEmpty(clarity),
        nilIfEmpty(req.body.comments), reportFormat, req.user.id,
        req.body.builder_state ? JSON.stringify(req.body.builder_state) : null, c.id],
    );
    await client.query(
      'UPDATE customers SET last_report_format_used = $1, updated_at = now() WHERE id = $2',
      [reportFormat, c.customer_id],
    );
    return rows[0];
  });

  await audit(req, 'certificate', c.id, c.status === 'finished' ? 'refinish' : 'finish', { report_format: reportFormat });
  return res.json({
    ok: true,
    cert_no: updated.cert_no,
    long_code: updated.long_code,
    serial_no: updated.serial_no,
    public_url: certUrl(updated.cert_no),
    pdf_url: `/api/public/certificates/${updated.cert_no}/pdf`,
    warnings,
    message: 'Certificate Finished!',
  });
}));

router.delete('/certificates/:id', requireAdmin, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  await query('UPDATE certificates SET deleted_at = now(), updated_at = now() WHERE id = $1', [c.id]);
  await audit(req, 'certificate', c.id, 'delete', { cert_no: c.cert_no });
  res.json({ ok: true });
}));

/* ------------------------------------------------------------------- bulk */
router.post('/certificates/bulk', requireAuth, ah(async (req, res) => {
  const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(Number).filter(Boolean);
  const action = str(req.body.action);
  if (!ids.length) throw badRequest('Select at least one certificate');

  const rows = await all(
    'SELECT * FROM certificates WHERE lab_id = $1 AND id = ANY($2) AND deleted_at IS NULL',
    [req.lab_id, ids],
  );
  if (!rows.length) throw notFound('No matching certificates');

  if (action === 'delete') {
    if (req.user.role !== 'admin') throw conflict('Only an admin can delete certificates');
    await query('UPDATE certificates SET deleted_at = now() WHERE id = ANY($1)', [rows.map((r) => r.id)]);
    await audit(req, 'certificate', ids.join(','), 'bulk_delete');
    return res.json({ ok: true, deleted: rows.length });
  }

  if (action === 'print' || action === 'download_zip') {
    const lab = await getLab(req.lab_id);
    const PDFDocument = require('pdfkit');
    const merged = new PDFDocument({ size: [842, 540], margin: 0, autoFirstPage: false });
    const chunks = [];
    merged.on('data', (ch) => chunks.push(ch));
    const done = new Promise((resolve) => merged.on('end', () => resolve(Buffer.concat(chunks))));
    for (const cert of rows) {
      const photo = cert.primary_photo_id ? await one('SELECT * FROM photos WHERE id = $1', [cert.primary_photo_id]) : null;
      merged.addPage({ size: [842, 540], margin: 0 });
      await drawCertificate(merged, cert, lab, {
        photo, publicUrl: certUrl(cert.cert_no), print: action === 'print',
      });
    }
    merged.end();
    const buf = await done;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="certificates.pdf"`);
    return res.send(buf);
  }

  throw badRequest('Unknown bulk action');
}));

/* ----------------------------------------------------------------- photos */
router.post('/certificates/:id/photo', requireAuth, upload.single('photo'), ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  if (!req.file) throw badRequest('No image received');
  if (!photos.ACCEPTED.test(req.file.mimetype || '')) throw badRequest('Upload a jpg, png, webp or heic image');

  const photo = await photos.storeImage(req.file.buffer, {
    labId: req.lab_id, userId: req.user.id, source: 'upload', originalName: req.file.originalname,
  });
  await query('UPDATE photos SET certificate_id = $1 WHERE id = $2', [c.id, photo.id]);
  await query('UPDATE certificates SET primary_photo_id = $1, pdf_cache_key = NULL, updated_at = now() WHERE id = $2',
    [photo.id, c.id]);
  await audit(req, 'certificate', c.id, 'photo');
  res.json({
    message: 'Photo saved.',
    photo: { id: photo.id, url: photos.publicUrl(photo.storage_key), thumb: photos.publicUrl(photo.thumb_key) },
  });
}));

router.post('/certificates/:id/photo/from-inbox', requireAuth, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  const photo = await photos.getPhoto(req.lab_id, Number(req.body.photo_id));
  if (!photo) throw notFound('Photo not found');
  await query('UPDATE photos SET certificate_id = $1 WHERE id = $2', [c.id, photo.id]);
  await query('UPDATE certificates SET primary_photo_id = $1, pdf_cache_key = NULL, updated_at = now() WHERE id = $2',
    [photo.id, c.id]);
  await audit(req, 'certificate', c.id, 'photo_from_inbox', { photo_id: photo.id });
  res.json({
    message: 'Photo saved.',
    photo: { id: photo.id, url: photos.publicUrl(photo.storage_key), thumb: photos.publicUrl(photo.thumb_key) },
  });
}));

/* --------------------------------------------------------------- WhatsApp */
router.post('/certificates/:id/share/whatsapp', requireAuth, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  const lab = await getLab(req.lab_id);
  const phone = String(c.customer_phone || '').replace(/\D/g, '');
  const text = (lab.whatsapp_template || 'Your {lab} certificate {cert_no} is ready: {url}')
    .replace('{lab}', lab.short_name || lab.name)
    .replace('{cert_no}', c.cert_no)
    .replace('{url}', certUrl(c.cert_no));
  const url = `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(text)}`;
  await audit(req, 'certificate', c.id, 'share_whatsapp');
  res.json({ url, text });
}));

/* ------------------------------------------------------ description builder */
router.post('/description/build', requireAuth, ah(async (req, res) => {
  try {
    const out = buildDescription(req.body.inputs || req.body, req.body.current || {});
    if (req.body.certificate_id) {
      await query('UPDATE certificates SET builder_state = $1, updated_at = now() WHERE id = $2 AND lab_id = $3',
        [JSON.stringify(req.body.inputs || req.body), Number(req.body.certificate_id), req.lab_id]);
    }
    res.json(out);
  } catch (err) {
    if (err instanceof BuildError) throw badRequest(err.message);
    throw err;
  }
}));

/* Staff preview of the PDF (E-COPY mark off with ?print=1). */
router.get('/certificates/:id/pdf', requireAuth, ah(async (req, res) => {
  const c = await loadCert(req.lab_id, req.params.id);
  const lab = await getLab(req.lab_id);
  const photo = c.primary_photo_id ? await photos.getPhoto(req.lab_id, c.primary_photo_id) : null;
  const buf = await renderCertificatePdf(c, lab, {
    photo, publicUrl: certUrl(c.cert_no), print: req.query.print === '1',
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${c.cert_no}.pdf"`);
  res.send(buf);
}));

module.exports = router;
module.exports.loadCert = loadCert;
module.exports.certUrl = certUrl;
module.exports.displayWeight = displayWeight;
module.exports.formatDate = formatDate;
