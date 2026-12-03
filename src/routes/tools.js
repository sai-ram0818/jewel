'use strict';
/* Scan, diamond weight estimator, and reports (§10). */

const express = require('express');
const { one, all } = require('../db');
const { ah, badRequest, notFound, str } = require('../lib/http');
const { requireAuth } = require('../auth');
const { istToUtc, formatDate } = require('../lib/dates');

const router = express.Router();
router.use(requireAuth);

/* ------------------------------------------------------------------ scan */
router.get('/scan/:code', ah(async (req, res) => {
  const code = str(req.params.code);
  const cert = await one(
    `SELECT id, cert_no FROM certificates
      WHERE lab_id = $1 AND deleted_at IS NULL
        AND (upper(cert_no) = upper($2) OR upper(long_code) = upper($2) OR upper(alpax_code) = upper($2)
             OR (($2 ~ '^[0-9]+$') AND serial_no = NULLIF($2,'')::int))
      LIMIT 1`,
    [req.lab_id, code],
  );
  if (cert) return res.json({ kind: 'certificate', id: cert.id, cert_no: cert.cert_no });

  if (/^\d+$/.test(code)) {
    const doc = await one('SELECT id, number FROM documents WHERE lab_id = $1 AND number = $2 AND deleted_at IS NULL',
      [req.lab_id, Number(code)]);
    if (doc) return res.json({ kind: 'document', id: doc.id, number: Number(doc.number) });
  }
  throw notFound('Nothing matches that code');
}));

/* ------------------------------------------------- diamond weight estimate */
/* Standard trade formulas: carats = L x W x depth x factor (mm). */
const FACTORS = {
  round: 0.0061, oval: 0.0062, pear: 0.00615, marquise: 0.00565, heart: 0.0059,
  emerald: 0.0080, princess: 0.0080, radiant: 0.0081, cushion: 0.00815, asscher: 0.0080,
  baguette: 0.00915, trilliant: 0.0057,
};

router.post('/tools/diamond-weight', ah(async (req, res) => {
  const shape = str(req.body.shape).toLowerCase() || 'round';
  const factor = FACTORS[shape];
  if (!factor) throw badRequest(`Unknown shape. Use one of: ${Object.keys(FACTORS).join(', ')}`);

  const L = Number(req.body.length_mm);
  const W = Number(req.body.width_mm) || L;
  const D = Number(req.body.depth_mm);
  if (!(L > 0) || !(D > 0)) throw badRequest('Length and depth in millimetres are required');

  /* A round stone is measured by its average diameter, so L x W collapses to D^2. */
  const base = shape === 'round' ? ((L + W) / 2) ** 2 : L * W;
  const carats = base * D * factor;
  res.json({
    shape,
    length_mm: L,
    width_mm: W,
    depth_mm: D,
    factor,
    carats: Math.round(carats * 1000) / 1000,
    carats_display: `${(Math.round(carats * 100) / 100).toFixed(2)} Carats`,
  });
}));

/* --------------------------------------------------------------- reports */
router.get('/reports/certificates', ah(async (req, res) => {
  const from = istToUtc(req.query.from, null, false);
  const to = istToUtc(req.query.to, null, true);
  const groupBy = str(req.query.group_by) || 'day';

  const groups = {
    day: { sql: "to_char(COALESCE(c.finished_at, c.created_at) AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD')", label: 'date' },
    customer: { sql: 'cu.name', label: 'customer' },
    type: { sql: 'c.report_type', label: 'report_type' },
    user: { sql: "COALESCE(u.display_name, 'Unassigned')", label: 'user' },
  };
  const g = groups[groupBy];
  if (!g) throw badRequest('group_by must be day, customer, type or user');

  const params = [req.lab_id];
  const where = ['c.lab_id = $1', 'c.deleted_at IS NULL'];
  if (from) { params.push(from); where.push(`COALESCE(c.finished_at, c.created_at) >= $${params.length}`); }
  if (to) { params.push(to); where.push(`COALESCE(c.finished_at, c.created_at) <= $${params.length}`); }
  if (str(req.query.status)) { params.push(str(req.query.status)); where.push(`c.status = $${params.length}`); }

  const rows = await all(
    `SELECT ${g.sql} AS key, count(*) AS certificates, COALESCE(sum(c.weight_g), 0) AS total_weight_g
       FROM certificates c
       JOIN customers cu ON cu.id = c.customer_id
       LEFT JOIN users u ON u.id = COALESCE(c.finished_by, c.created_by)
      WHERE ${where.join(' AND ')}
      GROUP BY 1 ORDER BY 1`,
    params,
  );
  const items = rows.map((r) => ({
    [g.label]: r.key,
    certificates: Number(r.certificates),
    total_weight_g: Number(r.total_weight_g),
  }));

  if (str(req.query.format) === 'csv') {
    const head = [g.label, 'certificates', 'total_weight_g'];
    const csv = [head.join(',')]
      .concat(items.map((i) => head.map((h) => `"${String(i[h]).replace(/"/g, '""')}"`).join(',')))
      .join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="certificates-${groupBy}.csv"`);
    return res.send(csv);
  }

  return res.json({
    group_by: groupBy,
    from: from ? formatDate(from) : null,
    to: to ? formatDate(to) : null,
    items,
    totals: {
      certificates: items.reduce((s, i) => s + i.certificates, 0),
      total_weight_g: Math.round(items.reduce((s, i) => s + i.total_weight_g, 0) * 1000) / 1000,
    },
  });
}));

module.exports = router;
