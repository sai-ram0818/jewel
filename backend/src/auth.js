'use strict';
/* Session auth for the lab API. Cookie `igii_sid` holds a random token; only its
   SHA-256 is stored. Passwords use scrypt with a per-password salt. */

const crypto = require('crypto');
const { query, one } = require('./db');
const { SESSION_DAYS } = require('./env');
const { unauthorized, forbidden } = require('./lib/http');

const COOKIE = 'igii_sid';
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const dk = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${dk}`;
}

function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, salt, dk] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !dk) return false;
  const got = crypto.scryptSync(String(password), salt, 64);
  const want = Buffer.from(dk, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

async function createSession(res, user) {
  const token = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000);
  await query(
    'INSERT INTO sessions (token_hash, user_id, lab_id, expires_at) VALUES ($1,$2,$3,$4)',
    [sha256(token), user.id, user.lab_id, expires],
  );
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: SESSION_DAYS * 86_400_000,
    path: '/',
  });
  return token;
}

async function destroySession(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) await query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  res.clearCookie(COOKIE, { path: '/' });
}

/* The store app signs admins in with its own cookie. It hands us a resolver so
   one sign-in opens both halves: the store dashboard and the lab screens. */
let storeResolver = null;
function setStoreResolver(fn) { storeResolver = fn; }

/** The lab user behind a store admin, created on first use. */
async function labUserForStoreAdmin(admin) {
  const email = String(admin.email || '').toLowerCase();
  if (!email) return null;
  const found = await one(
    `SELECT id, lab_id, username, display_name, role, is_active
       FROM users WHERE lower(email) = $1 AND is_active LIMIT 1`, [email],
  );
  if (found) return found;
  const lab = await one('SELECT id FROM labs ORDER BY id LIMIT 1');
  if (!lab) return null;
  return one(
    `INSERT INTO users (lab_id, username, display_name, email, password_hash, role)
     VALUES ($1,$2,$3,$4,$5,'admin')
     ON CONFLICT (lab_id, username) DO UPDATE SET email = EXCLUDED.email
     RETURNING id, lab_id, username, display_name, role, is_active`,
    [lab.id, email, admin.name || email, email, hashPassword(crypto.randomBytes(24).toString('hex'))],
  );
}

/** Attaches req.user / req.lab_id when a valid session cookie is present. Never throws. */
async function loadPrincipal(req, _res, next) {
  try {
    const token = parseCookies(req)[COOKIE];
    if (token) {
      const row = await one(
        `SELECT u.id, u.lab_id, u.username, u.display_name, u.role, u.is_active
           FROM sessions s JOIN users u ON u.id = s.user_id
          WHERE s.token_hash = $1 AND s.expires_at > now()`,
        [sha256(token)],
      );
      if (row && row.is_active) { req.user = row; req.lab_id = row.lab_id; }
    }
    if (!req.user && storeResolver) {
      const admin = storeResolver(req);
      if (admin) {
        const user = await labUserForStoreAdmin(admin);
        if (user) { req.user = user; req.lab_id = user.lab_id; }
      }
    }
  } catch (err) {
    console.error('auth lookup failed:', err.message);
  }
  next();
}

const requireAuth = (req, _res, next) => (req.user ? next() : next(unauthorized()));

const requireRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(unauthorized());
  if (!roles.includes(req.user.role)) return next(forbidden(`Requires role: ${roles.join(' or ')}`));
  return next();
};

const requireAdmin = requireRole('admin');

/** Fire-and-forget audit entry. Never blocks the response path on failure. */
function audit(req, entity, entityId, action, diff) {
  const labId = req.lab_id || (req.user && req.user.lab_id);
  if (!labId) return Promise.resolve();
  return query(
    'INSERT INTO audit_log (lab_id, user_id, entity, entity_id, action, diff) VALUES ($1,$2,$3,$4,$5,$6)',
    [labId, req.user ? req.user.id : null, entity, String(entityId), action, diff ? JSON.stringify(diff) : null],
  ).catch((err) => console.error('audit write failed:', err.message));
}

module.exports = {
  COOKIE, hashPassword, verifyPassword, createSession, destroySession,
  loadPrincipal, setStoreResolver, requireAuth, requireAdmin, requireRole, audit, parseCookies, sha256,
};
