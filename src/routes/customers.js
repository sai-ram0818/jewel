'use strict';
/* Customers (§6.3). */

const express = require('express');
const { query, one, all, tx } = require('../db');
const {
  ah, badRequest, notFound, conflict, pagination, str, nilIfEmpty, normalizeLabPhone,
} = require('../lib/http');
const { requireAuth, requireAdmin, audit } = require('../auth');
const { customerCode } = require('../lib/ids');
const { getLab } = require('../services/labs');
const { formatDate } = require('../lib/dates');

const router = express.Router();
router.use(requireAuth);

const shape = (c) => ({
  ...c,
  membership_until_display: c.membership_until ? formatDate(c.membership_until) : null,
  is_member: !!(c.membership_until && new Date(c.membership_until) >= new Date(new Date().toDateString())),
});

router.get('/customers', ah(async (req, res) => {
  const { page, pageSize, offset, limit } = pagination(req.query);
  const q = str(req.query.q);
  const params = [req.lab_id];
  let where = 'lab_id = $1 AND deleted_at IS NULL';
  if (q) {
    params.push(`%${q}%`);
    where += ` AND (name ILIKE $${params.length} OR phone ILIKE $${params.length} OR code ILIKE $${params.length})`;
  }
  const total = Number((await one(`SELECT count(*) AS n FROM customers WHERE ${where}`, params)).n);
  params.push(limit, offset);
  const items = await all(
    `SELECT * FROM customers WHERE ${where} ORDER BY id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  res.json({ items: items.map(shape), total, page, page_size: pageSize });
}));

/* Type-ahead for the New Document modal. */
router.get('/customers/lookup', ah(async (req, res) => {
  const q = str(req.query.q);
  if (!q) return res.json({ items: [] });
  const items = await all(
    `SELECT id, code, name, phone, contact_person, default_report_format, last_report_format_used
       FROM customers
      WHERE lab_id = $1 AND deleted_at IS NULL
        AND (phone LIKE $2 OR name ILIKE $3 OR code ILIKE $3)
      ORDER BY (phone LIKE $2) DESC, id DESC
      LIMIT 10`,
    [req.lab_id, `${q.replace(/\D/g, '')}%`, `%${q}%`],
  );
  return res.json({ items });
}));

router.post('/customers', ah(async (req, res) => {
  const name = str(req.body.name);
  if (!name) throw badRequest('Name is required');
  const phone = normalizeLabPhone(req.body.phone, { allowForeign: !!req.body.foreign });

  const existing = await one(
    'SELECT * FROM customers WHERE lab_id = $1 AND phone = $2 AND deleted_at IS NULL',
    [req.lab_id, phone],
  );
  if (existing) throw conflict('A customer with this phone already exists', { customer: shape(existing) });

  const lab = await getLab(req.lab_id);
  const customer = await tx(async (client) => {
    const { rows } = await client.query(
      `INSERT INTO customers (lab_id, phone, name, contact_person, address, gst, default_report_format)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [req.lab_id, phone, name, nilIfEmpty(req.body.contact_person), nilIfEmpty(req.body.address),
        nilIfEmpty(req.body.gst), nilIfEmpty(req.body.default_report_format)],
    );
    const row = rows[0];
    const code = customerCode(lab.lab_code, row.id);
    const upd = await client.query('UPDATE customers SET code = $1 WHERE id = $2 RETURNING *', [code, row.id]);
    return upd.rows[0];
  });

  await audit(req, 'customer', customer.id, 'create', { name, phone });
  res.status(201).json({ customer: shape(customer) });
}));

router.get('/customers/:id', ah(async (req, res) => {
  const c = await one('SELECT * FROM customers WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL',
    [req.params.id, req.lab_id]);
  if (!c) throw notFound('Customer not found');
  const stats = await one(
    `SELECT count(*) FILTER (WHERE deleted_at IS NULL) AS certificates
       FROM certificates WHERE customer_id = $1`, [c.id],
  );
  res.json({ customer: shape(c), certificates: Number(stats.certificates) });
}));

router.patch('/customers/:id', ah(async (req, res) => {
  const c = await one('SELECT * FROM customers WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL',
    [req.params.id, req.lab_id]);
  if (!c) throw notFound('Customer not found');

  const sets = [];
  const params = [];
  const set = (col, val) => { params.push(val); sets.push(`${col} = $${params.length}`); };

  if (req.body.name !== undefined) {
    const name = str(req.body.name);
    if (!name) throw badRequest('Name cannot be empty');
    set('name', name);
  }
  if (req.body.phone !== undefined) {
    const phone = normalizeLabPhone(req.body.phone, { allowForeign: !!req.body.foreign });
    const clash = await one(
      'SELECT id FROM customers WHERE lab_id = $1 AND phone = $2 AND id <> $3 AND deleted_at IS NULL',
      [req.lab_id, phone, c.id],
    );
    if (clash) throw conflict('Another customer already uses this phone', { id: clash.id });
    set('phone', phone);
  }
  for (const col of ['contact_person', 'address', 'gst', 'default_report_format']) {
    if (req.body[col] !== undefined) set(col, nilIfEmpty(req.body[col]));
  }
  if (req.body.branch !== undefined) set('branch', Number(req.body.branch) || 0);
  if (!sets.length) return res.json({ customer: shape(c) });

  params.push(c.id);
  const { rows } = await query(
    `UPDATE customers SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length} RETURNING *`,
    params,
  );
  await audit(req, 'customer', c.id, 'update', req.body);
  return res.json({ customer: shape(rows[0]) });
}));

router.post('/customers/:id/membership', ah(async (req, res) => {
  const years = Number(req.body.years);
  if (!Number.isFinite(years) || years <= 0 || years > 25) throw badRequest('Duration must be 1-25 years');
  const c = await one('SELECT * FROM customers WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL',
    [req.params.id, req.lab_id]);
  if (!c) throw notFound('Customer not found');

  const { rows } = await query(
    `UPDATE customers
        SET membership_until = (GREATEST(CURRENT_DATE, COALESCE(membership_until, CURRENT_DATE)) + ($1 || ' years')::interval)::date,
            updated_at = now()
      WHERE id = $2 RETURNING *`,
    [String(Math.trunc(years)), c.id],
  );
  await audit(req, 'customer', c.id, 'membership', { years });
  res.json({ customer: shape(rows[0]) });
}));

router.delete('/customers/:id', requireAdmin, ah(async (req, res) => {
  const c = await one('SELECT * FROM customers WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL',
    [req.params.id, req.lab_id]);
  if (!c) throw notFound('Customer not found');
  const open = await one(
    "SELECT count(*) AS n FROM documents WHERE customer_id = $1 AND status = 'active' AND deleted_at IS NULL",
    [c.id],
  );
  if (Number(open.n) > 0) throw conflict('This customer still has active documents. Close them first.');
  await query('UPDATE customers SET deleted_at = now() WHERE id = $1', [c.id]);
  await audit(req, 'customer', c.id, 'delete', { name: c.name });
  res.json({ ok: true });
}));

module.exports = router;
