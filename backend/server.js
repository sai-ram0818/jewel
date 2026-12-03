'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { normalizePhone } = require('../frontend/public/js/phone.js');
const { normalizeEmail } = require('../frontend/public/js/email.js');

/* ------------------------------------------------------------------ config */
const ROOT = __dirname;
const FRONTEND = path.join(ROOT, '..', 'frontend');
const CONFIG_PATH = path.join(ROOT, 'config.json');
if (!fs.existsSync(CONFIG_PATH)) fs.copyFileSync(path.join(ROOT, 'config.example.json'), CONFIG_PATH);
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

/* Staff-only application: the single sign-in is admin email + password. */
const CC = String(config.defaultCountryCode || '91');
const PORT = Number(process.env.PORT || config.port || 3000);
const SESSION_DAYS = 7;

const GOLD_RATES = config.goldRates || { '24K': 12850, '22K': 11780, '18K': 9640, Silver: 165 };

/* The authorised admin accounts come from config.json (git-ignored), never from source code.
   Each is seeded once; passwords are stored only as scrypt hashes. */
const SEED_ADMINS = (Array.isArray(config.admins) ? config.admins : []).filter((a) => {
  const ok = a && a.email && a.password && String(a.password).length >= 8;
  if (a && a.email && !ok) console.warn(`  ! Skipping admin ${a.email}: set a password (8+ chars) in config.json`);
  return ok;
}).map((a) => ({ email: String(a.email).trim().toLowerCase(), name: a.name || a.email, password: String(a.password) }));

/* ---------------------------------------------------------------- database */
fs.mkdirSync(path.join(ROOT, 'data'), { recursive: true });
const db = new DatabaseSync(path.join(ROOT, 'data', 'sairam.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS admins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_login_at TEXT
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL CHECK (role IN ('admin','customer')),
    subject_id INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    expires_ms INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    role TEXT NOT NULL,
    identifier TEXT NOT NULL,
    method TEXT NOT NULL,
    success INTEGER NOT NULL,
    detail TEXT,
    ip TEXT,
    day TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    category TEXT NOT NULL,
    purity TEXT NOT NULL,
    weight_g REAL NOT NULL,
    stone_value INTEGER NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    tag TEXT
  );

  /* ---- Digital reception ---- */
  CREATE TABLE IF NOT EXISTS rc_customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    email TEXT,
    address TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    created_by_admin_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rc_cust_name ON rc_customers(name);
  CREATE INDEX IF NOT EXISTS idx_rc_cust_phone ON rc_customers(phone);

  CREATE TABLE IF NOT EXISTS rc_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    doc_no TEXT NOT NULL UNIQUE,
    doc_type TEXT NOT NULL DEFAULT 'receipt',
    customer_id INTEGER NOT NULL REFERENCES rc_customers(id),
    status TEXT NOT NULL DEFAULT 'pending',
    total_amount INTEGER NOT NULL DEFAULT 0,
    notes TEXT,                                -- grading request / comments
    delivery_date TEXT,
    submitted_by TEXT,                         -- contact person / admin submitting
    reception_mode TEXT,                       -- reception | recheck | screening
    item_type TEXT,                            -- jewelry | lab_grown | natural_diamond | uncut_diamond
    delivered_at TEXT,
    delivered_to TEXT,
    delivered_by_admin_id INTEGER,
    archived_at TEXT,
    archived_by_admin_id INTEGER,
    archive_reason TEXT,
    created_at TEXT NOT NULL,
    created_day TEXT NOT NULL,
    created_by_admin_id INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rc_doc_status ON rc_documents(status);
  CREATE INDEX IF NOT EXISTS idx_rc_doc_customer ON rc_documents(customer_id);

  CREATE TABLE IF NOT EXISTS rc_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES rc_documents(id) ON DELETE CASCADE,
    name TEXT NOT NULL,          -- "Description" value from the reception dropdown
    category TEXT,
    purity TEXT,
    weight_g REAL NOT NULL DEFAULT 0,
    ct_weight REAL,              -- carat weight for stones
    qty INTEGER NOT NULL DEFAULT 1,
    amount INTEGER NOT NULL DEFAULT 0,
    hallmark_no TEXT,
    report TEXT,                 -- lab report no / internal report ref
    metal TEXT,                  -- Gold | Yellow Gold | White Gold | Rose Gold | Platinum | Silver
    style TEXT,                  -- free text
    remarks TEXT,
    position INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS uploads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    filename TEXT NOT NULL,
    mime TEXT NOT NULL,
    size INTEGER NOT NULL,
    caption TEXT,
    uploaded_at TEXT NOT NULL,
    uploaded_by_admin_id INTEGER,
    uploaded_by_name TEXT
  );

  CREATE TABLE IF NOT EXISTS showcase (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    sku TEXT,
    category TEXT,
    collection TEXT,
    occasion TEXT,
    gender TEXT,
    metal TEXT,
    purity TEXT,
    weight_g REAL,
    stone_type TEXT,
    stone_weight_ct REAL,
    certification TEXT,
    price_inr INTEGER,
    making_charges_pct REAL,
    stock INTEGER DEFAULT 0,
    description TEXT,
    care TEXT,
    tags TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    featured INTEGER NOT NULL DEFAULT 0,
    hero_image_id INTEGER,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    created_by_admin_id INTEGER
  );
  CREATE TABLE IF NOT EXISTS showcase_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    showcase_id INTEGER NOT NULL REFERENCES showcase(id) ON DELETE CASCADE,
    upload_id INTEGER NOT NULL REFERENCES uploads(id),
    position INTEGER NOT NULL DEFAULT 0,
    UNIQUE(showcase_id, upload_id)
  );
  CREATE INDEX IF NOT EXISTS idx_sc_status ON showcase(status, sort_order);

  CREATE TABLE IF NOT EXISTS rc_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES rc_documents(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                        -- created | updated | status | delivered | archived | restored | note
    admin_id INTEGER,
    admin_name TEXT,
    detail TEXT,
    created_at TEXT NOT NULL
  );
`);

/* v3 migration: customer sign-in is gone. Anyone who used to log in as a customer
   is no longer a principal here, so their tables and sessions are removed. */
{
  const hasUsers = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='users'").get();
  if (hasUsers) {
    const kept = db.prepare('SELECT COUNT(*) AS c FROM users').get().c;
    db.exec('DROP TABLE IF EXISTS users');
    db.exec('DROP TABLE IF EXISTS users_v1');
    if (kept) console.log(`  • Removed the customer login table (${kept} record${kept === 1 ? '' : 's'}).`);
  }
  db.exec('DROP INDEX IF EXISTS idx_otp_target');
  db.exec('DROP INDEX IF EXISTS idx_otp_day');
  db.exec('DROP INDEX IF EXISTS idx_otp_phone');
  db.exec('DROP TABLE IF EXISTS otp_requests');
  db.prepare("DELETE FROM sessions WHERE role <> 'admin'").run();
  db.prepare("DELETE FROM login_events WHERE role <> 'admin'").run();
}

const nowIso = () => new Date().toISOString();
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const [saltHex, hashHex] = String(stored).split(':');
  if (!saltHex || !hashHex) return false;
  const calc = crypto.scryptSync(String(pw), Buffer.from(saltHex, 'hex'), 64);
  const want = Buffer.from(hashHex, 'hex');
  return want.length === calc.length && crypto.timingSafeEqual(want, calc);
}
const DUMMY_HASH = hashPassword(crypto.randomBytes(12).toString('hex'));

// Seed admins (only missing ones, so edits to existing passwords survive restarts)
{
  const exists = db.prepare('SELECT 1 FROM admins WHERE email = ?');
  const insert = db.prepare('INSERT INTO admins (email, name, password_hash, created_at) VALUES (?, ?, ?, ?)');
  for (const a of SEED_ADMINS) if (!exists.get(a.email)) insert.run(a.email, a.name, hashPassword(a.password), nowIso());
}

// Seed the demo collection
if (db.prepare('SELECT COUNT(*) AS c FROM products').get().c === 0) {
  const ins = db.prepare('INSERT INTO products (name, category, purity, weight_g, stone_value, stock, tag) VALUES (?, ?, ?, ?, ?, ?, ?)');
  [
    ['Lakshmi Temple Necklace', 'Necklaces', '22K', 48.5, 0, 3, 'Bestseller'],
    ['Kundan Bridal Choker', 'Necklaces', '22K', 62.0, 38000, 2, 'Bridal'],
    ['Mango Mala Haram', 'Necklaces', '22K', 85.2, 0, 1, 'Heritage'],
    ['Solitaire Diamond Ring', 'Rings', '18K', 4.2, 145000, 5, 'Certified'],
    ['Rose Gold Infinity Band', 'Rings', '18K', 5.1, 0, 9, 'New'],
    ['Peacock Jhumka Earrings', 'Earrings', '22K', 14.8, 0, 7, 'Bestseller'],
    ['Diamond Halo Studs', 'Earrings', '18K', 3.6, 62000, 6, 'Certified'],
    ['Classic Kada Bangles (Pair)', 'Bangles', '22K', 32.0, 0, 4, null],
    ['Filigree Bangle Set', 'Bangles', '22K', 40.4, 0, 2, 'Handcrafted'],
  ].forEach((p) => ins.run(...p));
}

function productPrice(p) {
  const rate = GOLD_RATES[p.purity] || GOLD_RATES['22K'];
  const making = 0.14; // 14% making charges
  return Math.round(p.weight_g * rate * (1 + making) + p.stone_value);
}

/* ------------------------------------------------------------------ helpers */
function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function createSession(res, role, subjectId) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO sessions (token_hash, role, subject_id, created_at, expires_ms) VALUES (?, ?, ?, ?, ?)')
    .run(sha256(token), role, subjectId, nowIso(), Date.now() + SESSION_DAYS * 864e5);
  res.setHeader('Set-Cookie', `sj_sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}`);
}

function getPrincipal(req) {
  const token = parseCookies(req).sj_sid;
  if (!token) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(sha256(token));
  if (!s) return null;
  if (s.expires_ms < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(s.token_hash);
    return null;
  }
  if (s.role !== 'admin') {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(s.token_hash);
    return null;
  }
  const a = db.prepare('SELECT id, email, name, created_at, last_login_at FROM admins WHERE id = ?').get(s.subject_id);
  return a ? { role: 'admin', ...a } : null;
}

const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now();
  const arr = (buckets.get(key) || []).filter((x) => t - x < windowMs);
  if (arr.length >= max) { buckets.set(key, arr); return false; }
  arr.push(t);
  buckets.set(key, arr);
  return true;
}

function logEvent(req, role, identifier, method, success, detail) {
  db.prepare('INSERT INTO login_events (role, identifier, method, success, detail, ip, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(role, identifier, method, success ? 1 : 0, detail || null, req.ip || null, today(), nowIso());
}
/* --------------------------------------------------------------------- app */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', process.env.NODE_ENV === 'production' ? 1 : 'loopback');

/* ------------------------------------------------------- IGII lab backend */
/* The certificate system (Postgres / Neon) owns /api/* and the public /cert/*
   pages. The older Sairam store API below it lives under /api/store/*. */
/* One sign-in for both halves: the lab API accepts the store admin cookie. */
require('./src/auth').setStoreResolver((req) => getPrincipal(req));
app.use(require('./src/app'));
// Reception, admin flows: tiny JSON. Upload/showcase routes raise the limit themselves.
app.use('/api/uploads', express.json({ limit: '15mb' }));
app.use('/api/showcase', express.json({ limit: '15mb' }));
app.use(express.json({ limit: '64kb' }));
fs.mkdirSync(path.join(ROOT, 'data', 'uploads'), { recursive: true });
app.use('/uploads', express.static(path.join(ROOT, 'data', 'uploads'), { maxAge: '30d', fallthrough: true }));

app.get('/', (req, res) => {
  if (getPrincipal(req)) return res.redirect('/dashboard');
  res.sendFile(path.join(FRONTEND, 'views', 'index.html'));
});
app.get('/dashboard', (req, res) => {
  if (!getPrincipal(req)) return res.redirect('/');
  res.sendFile(path.join(FRONTEND, 'views', 'dashboard.html'));
});
/* Scripts and stylesheets change often; let the browser revalidate instead of
   serving a stale copy of the dashboard's JS. Images keep a long cache. */
app.use(express.static(path.join(FRONTEND, 'public'), {
  index: false,
  setHeaders(res, file) {
    if (/\.(js|css|html)$/.test(file)) res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.get('/api/store/config', (req, res) => {
  res.json({ defaultCountryCode: CC, staffOnly: true });
});

/* The only sign-in: admin email + password. Accounts come from config.json. */
app.post('/api/store/auth/admin', (req, res) => {
  if (!rateLimit('admin:' + req.ip, 6, 5 * 60e3)) {
    return res.status(429).json({ error: 'Too many sign-in attempts. Please wait 5 minutes.' });
  }
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '');
  if (!email || !password) return res.status(400).json({ error: 'Enter your admin email and password.' });

  const admin = db.prepare('SELECT * FROM admins WHERE email = ?').get(email);
  const ok = admin ? verifyPassword(password, admin.password_hash) : (verifyPassword(password, DUMMY_HASH), false);
  if (!ok) {
    logEvent(req, 'admin', email, 'password', false, admin ? 'wrong password' : 'not an admin');
    return res.status(401).json({ error: 'Invalid credentials. Only authorised admin accounts can sign in here.' });
  }
  db.prepare('UPDATE admins SET last_login_at = ? WHERE id = ?').run(nowIso(), admin.id);
  logEvent(req, 'admin', email, 'password', true);
  createSession(res, 'admin', admin.id);
  res.json({ ok: true, redirect: '/dashboard' });
});

app.post('/api/store/auth/logout', (req, res) => {
  const token = parseCookies(req).sj_sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', 'sj_sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

function requireAdmin(req, res, next) {
  const p = getPrincipal(req);
  if (!p) return res.status(401).json({ error: 'Please sign in to continue.' });
  req.principal = p;
  next();
}

app.get('/api/store/me', requireAdmin, (req, res) => res.json({ me: req.principal }));

app.get('/api/store/dashboard', requireAdmin, (req, res) => {
  const me = req.principal;
  const d = today();
  const products = db.prepare('SELECT * FROM products ORDER BY id').all().map((p) => ({ ...p, price: productPrice(p) }));
  const one = (sql, ...args) => db.prepare(sql).get(...args).c;

  // Documents handled per day, last 7 days (the store's real workload).
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(); dt.setDate(dt.getDate() - i);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    last7.push({ day: key, docs: one('SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND created_day = ?', key) });
  }

  const overdue = db.prepare(`SELECT COUNT(*) AS c FROM rc_documents
    WHERE archived_at IS NULL AND status = 'pending' AND delivery_date IS NOT NULL AND delivery_date < ?`).get(d).c;

  res.json({
    me,
    goldRates: GOLD_RATES,
    products,
    stats: {
      docsTotal: one('SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL'),
      docsToday: one('SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND created_day = ?', d),
      pending: one("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'pending'"),
      delivered: one("SELECT COUNT(*) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'delivered'"),
      overdue,
      pendingValue: db.prepare("SELECT COALESCE(SUM(total_amount),0) AS c FROM rc_documents WHERE archived_at IS NULL AND status = 'pending'").get().c,
      customers: one('SELECT COUNT(*) AS c FROM rc_customers'),
      newCustomersToday: one('SELECT COUNT(*) AS c FROM rc_customers WHERE substr(created_at,1,10) = ?', d),
      showcaseLive: one("SELECT COUNT(*) AS c FROM showcase WHERE status = 'active'"),
      showcaseTotal: one('SELECT COUNT(*) AS c FROM showcase'),
      photos: one('SELECT COUNT(*) AS c FROM uploads'),
      loginsToday: one('SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 1', d),
      failedToday: one('SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 0', d),
      inventoryValue: products.reduce((s, p) => s + p.price * p.stock, 0),
      pieces: products.reduce((s, p) => s + p.stock, 0),
      last7,
    },
    recentDocs: db.prepare(`SELECT d.id, d.doc_no, d.doc_type, d.status, d.total_amount, d.created_at, d.delivery_date,
        c.name AS customer_name, c.phone AS customer_phone
      FROM rc_documents d JOIN rc_customers c ON c.id = d.customer_id
      WHERE d.archived_at IS NULL ORDER BY d.id DESC LIMIT 8`).all(),
    customers: db.prepare(`SELECT c.id, c.name, c.phone, c.email, c.address, c.notes, c.created_at,
        (SELECT COUNT(*) FROM rc_documents x WHERE x.customer_id = c.id) AS doc_count,
        (SELECT COALESCE(SUM(x.total_amount),0) FROM rc_documents x WHERE x.customer_id = c.id) AS total_value,
        (SELECT MAX(x.created_at) FROM rc_documents x WHERE x.customer_id = c.id) AS last_doc_at
      FROM rc_customers c ORDER BY c.id DESC LIMIT 500`).all(),
    activity: db.prepare('SELECT role, identifier, method, success, detail, created_at FROM login_events ORDER BY id DESC LIMIT 50').all(),
    admins: db.prepare('SELECT email, name, created_at, last_login_at FROM admins ORDER BY id').all(),
  });
});

/* =============================== Reception =============================== */

const DOC_NO_START = Number(config.docNoStart || 1000001);
function nextDocNo() {
  const row = db.prepare("SELECT doc_no FROM rc_documents WHERE doc_no GLOB '[0-9]*' ORDER BY CAST(doc_no AS INTEGER) DESC LIMIT 1").get();
  const next = row ? Number(row.doc_no) + 1 : DOC_NO_START;
  return String(next);
}

function logEv(docId, admin, kind, detail) {
  db.prepare('INSERT INTO rc_events (document_id, kind, admin_id, admin_name, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(docId, kind, admin.id, admin.name, detail || null, nowIso());
}

function docSummary(d) {
  const items = db.prepare('SELECT id, name, category, purity, weight_g, ct_weight, qty, amount, hallmark_no, report, metal, style, remarks FROM rc_items WHERE document_id = ? ORDER BY position, id').all(d.id);
  const cust = db.prepare('SELECT id, name, phone, email FROM rc_customers WHERE id = ?').get(d.customer_id) || {};
  const pieces = items.reduce((s, i) => s + (i.qty || 1), 0);
  const weight = items.reduce((s, i) => s + (i.weight_g || 0) * (i.qty || 1), 0);
  const ct = items.reduce((s, i) => s + ((i.ct_weight || 0) * (i.qty || 1)), 0);
  return { ...d, customer: cust, items, pieces, total_weight_g: Math.round(weight * 1000) / 1000, total_ct: Math.round(ct * 1000) / 1000 };
}

function cleanItemRow(it, i) {
  return {
    name: String(it.name || '').trim(),      // description dropdown value
    report: String(it.report || '').trim() || null,
    category: String(it.category || '').trim() || null,
    purity: String(it.purity || '').trim() || null,
    weight_g: Number(it.weight_g) || 0,
    ct_weight: it.ct_weight === '' || it.ct_weight == null ? null : Number(it.ct_weight),
    qty: Math.max(1, Math.round(Number(it.qty) || 1)),
    amount: Math.max(0, Math.round(Number(it.amount) || 0)),
    metal: String(it.metal || '').trim() || null,
    style: String(it.style || '').trim() || null,
    hallmark_no: String(it.hallmark_no || '').trim() || null,
    remarks: String(it.remarks || '').trim() || null,
    position: i,
  };
}

const RECEPTION_MODES = ['reception', 'recheck', 'screening'];
const ITEM_TYPES = ['jewelry', 'lab_grown', 'natural_diamond', 'uncut_diamond'];

/* ---------- list ---------- */
app.get('/api/reception', requireAdmin, (req, res) => {
  const scope = String(req.query.scope || 'active'); // active | inactive | all
  const q = String(req.query.q || '').trim().toLowerCase();
  const type = String(req.query.type || '');

  let where = '1=1';
  const args = [];
  if (scope === 'active') where += " AND d.status != 'archived'";
  else if (scope === 'inactive') where += " AND d.status = 'archived'";
  if (type && ['receipt', 'invoice', 'estimate', 'repair', 'order'].includes(type)) { where += ' AND d.doc_type = ?'; args.push(type); }
  if (q) {
    where += ' AND (LOWER(d.doc_no) LIKE ? OR LOWER(c.name) LIKE ? OR c.phone LIKE ? OR LOWER(c.email) LIKE ?)';
    const like = `%${q}%`;
    args.push(like, like, `%${q.replace(/\D/g, '')}%`, like);
  }

  const rows = db.prepare(`
    SELECT d.*, c.name AS customer_name, c.phone AS customer_phone, c.email AS customer_email,
           (SELECT COALESCE(SUM(qty), 0) FROM rc_items WHERE document_id = d.id) AS item_count,
           (SELECT COALESCE(SUM(weight_g * qty), 0) FROM rc_items WHERE document_id = d.id) AS total_weight_g
    FROM rc_documents d JOIN rc_customers c ON c.id = d.customer_id
    WHERE ${where}
    ORDER BY d.id DESC LIMIT 400
  `).all(...args);

  const d = today();
  const stats = {
    pending: db.prepare("SELECT COUNT(*) AS c FROM rc_documents WHERE status IN ('pending','ready')").get().c,
    deliveredToday: db.prepare("SELECT COUNT(*) AS c FROM rc_documents WHERE delivered_at IS NOT NULL AND SUBSTR(delivered_at,1,10) = ?").get(d).c,
    newToday: db.prepare('SELECT COUNT(*) AS c FROM rc_documents WHERE created_day = ?').get(d).c,
    archivedCount: db.prepare("SELECT COUNT(*) AS c FROM rc_documents WHERE status = 'archived'").get().c,
    valueOut: db.prepare("SELECT COALESCE(SUM(total_amount),0) AS v FROM rc_documents WHERE delivered_at IS NOT NULL AND SUBSTR(delivered_at,1,10) = ?").get(d).v,
    piecesOut: db.prepare(`
      SELECT COALESCE(SUM(i.qty),0) AS p FROM rc_items i
      JOIN rc_documents d ON d.id = i.document_id
      WHERE d.delivered_at IS NOT NULL AND SUBSTR(d.delivered_at,1,10) = ?`).get(d).p,
  };

  res.json({ documents: rows, stats });
});

/* ---------- customers ---------- */
app.get('/api/reception/customers', requireAdmin, (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  let rows;
  if (q) {
    const like = `%${q}%`;
    rows = db.prepare(`SELECT id, name, phone, email FROM rc_customers
      WHERE LOWER(name) LIKE ? OR phone LIKE ? OR LOWER(email) LIKE ?
      ORDER BY name LIMIT 20`).all(like, `%${q.replace(/\D/g, '')}%`, like);
  } else {
    rows = db.prepare('SELECT id, name, phone, email FROM rc_customers ORDER BY id DESC LIMIT 20').all();
  }
  res.json({ customers: rows });
});

app.post('/api/reception/customers', requireAdmin, (req, res) => {
  const b = req.body || {};
  let name = String(b.name || '').trim();
  let phone = null;
  if (b.phone && String(b.phone).trim()) {
    const n = normalizePhone(b.phone, CC);
    if (!n.ok) return res.status(400).json({ error: n.error });
    phone = n.e164;
  }
  let email = null;
  if (b.email && String(b.email).trim()) {
    const n = normalizeEmail(b.email);
    if (!n.ok) return res.status(400).json({ error: n.error });
    email = n.email;
  }
  if (!name && !phone) return res.status(400).json({ error: 'Please enter a name or a phone number.' });
  if (!name && phone) name = phone.replace(/^\+91/, '');
  // If a customer with the same phone already exists, reuse it
  if (phone) {
    const existing = db.prepare('SELECT id, name, phone, email FROM rc_customers WHERE phone = ?').get(phone);
    if (existing) return res.json({ customer: existing, reused: true });
  }
  const info = db.prepare(`INSERT INTO rc_customers (name, phone, email, address, notes, created_at, created_by_admin_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(name, phone, email, String(b.address || '').trim() || null, String(b.notes || '').trim() || null, nowIso(), req.principal.id);
  const row = db.prepare('SELECT id, name, phone, email FROM rc_customers WHERE id = ?').get(Number(info.lastInsertRowid));
  res.json({ customer: row });
});

/* ---------- active admins (for "submitted by" dropdown) ---------- */
app.get('/api/reception/admins', requireAdmin, (req, res) => {
  const rows = db.prepare('SELECT id, name, email FROM admins ORDER BY name').all();
  res.json({ admins: rows });
});

/* ---------- create / view / archive / restore ---------- */
app.post('/api/reception/documents', requireAdmin, (req, res) => {
  const b = req.body || {};
  const customerId = Number(b.customer_id);
  if (!customerId || !db.prepare('SELECT 1 FROM rc_customers WHERE id = ?').get(customerId)) {
    return res.status(400).json({ error: 'Please pick or create a customer first.' });
  }
  const types = ['receipt', 'invoice', 'estimate', 'repair', 'order'];
  const type = types.includes(b.doc_type) ? b.doc_type : 'receipt';
  const items = Array.isArray(b.items) ? b.items : [];
  if (!items.length) return res.status(400).json({ error: 'Add at least one item to the document.' });

  const cleanItems = items.map(cleanItemRow).filter((it) => it.name);
  if (!cleanItems.length) return res.status(400).json({ error: 'Add at least one item with a description.' });

  const total = cleanItems.reduce((s, it) => s + it.amount * it.qty, 0);
  const docNo = nextDocNo();
  const t = nowIso();
  const deliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(b.delivery_date || '') ? b.delivery_date : null;
  const receptionMode = RECEPTION_MODES.includes(b.reception_mode) ? b.reception_mode : 'reception';
  const itemType = ITEM_TYPES.includes(b.item_type) ? b.item_type : 'jewelry';
  const submittedBy = String(b.submitted_by || '').trim() || req.principal.name;

  db.exec('BEGIN');
  let id;
  try {
    const info = db.prepare(`INSERT INTO rc_documents
      (doc_no, doc_type, customer_id, status, total_amount, notes, delivery_date, submitted_by, reception_mode, item_type, created_at, created_day, created_by_admin_id)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(docNo, type, customerId, total, String(b.notes || '').trim() || null, deliveryDate, submittedBy, receptionMode, itemType, t, today(), req.principal.id);
    id = Number(info.lastInsertRowid);
    const ins = db.prepare(`INSERT INTO rc_items (document_id, name, category, purity, weight_g, ct_weight, qty, amount, hallmark_no, report, metal, style, remarks, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of cleanItems) ins.run(id, it.name, it.category, it.purity, it.weight_g, it.ct_weight, it.qty, it.amount, it.hallmark_no, it.report, it.metal, it.style, it.remarks, it.position);
    logEv(id, req.principal, 'created', `${receptionMode}/${itemType} with ${cleanItems.length} item${cleanItems.length === 1 ? '' : 's'}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Create reception document failed:', err);
    return res.status(500).json({ error: 'Could not save the document. Please try again.' });
  }
  res.json({ document: docSummary(db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id)) });
});

/* ---------- edit ---------- */
app.put('/api/reception/documents/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const d = db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id);
  if (!d) return res.status(404).json({ error: 'Document not found.' });
  if (d.status === 'archived') return res.status(400).json({ error: 'Restore this document before editing.' });
  if (d.status === 'delivered') return res.status(400).json({ error: 'A delivered document cannot be edited. Undo delivery first.' });

  const b = req.body || {};
  const types = ['receipt', 'invoice', 'estimate', 'repair', 'order'];
  const type = types.includes(b.doc_type) ? b.doc_type : d.doc_type;
  const items = Array.isArray(b.items) ? b.items : [];
  const cleanItems = items.map(cleanItemRow).filter((it) => it.name);
  if (!cleanItems.length) return res.status(400).json({ error: 'Add at least one item with a description.' });

  const total = cleanItems.reduce((s, it) => s + it.amount * it.qty, 0);
  const deliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(b.delivery_date || '') ? b.delivery_date : (b.delivery_date === null || b.delivery_date === '' ? null : d.delivery_date);
  const receptionMode = RECEPTION_MODES.includes(b.reception_mode) ? b.reception_mode : d.reception_mode || 'reception';
  const itemType = ITEM_TYPES.includes(b.item_type) ? b.item_type : d.item_type || 'jewelry';
  const submittedBy = (b.submitted_by != null ? String(b.submitted_by).trim() : d.submitted_by) || req.principal.name;
  const customerId = Number(b.customer_id) || d.customer_id;
  if (customerId !== d.customer_id && !db.prepare('SELECT 1 FROM rc_customers WHERE id = ?').get(customerId)) {
    return res.status(400).json({ error: 'Customer not found.' });
  }

  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE rc_documents SET doc_type = ?, customer_id = ?, total_amount = ?, notes = ?, delivery_date = ?, submitted_by = ?, reception_mode = ?, item_type = ? WHERE id = ?`)
      .run(type, customerId, total, String(b.notes || '').trim() || null, deliveryDate, submittedBy, receptionMode, itemType, id);
    db.prepare('DELETE FROM rc_items WHERE document_id = ?').run(id);
    const ins = db.prepare(`INSERT INTO rc_items (document_id, name, category, purity, weight_g, ct_weight, qty, amount, hallmark_no, report, metal, style, remarks, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of cleanItems) ins.run(id, it.name, it.category, it.purity, it.weight_g, it.ct_weight, it.qty, it.amount, it.hallmark_no, it.report, it.metal, it.style, it.remarks, it.position);
    logEv(id, req.principal, 'updated', `Edited: ${cleanItems.length} item${cleanItems.length === 1 ? '' : 's'}`);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    console.error('Update reception document failed:', err);
    return res.status(500).json({ error: 'Could not save changes. Please try again.' });
  }
  res.json({ document: docSummary(db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id)) });
});

app.get('/api/reception/documents/:id', requireAdmin, (req, res) => {
  const d = db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(Number(req.params.id));
  if (!d) return res.status(404).json({ error: 'Document not found.' });
  const events = db.prepare('SELECT kind, admin_name, detail, created_at FROM rc_events WHERE document_id = ? ORDER BY id').all(d.id);
  res.json({ document: docSummary(d), events });
});

app.post('/api/reception/documents/:id/status', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const d = db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id);
  if (!d) return res.status(404).json({ error: 'Document not found.' });
  const to = String((req.body && req.body.status) || '');
  const allowed = { pending: ['ready'], ready: ['pending', 'delivered'], delivered: ['ready'] };
  if (d.status === 'archived') return res.status(400).json({ error: 'This document is archived. Restore it first.' });
  if (!allowed[d.status] || !allowed[d.status].includes(to)) return res.status(400).json({ error: `Cannot move ${d.status} → ${to}.` });

  const t = nowIso();
  if (to === 'delivered') {
    const deliveredTo = String((req.body && req.body.delivered_to) || '').trim();
    if (!deliveredTo) return res.status(400).json({ error: "Enter the name of the person who collected it." });
    db.prepare("UPDATE rc_documents SET status = 'delivered', delivered_at = ?, delivered_to = ?, delivered_by_admin_id = ? WHERE id = ?")
      .run(t, deliveredTo, req.principal.id, id);
    logEv(id, req.principal, 'delivered', `Handed over to ${deliveredTo}`);
  } else {
    const clear = to === 'ready' && d.status === 'delivered' ? ", delivered_at = NULL, delivered_to = NULL, delivered_by_admin_id = NULL" : '';
    db.prepare(`UPDATE rc_documents SET status = ? ${clear} WHERE id = ?`).run(to, id);
    logEv(id, req.principal, 'status', `${d.status} → ${to}`);
  }
  res.json({ document: docSummary(db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id)) });
});

app.post('/api/reception/documents/:id/archive', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const d = db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id);
  if (!d) return res.status(404).json({ error: 'Document not found.' });
  if (d.status === 'archived') return res.status(400).json({ error: 'Already archived.' });
  const reason = String((req.body && req.body.reason) || '').trim() || 'Archived by admin';
  db.prepare("UPDATE rc_documents SET status = 'archived', archived_at = ?, archived_by_admin_id = ?, archive_reason = ? WHERE id = ?")
    .run(nowIso(), req.principal.id, reason, id);
  logEv(id, req.principal, 'archived', reason);
  res.json({ ok: true });
});

app.post('/api/reception/documents/:id/restore', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const d = db.prepare('SELECT * FROM rc_documents WHERE id = ?').get(id);
  if (!d) return res.status(404).json({ error: 'Document not found.' });
  if (d.status !== 'archived') return res.status(400).json({ error: 'Only archived documents can be restored.' });
  const back = d.delivered_at ? 'delivered' : 'pending';
  db.prepare("UPDATE rc_documents SET status = ?, archived_at = NULL, archived_by_admin_id = NULL, archive_reason = NULL WHERE id = ?").run(back, id);
  logEv(id, req.principal, 'restored', `Restored to ${back}`);
  res.json({ ok: true });
});

/* ================================ Uploads ================================ */
const ALLOWED_MIME = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };

app.get('/api/uploads', requireAdmin, (req, res) => {
  const scope = String(req.query.scope || 'all');
  const rows = db.prepare('SELECT id, filename, mime, size, caption, uploaded_at, uploaded_by_name FROM uploads ORDER BY id DESC LIMIT 400').all();
  const list = rows.map((r) => ({ ...r, url: `/uploads/${r.filename}` }));
  if (scope === 'unused') {
    const used = new Set(db.prepare('SELECT DISTINCT upload_id AS id FROM showcase_images').all().map((x) => x.id));
    return res.json({ uploads: list.filter((r) => !used.has(r.id)) });
  }
  res.json({ uploads: list });
});

app.post('/api/uploads', requireAdmin, (req, res) => {
  const b = req.body || {};
  const dataUrl = String(b.dataUrl || '');
  const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!m) return res.status(400).json({ error: 'Please send a valid image file.' });
  const mime = m[1].toLowerCase();
  const ext = ALLOWED_MIME[mime];
  if (!ext) return res.status(400).json({ error: 'Only JPG, PNG, WEBP, GIF or AVIF images are supported.' });
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 10 * 1024 * 1024) return res.status(413).json({ error: 'That image is larger than 10 MB. Please resize it and try again.' });

  const stem = crypto.randomBytes(8).toString('hex');
  const filename = `${Date.now()}-${stem}.${ext}`;
  const abs = path.join(ROOT, 'data', 'uploads', filename);
  fs.writeFileSync(abs, buf);
  const info = db.prepare('INSERT INTO uploads (filename, mime, size, caption, uploaded_at, uploaded_by_admin_id, uploaded_by_name) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(filename, mime, buf.length, String(b.caption || '').trim() || null, nowIso(), req.principal.id, req.principal.name);
  const row = db.prepare('SELECT id, filename, mime, size, caption, uploaded_at, uploaded_by_name FROM uploads WHERE id = ?').get(Number(info.lastInsertRowid));
  res.json({ upload: { ...row, url: `/uploads/${row.filename}` } });
});

app.put('/api/uploads/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = db.prepare('SELECT 1 FROM uploads WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'Upload not found.' });
  const caption = String((req.body || {}).caption || '').trim().slice(0, 200) || null;
  db.prepare('UPDATE uploads SET caption = ? WHERE id = ?').run(caption, id);
  const row = db.prepare('SELECT id, filename, mime, size, caption, uploaded_at, uploaded_by_name FROM uploads WHERE id = ?').get(id);
  res.json({ upload: { ...row, url: `/uploads/${row.filename}` } });
});

app.delete('/api/uploads/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const u = db.prepare('SELECT * FROM uploads WHERE id = ?').get(id);
  if (!u) return res.status(404).json({ error: 'Upload not found.' });
  const inUse = db.prepare('SELECT COUNT(*) AS c FROM showcase_images WHERE upload_id = ?').get(id).c;
  if (inUse) return res.status(409).json({ error: 'This photo is used by a showcase ornament. Remove it there first.' });
  try { fs.unlinkSync(path.join(ROOT, 'data', 'uploads', u.filename)); } catch (e) {}
  db.prepare('DELETE FROM uploads WHERE id = ?').run(id);
  res.json({ ok: true });
});

/* ================================ Showcase ================================ */
const SC_STATUS = ['active', 'draft', 'archived', 'sold'];

function scPublic(row) {
  if (!row) return null;
  const imgs = db.prepare(`SELECT si.id, si.upload_id, si.position, u.filename FROM showcase_images si
    JOIN uploads u ON u.id = si.upload_id WHERE si.showcase_id = ? ORDER BY si.position, si.id`).all(row.id);
  return {
    ...row,
    featured: !!row.featured,
    tags: row.tags ? row.tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
    images: imgs.map((i) => ({ id: i.upload_id, url: `/uploads/${i.filename}`, position: i.position })),
    hero_url: row.hero_image_id ? (imgs.find((i) => i.upload_id === row.hero_image_id)?.url || (imgs[0] && `/uploads/${imgs[0].filename}`) || null) : (imgs[0] ? `/uploads/${imgs[0].filename}` : null),
  };
}

app.get('/api/showcase', requireAdmin, (req, res) => {
  const me = getPrincipal(req);
  const isAdmin = me && me.role === 'admin';
  const scope = String(req.query.scope || (isAdmin ? 'all' : 'active'));
  const q = String(req.query.q || '').trim().toLowerCase();
  let where = '1=1';
  const args = [];
  if (!isAdmin || scope === 'active') { where += " AND status = 'active'"; }
  else if (scope !== 'all' && SC_STATUS.includes(scope)) { where += ' AND status = ?'; args.push(scope); }
  if (q) { where += ' AND (LOWER(name) LIKE ? OR LOWER(sku) LIKE ? OR LOWER(category) LIKE ? OR LOWER(tags) LIKE ?)';
    const like = `%${q}%`; args.push(like, like, like, like); }
  const rows = db.prepare(`SELECT * FROM showcase WHERE ${where} ORDER BY featured DESC, sort_order ASC, id DESC LIMIT 400`).all(...args);
  const stats = isAdmin ? {
    total: db.prepare('SELECT COUNT(*) AS c FROM showcase').get().c,
    active: db.prepare("SELECT COUNT(*) AS c FROM showcase WHERE status = 'active'").get().c,
    draft: db.prepare("SELECT COUNT(*) AS c FROM showcase WHERE status = 'draft'").get().c,
    archived: db.prepare("SELECT COUNT(*) AS c FROM showcase WHERE status = 'archived'").get().c,
    featured: db.prepare('SELECT COUNT(*) AS c FROM showcase WHERE featured = 1').get().c,
  } : null;
  res.json({ ornaments: rows.map(scPublic), stats });
});

app.get('/api/showcase/:id', requireAdmin, (req, res) => {
  const row = db.prepare('SELECT * FROM showcase WHERE id = ?').get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'Ornament not found.' });
  const me = getPrincipal(req);
  if (row.status !== 'active' && !(me && me.role === 'admin')) return res.status(404).json({ error: 'Ornament not found.' });
  res.json({ ornament: scPublic(row) });
});

function cleanSc(b) {
  const out = {
    name: String(b.name || '').trim(),
    sku: String(b.sku || '').trim() || null,
    category: String(b.category || '').trim() || null,
    collection: String(b.collection || '').trim() || null,
    occasion: String(b.occasion || '').trim() || null,
    gender: String(b.gender || '').trim() || null,
    metal: String(b.metal || '').trim() || null,
    purity: String(b.purity || '').trim() || null,
    weight_g: b.weight_g === '' || b.weight_g == null ? null : Number(b.weight_g),
    stone_type: String(b.stone_type || '').trim() || null,
    stone_weight_ct: b.stone_weight_ct === '' || b.stone_weight_ct == null ? null : Number(b.stone_weight_ct),
    certification: String(b.certification || '').trim() || null,
    price_inr: b.price_inr === '' || b.price_inr == null ? null : Math.round(Number(b.price_inr)),
    making_charges_pct: b.making_charges_pct === '' || b.making_charges_pct == null ? null : Number(b.making_charges_pct),
    stock: Math.max(0, Math.round(Number(b.stock) || 0)),
    description: String(b.description || '').trim() || null,
    care: String(b.care || '').trim() || null,
    tags: (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(',')).map((t) => String(t).trim()).filter(Boolean).join(', ') || null,
    status: SC_STATUS.includes(b.status) ? b.status : 'active',
    featured: b.featured ? 1 : 0,
    sort_order: Math.round(Number(b.sort_order) || 0),
    hero_image_id: b.hero_image_id ? Number(b.hero_image_id) : null,
  };
  return out;
}

function saveScImages(ornamentId, imageIds) {
  const ids = Array.isArray(imageIds) ? imageIds.map(Number).filter((n) => n > 0) : [];
  db.prepare('DELETE FROM showcase_images WHERE showcase_id = ?').run(ornamentId);
  const ins = db.prepare('INSERT INTO showcase_images (showcase_id, upload_id, position) VALUES (?, ?, ?)');
  ids.forEach((uid, i) => { try { ins.run(ornamentId, uid, i); } catch (e) {} });
}

app.post('/api/showcase', requireAdmin, (req, res) => {
  const b = req.body || {};
  const data = cleanSc(b);
  if (!data.name) return res.status(400).json({ error: 'Please give the ornament a name.' });
  const t = nowIso();
  const cols = Object.keys(data);
  const info = db.prepare(`INSERT INTO showcase (${cols.join(', ')}, created_at, updated_at, created_by_admin_id)
    VALUES (${cols.map(() => '?').join(', ')}, ?, ?, ?)`)
    .run(...cols.map((k) => data[k]), t, t, req.principal.id);
  const id = Number(info.lastInsertRowid);
  if (Array.isArray(b.image_ids)) saveScImages(id, b.image_ids);
  if (!data.hero_image_id && Array.isArray(b.image_ids) && b.image_ids.length) {
    db.prepare('UPDATE showcase SET hero_image_id = ? WHERE id = ?').run(Number(b.image_ids[0]), id);
  }
  res.json({ ornament: scPublic(db.prepare('SELECT * FROM showcase WHERE id = ?').get(id)) });
});

app.put('/api/showcase/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM showcase WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Ornament not found.' });
  const b = req.body || {};
  const data = cleanSc(b);
  if (!data.name) return res.status(400).json({ error: 'Please give the ornament a name.' });
  const cols = Object.keys(data);
  db.prepare(`UPDATE showcase SET ${cols.map((c) => c + ' = ?').join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...cols.map((k) => data[k]), nowIso(), id);
  if (Array.isArray(b.image_ids)) saveScImages(id, b.image_ids);
  res.json({ ornament: scPublic(db.prepare('SELECT * FROM showcase WHERE id = ?').get(id)) });
});

app.delete('/api/showcase/:id', requireAdmin, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT 1 FROM showcase WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'Ornament not found.' });
  db.prepare('DELETE FROM showcase WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Clean up expired sessions hourly
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_ms < ?').run(Date.now()), 3600e3).unref();

app.listen(PORT, () => {
  console.log(`\n  Sairam Jewelers running at http://localhost:${PORT}`);
  const n = db.prepare('SELECT COUNT(*) AS c FROM admins').get().c;
  console.log(`  Staff sign-in only · ${n} admin account${n === 1 ? '' : 's'} from config.json\n`);
});
