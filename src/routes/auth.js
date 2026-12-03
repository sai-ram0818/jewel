'use strict';
const express = require('express');
const { query, one } = require('../db');
const { ah, badRequest, unauthorized, str } = require('../lib/http');
const auth = require('../auth');

const router = express.Router();

/* Very small in-memory throttle on failed logins. */
const attempts = new Map();
function throttle(key) {
  const now = Date.now();
  const rec = attempts.get(key) || { n: 0, until: 0 };
  if (rec.until > now) throw badRequest('Too many attempts. Try again in a minute.');
  return rec;
}
function failed(key) {
  const rec = attempts.get(key) || { n: 0, until: 0 };
  rec.n += 1;
  if (rec.n >= 8) { rec.until = Date.now() + 60_000; rec.n = 0; }
  attempts.set(key, rec);
}

router.post('/auth/login', ah(async (req, res) => {
  const username = str(req.body.username).toLowerCase();
  const password = str(req.body.password);
  if (!username || !password) throw badRequest('Username and password are required');
  throttle(username);

  const user = await one(
    'SELECT * FROM users WHERE lower(username) = $1 AND is_active = true ORDER BY id LIMIT 1',
    [username],
  );
  if (!user || !auth.verifyPassword(password, user.password_hash)) {
    failed(username);
    throw unauthorized('Wrong username or password');
  }
  attempts.delete(username);
  await auth.createSession(res, user);
  const lab = await one('SELECT id, name, short_name, lab_code, plan_name FROM labs WHERE id = $1', [user.lab_id]);
  res.json({
    user: { id: user.id, username: user.username, display_name: user.display_name, role: user.role },
    lab,
  });
}));

router.post('/auth/logout', ah(async (req, res) => {
  await auth.destroySession(req, res);
  res.json({ ok: true });
}));

router.get('/me', auth.requireAuth, ah(async (req, res) => {
  const lab = await one('SELECT * FROM labs WHERE id = $1', [req.lab_id]);
  res.json({ user: req.user, lab });
}));

router.patch('/me', auth.requireAuth, ah(async (req, res) => {
  const displayName = str(req.body.display_name);
  const password = str(req.body.password);
  const current = str(req.body.current_password);

  if (password) {
    if (password.length < 8) throw badRequest('New password must be at least 8 characters');
    const row = await one('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!auth.verifyPassword(current, row.password_hash)) throw badRequest('Current password is wrong');
    await query('UPDATE users SET password_hash = $1, updated_at = now() WHERE id = $2',
      [auth.hashPassword(password), req.user.id]);
  }
  if (displayName) {
    await query('UPDATE users SET display_name = $1, updated_at = now() WHERE id = $2', [displayName, req.user.id]);
  }
  await auth.audit(req, 'user', req.user.id, 'update', { display_name: !!displayName, password: !!password });
  const user = await one('SELECT id, username, display_name, role FROM users WHERE id = $1', [req.user.id]);
  res.json({ user });
}));

module.exports = router;
