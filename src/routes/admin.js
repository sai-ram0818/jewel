'use strict';
/* Administration (§10): users, lab settings, lookup lists, comment templates,
   and a read-only audit trail. Admin role only. */

const express = require('express');
const { query, one, all, tx } = require('../db');
const { ah, badRequest, notFound, conflict, pagination, str, nilIfEmpty } = require('../lib/http');
const { requireAuth, requireAdmin, audit, hashPassword } = require('../auth');
const { invalidateLab } = require('../services/labs');

const router = express.Router();
router.use(requireAuth, requireAdmin);

/* ----------------------------------------------------------------- users */
router.get('/users', ah(async (req, res) => {
  res.json({
    items: await all(
      'SELECT id, username, display_name, role, is_active, created_at FROM users WHERE lab_id = $1 ORDER BY id',
      [req.lab_id],
    ),
  });
}));

router.post('/users', ah(async (req, res) => {
  const username = str(req.body.username).toLowerCase();
  const password = str(req.body.password);
  const role = str(req.body.role) || 'staff';
  if (!username) throw badRequest('Username is required');
  if (password.length < 8) throw badRequest('Password must be at least 8 characters');
  if (!['admin', 'staff', 'grader'].includes(role)) throw badRequest('Role must be admin, staff or grader');

  const clash = await one('SELECT id FROM users WHERE lab_id = $1 AND username = $2', [req.lab_id, username]);
  if (clash) throw conflict('That username is taken');

  const { rows } = await query(
    `INSERT INTO users (lab_id, username, display_name, password_hash, role)
     VALUES ($1,$2,$3,$4,$5) RETURNING id, username, display_name, role, is_active`,
    [req.lab_id, username, str(req.body.display_name) || username, hashPassword(password), role],
  );
  await audit(req, 'user', rows[0].id, 'create', { username, role });
  res.status(201).json({ user: rows[0] });
}));

router.patch('/users/:id', ah(async (req, res) => {
  const user = await one('SELECT * FROM users WHERE id = $1 AND lab_id = $2', [req.params.id, req.lab_id]);
  if (!user) throw notFound('User not found');

  const sets = [];
  const params = [];
  const set = (c, v) => { params.push(v); sets.push(`${c} = $${params.length}`); };
  if (req.body.display_name !== undefined) set('display_name', str(req.body.display_name));
  if (req.body.role !== undefined) {
    const role = str(req.body.role);
    if (!['admin', 'staff', 'grader'].includes(role)) throw badRequest('Unknown role');
    if (user.id === req.user.id && role !== 'admin') throw badRequest('You cannot remove your own admin role');
    set('role', role);
  }
  if (req.body.is_active !== undefined) {
    if (user.id === req.user.id && !req.body.is_active) throw badRequest('You cannot deactivate yourself');
    set('is_active', !!req.body.is_active);
  }
  if (req.body.password !== undefined) {
    const pw = str(req.body.password);
    if (pw.length < 8) throw badRequest('Password must be at least 8 characters');
    set('password_hash', hashPassword(pw));
  }
  if (!sets.length) throw badRequest('Nothing to change');

  params.push(user.id);
  const { rows } = await query(
    `UPDATE users SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length}
     RETURNING id, username, display_name, role, is_active`, params,
  );
  await audit(req, 'user', user.id, 'update', { fields: Object.keys(req.body) });
  res.json({ user: rows[0] });
}));

/* ---------------------------------------------------------- lab settings */
const LAB_FIELDS = ['name', 'short_name', 'cert_prefix', 'plan_name', 'logo_url', 'address', 'phone',
  'terms_url', 'gstin', 'whatsapp_template', 'default_report_format'];

router.get('/lab', ah(async (req, res) => {
  res.json({ lab: await one('SELECT * FROM labs WHERE id = $1', [req.lab_id]) });
}));

router.patch('/lab', ah(async (req, res) => {
  const sets = [];
  const params = [];
  const set = (c, v) => { params.push(v); sets.push(`${c} = $${params.length}`); };
  for (const f of LAB_FIELDS) if (req.body[f] !== undefined) set(f, nilIfEmpty(req.body[f]));
  if (req.body.plan_cert_quota !== undefined) set('plan_cert_quota', Number(req.body.plan_cert_quota) || null);
  for (const f of ['plan_period_start', 'plan_period_end']) {
    if (req.body[f] !== undefined) set(f, nilIfEmpty(req.body[f]));
  }
  if (req.body.suffix_map !== undefined) set('suffix_map', JSON.stringify(req.body.suffix_map || {}));
  if (!sets.length) throw badRequest('Nothing to change');

  params.push(req.lab_id);
  const { rows } = await query(
    `UPDATE labs SET ${sets.join(', ')}, updated_at = now() WHERE id = $${params.length} RETURNING *`, params,
  );
  invalidateLab();
  await audit(req, 'lab', req.lab_id, 'update', { fields: Object.keys(req.body) });
  res.json({ lab: rows[0] });
}));

/* -------------------------------------------------------------- lookups */
router.get('/lookups', ah(async (req, res) => {
  const rows = await all(
    'SELECT * FROM lookup_values WHERE lab_id = $1 ORDER BY kind, sort_order, value', [req.lab_id],
  );
  const byKind = {};
  for (const r of rows) (byKind[r.kind] = byKind[r.kind] || []).push(r);
  res.json({ kinds: byKind });
}));

/* Replace one kind's list wholesale - the admin screen sends the full list. */
router.put('/lookups/:kind', ah(async (req, res) => {
  const kind = str(req.params.kind);
  const values = (Array.isArray(req.body.values) ? req.body.values : []).map(str).filter(Boolean);
  await tx(async (client) => {
    await client.query('DELETE FROM lookup_values WHERE lab_id = $1 AND kind = $2', [req.lab_id, kind]);
    let i = 0;
    for (const v of values) {
      i += 1;
      await client.query(
        `INSERT INTO lookup_values (lab_id, kind, value, sort_order) VALUES ($1,$2,$3,$4)
         ON CONFLICT (lab_id, kind, value) DO UPDATE SET sort_order = EXCLUDED.sort_order`,
        [req.lab_id, kind, v, i],
      );
    }
  });
  await audit(req, 'lookup', kind, 'replace', { count: values.length });
  res.json({ kind, values });
}));

/* ---------------------------------------------------- comment templates */
router.get('/comment-templates', ah(async (req, res) => {
  res.json({
    items: await all('SELECT * FROM comment_templates WHERE lab_id = $1 ORDER BY sort_order, id', [req.lab_id]),
  });
}));

router.put('/comment-templates', ah(async (req, res) => {
  const items = (Array.isArray(req.body.items) ? req.body.items : []).map(str).filter(Boolean);
  await tx(async (client) => {
    await client.query('DELETE FROM comment_templates WHERE lab_id = $1', [req.lab_id]);
    let i = 0;
    for (const text of items) {
      i += 1;
      await client.query(
        'INSERT INTO comment_templates (lab_id, text, sort_order) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [req.lab_id, text, i],
      );
    }
  });
  await audit(req, 'comment_templates', 'all', 'replace', { count: items.length });
  res.json({ items });
}));

/* ------------------------------------------------------------ audit log */
router.get('/audit', ah(async (req, res) => {
  const { page, pageSize, offset, limit } = pagination(req.query);
  const params = [req.lab_id];
  const where = ['a.lab_id = $1'];
  if (str(req.query.entity)) { params.push(str(req.query.entity)); where.push(`a.entity = $${params.length}`); }
  if (str(req.query.entity_id)) { params.push(str(req.query.entity_id)); where.push(`a.entity_id = $${params.length}`); }

  const total = Number((await one(`SELECT count(*) AS n FROM audit_log a WHERE ${where.join(' AND ')}`, params)).n);
  params.push(limit, offset);
  const items = await all(
    `SELECT a.*, u.display_name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
      WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  res.json({ items, total, page, page_size: pageSize });
}));

module.exports = router;
