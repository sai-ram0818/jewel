'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const { normalizePhone } = require('./public/js/phone.js');
const { normalizeEmail } = require('./public/js/email.js');

/* ------------------------------------------------------------------ config */
const ROOT = __dirname;
const CONFIG_PATH = path.join(ROOT, 'config.json');
if (!fs.existsSync(CONFIG_PATH)) fs.copyFileSync(path.join(ROOT, 'config.example.json'), CONFIG_PATH);
const config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

/* Customer sign-in: "email" (code sent by Resend) or "phone" (code sent by Firebase SMS). */
const LOGIN_METHOD = String(config.loginMethod || 'email').toLowerCase() === 'phone' ? 'phone' : 'email';
const firebase = config.firebase || {};
const resend = config.resend || {};
const requestedMode = String(config.otpMode || 'auto').toLowerCase();
const forceDemo = requestedMode === 'demo';
// Delivery mode for the active login method: firebase | resend | demo
const OTP_MODE = forceDemo ? 'demo'
  : LOGIN_METHOD === 'phone' ? (firebase.apiKey ? 'firebase' : 'demo')
  : (resend.apiKey ? 'resend' : 'demo');
const DAILY_LIMIT = LOGIN_METHOD === 'phone' ? Number(config.dailyOtpLimit ?? 10) : Number(config.dailyEmailLimit ?? 100);
const RESEND_FROM = resend.from || 'Sairam Jewelers <onboarding@resend.dev>';
const CC = String(config.defaultCountryCode || '91');
const PORT = Number(process.env.PORT || config.port || 3000);
const SESSION_DAYS = 7;
const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_COOLDOWN_MS = 25 * 1000;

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
  CREATE TABLE IF NOT EXISTS otp_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    target TEXT NOT NULL,                -- E.164 phone or lower-cased email
    channel TEXT NOT NULL DEFAULT 'phone',
    raw_input TEXT,
    mode TEXT NOT NULL,
    code_hash TEXT,
    status TEXT NOT NULL DEFAULT 'sent', -- sent | verified | failed | expired
    attempts INTEGER NOT NULL DEFAULT 0,
    ip TEXT,
    day TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_ms INTEGER NOT NULL,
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
    doc_type TEXT NOT NULL DEFAULT 'receipt', -- receipt | invoice | estimate | repair | order
    customer_id INTEGER NOT NULL REFERENCES rc_customers(id),
    status TEXT NOT NULL DEFAULT 'pending',    -- pending | ready | delivered | archived
    total_amount INTEGER NOT NULL DEFAULT 0,
    notes TEXT,
    delivery_date TEXT,                        -- YYYY-MM-DD, planned delivery/pickup day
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
    name TEXT NOT NULL,
    category TEXT,
    purity TEXT,
    weight_g REAL NOT NULL DEFAULT 0,
    qty INTEGER NOT NULL DEFAULT 1,
    amount INTEGER NOT NULL DEFAULT 0,
    hallmark_no TEXT,
    remarks TEXT,
    position INTEGER NOT NULL DEFAULT 0
  );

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

/* Customers can sign in by phone OR email, so both columns are optional but unique. */
const USERS_SQL = `CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    channel TEXT NOT NULL DEFAULT 'phone', -- how they signed up: phone | email
    phone TEXT UNIQUE,                     -- E.164, e.g. +919876543210
    email TEXT UNIQUE,                     -- lower-cased
    raw_input TEXT,                        -- exactly what the customer typed last time
    firebase_uid TEXT,
    name TEXT,
    created_at TEXT NOT NULL,
    created_day TEXT NOT NULL,
    last_login_at TEXT,
    login_count INTEGER NOT NULL DEFAULT 0
  )`;
{
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const userCols = cols('users');
  if (userCols.length === 0) {
    db.exec(USERS_SQL);
  } else if (!userCols.includes('email')) { // migrate phone-only table from v1
    db.exec('BEGIN');
    db.exec('ALTER TABLE users RENAME TO users_v1');
    db.exec(USERS_SQL);
    db.exec(`INSERT INTO users (id, channel, phone, raw_input, firebase_uid, name, created_at, created_day, last_login_at, login_count)
             SELECT id, 'phone', phone, raw_input, firebase_uid, name, created_at, created_day, last_login_at, login_count FROM users_v1`);
    db.exec('DROP TABLE users_v1');
    db.exec('COMMIT');
  }
  const otpCols = cols('otp_requests');
  if (otpCols.includes('phone')) db.exec('ALTER TABLE otp_requests RENAME COLUMN phone TO target');
  if (!otpCols.includes('channel')) db.exec("ALTER TABLE otp_requests ADD COLUMN channel TEXT NOT NULL DEFAULT 'phone'");
  db.exec('DROP INDEX IF EXISTS idx_otp_phone');
  db.exec('CREATE INDEX IF NOT EXISTS idx_otp_target ON otp_requests(target, id)');
  db.exec('CREATE INDEX IF NOT EXISTS idx_otp_day ON otp_requests(day)');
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
  if (s.role === 'admin') {
    const a = db.prepare('SELECT id, email, name, last_login_at FROM admins WHERE id = ?').get(s.subject_id);
    return a ? { role: 'admin', ...a } : null;
  }
  const u = db.prepare('SELECT id, channel, phone, email, name, created_at, last_login_at, login_count FROM users WHERE id = ?').get(s.subject_id);
  return u ? { role: 'customer', ...u } : null;
}

function requireAuth(req, res, next) {
  const p = getPrincipal(req);
  if (!p) return res.status(401).json({ error: 'Please sign in to continue.' });
  req.principal = p;
  next();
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

/* Real (quota-consuming) sends today for the active delivery mode. */
function otpUsedToday() {
  if (OTP_MODE === 'demo') return 0;
  return db.prepare("SELECT COUNT(*) AS c FROM otp_requests WHERE day = ? AND mode = ? AND status != 'failed'").get(today(), OTP_MODE).c;
}

function upsertCustomer({ phone = null, email = null, raw = null, firebaseUid = null }) {
  const key = email ? 'email' : 'phone'; // fixed literal, safe to interpolate
  const t = nowIso();
  db.prepare(`
    INSERT INTO users (channel, phone, email, raw_input, firebase_uid, created_at, created_day, last_login_at, login_count)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    ON CONFLICT(${key}) DO UPDATE SET
      raw_input = excluded.raw_input,
      firebase_uid = COALESCE(excluded.firebase_uid, users.firebase_uid),
      last_login_at = excluded.last_login_at,
      login_count = users.login_count + 1
  `).run(key, phone, email, raw ? String(raw).slice(0, 120) : null, firebaseUid, t, today(), t);
  return db.prepare(`SELECT * FROM users WHERE ${key} = ?`).get(email || phone);
}

/* ------------------------------------------------------------ email (Resend) */
function otpEmailHtml(code) {
  const digits = code.split('').map((d) => `<td style="width:44px;height:54px;border:1px solid #E2C77E;border-radius:10px;background:#FBF6EA;font:700 26px/54px 'Segoe UI',Arial,sans-serif;color:#1F1A14;text-align:center">${d}</td>`).join('<td style="width:8px"></td>');
  return `<!doctype html><html><body style="margin:0;background:#F3ECDF;padding:32px 12px;font-family:'Segoe UI',Arial,sans-serif;color:#1F1A14">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
    <table role="presentation" width="100%" style="max-width:480px;background:#FFFFFF;border-radius:20px;overflow:hidden;border:1px solid #E9E0CF">
      <tr><td style="background:#0E5A4C;background:linear-gradient(135deg,#0E5A4C,#0B2B25 60%,#14110D);padding:28px 32px;text-align:center">
        <div style="font:600 30px Georgia,'Times New Roman',serif;color:#F1D88E;letter-spacing:.5px">Sairam <i style="color:#F6EFE0">Jewelers</i></div>
        <div style="font:italic 15px Georgia,serif;color:rgba(246,239,224,.75);margin-top:6px">Crafted in gold. Trusted for generations.</div>
      </td></tr>
      <tr><td style="padding:32px">
        <p style="margin:0 0 8px;font-size:18px;font-weight:600">Your sign-in code</p>
        <p style="margin:0 0 24px;color:#6E6557;font-size:14px;line-height:1.6">Enter this code on the Sairam Jewelers sign-in page. It expires in 5 minutes.</p>
        <table role="presentation" cellpadding="0" cellspacing="0" align="center"><tr>${digits}</tr></table>
        <p style="margin:28px 0 0;color:#9A9183;font-size:12px;line-height:1.6">If you didn't request this code, you can safely ignore this email. Never share this code with anyone, including our staff.</p>
      </td></tr>
      <tr><td style="padding:16px 32px;border-top:1px solid #E9E0CF;color:#9A9183;font-size:12px;text-align:center">© ${new Date().getFullYear()} Sairam Jewelers</td></tr>
    </table>
  </td></tr></table></body></html>`;
}

async function sendOtpEmail(to, code) {
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${resend.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: RESEND_FROM,
      to: [to],
      subject: `${code} is your Sairam Jewelers sign-in code`,
      html: otpEmailHtml(code),
      text: `Your Sairam Jewelers sign-in code is ${code}. It expires in 5 minutes. If you didn't request it, ignore this email.`,
    }),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(data.message || `Resend error ${r.status}`);
    err.status = r.status;
    throw err;
  }
  return data.id;
}

function resendErrorMessage(err) {
  const m = String(err.message || '');
  if (/only send testing emails to your own email/i.test(m)) {
    return "Our email service is in test mode and can only send to the store owner's address right now. Please use that email, or ask us to verify our domain in Resend.";
  }
  if (err.status === 401 || err.status === 403 && /api key/i.test(m)) return 'Email service is not configured correctly (invalid API key).';
  if (err.status === 429) return 'Too many emails sent just now. Please wait a moment and try again.';
  if (/domain is not verified/i.test(m)) return 'The sender domain is not verified in Resend yet.';
  return 'Could not send the email right now. Please try again in a moment.';
}

/* --------------------------------------------------------------------- app */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '20kb' }));

app.get('/', (req, res) => {
  if (getPrincipal(req)) return res.redirect('/dashboard');
  res.sendFile(path.join(ROOT, 'views', 'index.html'));
});
app.get('/dashboard', (req, res) => {
  if (!getPrincipal(req)) return res.redirect('/');
  res.sendFile(path.join(ROOT, 'views', 'dashboard.html'));
});
app.use(express.static(path.join(ROOT, 'public'), { index: false }));

app.get('/api/config', (req, res) => {
  res.json({
    loginMethod: LOGIN_METHOD,
    otpMode: OTP_MODE,
    firebase: OTP_MODE === 'firebase'
      ? { apiKey: firebase.apiKey, authDomain: firebase.authDomain, projectId: firebase.projectId, appId: firebase.appId, messagingSenderId: firebase.messagingSenderId }
      : null,
    dailyOtpLimit: DAILY_LIMIT,
    otpUsedToday: otpUsedToday(),
    defaultCountryCode: CC,
    resendSeconds: 30,
  });
});

/* Step 1: validate + normalise the phone/email, enforce limits, issue (and for email, send) the code. */
app.post('/api/otp/request', async (req, res) => {
  if (!rateLimit('otp:' + req.ip, 8, 10 * 60e3)) {
    return res.status(429).json({ error: 'Too many code requests from this device. Please wait a few minutes.' });
  }
  const body = req.body || {};
  const raw = LOGIN_METHOD === 'email' ? body.email : body.phone;
  let target, display;
  if (LOGIN_METHOD === 'email') {
    const n = normalizeEmail(raw);
    if (!n.ok) return res.status(400).json({ error: n.error });
    target = n.email; display = n.display;
  } else {
    const n = normalizePhone(raw, CC);
    if (!n.ok) return res.status(400).json({ error: n.error });
    target = n.e164; display = n.display;
  }

  const last = db.prepare("SELECT created_ms FROM otp_requests WHERE target = ? AND status != 'failed' ORDER BY id DESC LIMIT 1").get(target);
  if (last && Date.now() - last.created_ms < OTP_COOLDOWN_MS) {
    const wait = Math.ceil((OTP_COOLDOWN_MS - (Date.now() - last.created_ms)) / 1000);
    return res.status(429).json({ error: `Please wait ${wait}s before requesting another code.`, retryAfter: wait });
  }
  if (OTP_MODE !== 'demo' && otpUsedToday() >= DAILY_LIMIT) {
    return res.status(429).json({ error: `Today's limit of ${DAILY_LIMIT} codes has been reached. Please try again tomorrow.` });
  }

  // We generate the code ourselves for email + demo. Firebase generates its own for SMS.
  let code = null;
  let codeHash = null;
  if (OTP_MODE !== 'firebase') {
    code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
    codeHash = sha256(target + ':' + code);
  }
  const t = Date.now();
  const info = db.prepare(`INSERT INTO otp_requests (target, channel, raw_input, mode, code_hash, ip, day, created_at, created_ms, expires_ms)
                           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(target, LOGIN_METHOD, String(raw).slice(0, 120), OTP_MODE, codeHash, req.ip, today(), nowIso(), t, t + OTP_TTL_MS);
  const requestId = Number(info.lastInsertRowid);

  if (OTP_MODE === 'resend') {
    try {
      const id = await sendOtpEmail(target, code);
      console.log(`[email OTP] sent to ${target} (resend id ${id})`);
    } catch (err) {
      console.error(`[email OTP] failed for ${target}: ${err.status || ''} ${err.message}`);
      db.prepare("UPDATE otp_requests SET status = 'failed' WHERE id = ?").run(requestId);
      return res.status(502).json({ error: resendErrorMessage(err) });
    }
  } else if (OTP_MODE === 'demo') {
    console.log(`[demo OTP] ${target} -> ${code}`);
  }

  res.json({
    requestId,
    target,
    phone: LOGIN_METHOD === 'phone' ? target : undefined,
    email: LOGIN_METHOD === 'email' ? target : undefined,
    display,
    mode: OTP_MODE,
    devCode: OTP_MODE === 'demo' ? code : undefined,
    otpUsedToday: otpUsedToday(),
    dailyOtpLimit: DAILY_LIMIT,
  });
});

/* Firebase failed to send (bad number, captcha, quota...) - don't count it against the daily limit. */
app.post('/api/otp/failed', (req, res) => {
  const id = Number(req.body && req.body.requestId);
  if (id) db.prepare("UPDATE otp_requests SET status = 'failed' WHERE id = ? AND mode = 'firebase' AND status = 'sent'").run(id);
  res.json({ ok: true });
});

/* Step 2a (email + demo modes): verify a code we generated ourselves. */
app.post('/api/auth/otp/verify', (req, res) => {
  if (OTP_MODE === 'firebase') return res.status(400).json({ error: 'OTP is verified by Firebase in this mode.' });
  const body = req.body || {};
  let target;
  if (LOGIN_METHOD === 'email') {
    const n = normalizeEmail(body.email);
    if (!n.ok) return res.status(400).json({ error: n.error });
    target = n.email;
  } else {
    const n = normalizePhone(body.phone, CC);
    if (!n.ok) return res.status(400).json({ error: n.error });
    target = n.e164;
  }
  const code = String(body.code || '').replace(/\D/g, '');

  const r = db.prepare("SELECT * FROM otp_requests WHERE target = ? AND channel = ? AND code_hash IS NOT NULL AND status = 'sent' ORDER BY id DESC LIMIT 1").get(target, LOGIN_METHOD);
  if (!r) return res.status(400).json({ error: 'No active code. Please request a new one.' });
  if (r.expires_ms < Date.now()) {
    db.prepare("UPDATE otp_requests SET status = 'expired' WHERE id = ?").run(r.id);
    return res.status(400).json({ error: 'This code has expired. Please request a new one.' });
  }
  if (r.attempts >= 5) return res.status(429).json({ error: 'Too many incorrect attempts. Please request a new code.' });

  const method = LOGIN_METHOD === 'email' ? (r.mode === 'resend' ? 'otp-email' : 'otp-email-demo') : 'otp-demo';
  const want = Buffer.from(r.code_hash, 'hex');
  const got = Buffer.from(sha256(target + ':' + code), 'hex');
  if (!crypto.timingSafeEqual(want, got)) {
    db.prepare('UPDATE otp_requests SET attempts = attempts + 1 WHERE id = ?').run(r.id);
    logEvent(req, 'customer', target, method, false, 'wrong code');
    const left = 4 - r.attempts;
    return res.status(400).json({ error: left > 0 ? `Incorrect code. ${left} attempt${left === 1 ? '' : 's'} left.` : 'Incorrect code. Please request a new one.' });
  }

  db.prepare("UPDATE otp_requests SET status = 'verified' WHERE id = ?").run(r.id);
  const user = LOGIN_METHOD === 'email'
    ? upsertCustomer({ email: target, raw: body.raw || r.raw_input })
    : upsertCustomer({ phone: target, raw: body.raw || r.raw_input });
  logEvent(req, 'customer', target, method, true);
  createSession(res, 'customer', user.id);
  res.json({ ok: true, redirect: '/dashboard' });
});

/* Step 2b (Firebase mode): the browser verified the OTP with Firebase and sends us the ID token.
   We confirm it with Google's Identity Toolkit using the same project API key. */
app.post('/api/auth/firebase', async (req, res) => {
  if (OTP_MODE !== 'firebase') return res.status(400).json({ error: 'Firebase is not configured.' });
  const idToken = req.body && req.body.idToken;
  if (!idToken || typeof idToken !== 'string') return res.status(400).json({ error: 'Missing verification token.' });
  try {
    const r = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebase.apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    });
    const data = await r.json().catch(() => ({}));
    const fu = data.users && data.users[0];
    if (!r.ok || !fu || !fu.phoneNumber) {
      logEvent(req, 'customer', 'unknown', 'otp-firebase', false, (data.error && data.error.message) || 'lookup failed');
      return res.status(401).json({ error: 'We could not verify your sign-in. Please try again.' });
    }
    const n = normalizePhone(fu.phoneNumber, CC);
    const phone = n.ok ? n.e164 : fu.phoneNumber;
    if (req.body.requestId) db.prepare("UPDATE otp_requests SET status = 'verified' WHERE id = ?").run(Number(req.body.requestId));
    const user = upsertCustomer({ phone, raw: req.body.raw, firebaseUid: fu.localId });
    logEvent(req, 'customer', phone, 'otp-firebase', true);
    createSession(res, 'customer', user.id);
    res.json({ ok: true, redirect: '/dashboard' });
  } catch (err) {
    console.error('Firebase verification error:', err);
    res.status(502).json({ error: 'Could not reach Firebase to verify your sign-in. Check the internet connection.' });
  }
});

/* Admin email + password. Only the four seeded accounts exist. */
app.post('/api/auth/admin', (req, res) => {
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

app.post('/api/auth/logout', (req, res) => {
  const token = parseCookies(req).sj_sid;
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.setHeader('Set-Cookie', 'sj_sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => res.json({ me: req.principal }));

app.get('/api/dashboard', requireAuth, (req, res) => {
  const me = req.principal;
  const products = db.prepare('SELECT * FROM products ORDER BY id').all().map((p) => ({ ...p, price: productPrice(p) }));
  const base = { me, goldRates: GOLD_RATES, products, otpMode: OTP_MODE, loginMethod: LOGIN_METHOD };

  if (me.role === 'customer') {
    const activity = db.prepare("SELECT method, success, created_at FROM login_events WHERE role = 'customer' AND identifier = ? ORDER BY id DESC LIMIT 6").all(me.email || me.phone);
    return res.json({ ...base, activity });
  }

  const d = today();
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date(); dt.setDate(dt.getDate() - i);
    const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    const c = db.prepare('SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 1').get(key).c;
    last7.push({ day: key, logins: c });
  }
  res.json({
    ...base,
    stats: {
      customers: db.prepare('SELECT COUNT(*) AS c FROM users').get().c,
      newCustomersToday: db.prepare('SELECT COUNT(*) AS c FROM users WHERE created_day = ?').get(d).c,
      loginsToday: db.prepare('SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 1').get(d).c,
      failedToday: db.prepare('SELECT COUNT(*) AS c FROM login_events WHERE day = ? AND success = 0').get(d).c,
      otpUsedToday: otpUsedToday(),
      otpRequestsToday: db.prepare("SELECT COUNT(*) AS c FROM otp_requests WHERE day = ? AND status != 'failed'").get(d).c,
      dailyOtpLimit: DAILY_LIMIT,
      inventoryValue: products.reduce((s, p) => s + p.price * p.stock, 0),
      pieces: products.reduce((s, p) => s + p.stock, 0),
      last7,
    },
    customers: db.prepare('SELECT id, channel, phone, email, raw_input, created_at, last_login_at, login_count, firebase_uid IS NOT NULL AS via_firebase FROM users ORDER BY last_login_at DESC LIMIT 200').all(),
    activity: db.prepare('SELECT role, identifier, method, success, detail, created_at FROM login_events ORDER BY id DESC LIMIT 50').all(),
    admins: db.prepare('SELECT email, name, last_login_at FROM admins ORDER BY id').all(),
  });
});

/* =============================== Reception =============================== */
function requireAdmin(req, res, next) {
  const p = getPrincipal(req);
  if (!p) return res.status(401).json({ error: 'Please sign in to continue.' });
  if (p.role !== 'admin') return res.status(403).json({ error: 'Reception is available to store admins only.' });
  req.principal = p;
  next();
}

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
  const items = db.prepare('SELECT id, name, category, purity, weight_g, qty, amount, hallmark_no FROM rc_items WHERE document_id = ? ORDER BY position, id').all(d.id);
  const cust = db.prepare('SELECT id, name, phone, email FROM rc_customers WHERE id = ?').get(d.customer_id) || {};
  const pieces = items.reduce((s, i) => s + (i.qty || 1), 0);
  const weight = items.reduce((s, i) => s + (i.weight_g || 0) * (i.qty || 1), 0);
  return { ...d, customer: cust, items, pieces, total_weight_g: Math.round(weight * 1000) / 1000 };
}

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
  const name = String(b.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Please enter the customer\'s name.' });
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
  const info = db.prepare(`INSERT INTO rc_customers (name, phone, email, address, notes, created_at, created_by_admin_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(name, phone, email, String(b.address || '').trim() || null, String(b.notes || '').trim() || null, nowIso(), req.principal.id);
  const row = db.prepare('SELECT id, name, phone, email FROM rc_customers WHERE id = ?').get(Number(info.lastInsertRowid));
  res.json({ customer: row });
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

  const cleanItems = items.map((it, i) => ({
    name: String(it.name || '').trim(),
    category: String(it.category || '').trim() || null,
    purity: String(it.purity || '').trim() || null,
    weight_g: Number(it.weight_g) || 0,
    qty: Math.max(1, Math.round(Number(it.qty) || 1)),
    amount: Math.max(0, Math.round(Number(it.amount) || 0)),
    hallmark_no: String(it.hallmark_no || '').trim() || null,
    remarks: String(it.remarks || '').trim() || null,
    position: i,
  })).filter((it) => it.name);
  if (!cleanItems.length) return res.status(400).json({ error: 'Every item needs a name.' });

  const total = cleanItems.reduce((s, it) => s + it.amount * it.qty, 0);
  const docNo = nextDocNo();
  const t = nowIso();
  const deliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(b.delivery_date || '') ? b.delivery_date : null;

  db.exec('BEGIN');
  let id;
  try {
    const info = db.prepare(`INSERT INTO rc_documents
      (doc_no, doc_type, customer_id, status, total_amount, notes, delivery_date, created_at, created_day, created_by_admin_id)
      VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?)`)
      .run(docNo, type, customerId, total, String(b.notes || '').trim() || null, deliveryDate, t, today(), req.principal.id);
    id = Number(info.lastInsertRowid);
    const ins = db.prepare(`INSERT INTO rc_items (document_id, name, category, purity, weight_g, qty, amount, hallmark_no, remarks, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of cleanItems) ins.run(id, it.name, it.category, it.purity, it.weight_g, it.qty, it.amount, it.hallmark_no, it.remarks, it.position);
    logEv(id, req.principal, 'created', `${type} with ${cleanItems.length} item${cleanItems.length === 1 ? '' : 's'}`);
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
  const cleanItems = items.map((it, i) => ({
    name: String(it.name || '').trim(),
    category: String(it.category || '').trim() || null,
    purity: String(it.purity || '').trim() || null,
    weight_g: Number(it.weight_g) || 0,
    qty: Math.max(1, Math.round(Number(it.qty) || 1)),
    amount: Math.max(0, Math.round(Number(it.amount) || 0)),
    hallmark_no: String(it.hallmark_no || '').trim() || null,
    remarks: String(it.remarks || '').trim() || null,
    position: i,
  })).filter((it) => it.name);
  if (!cleanItems.length) return res.status(400).json({ error: 'Add at least one item with a name.' });

  const total = cleanItems.reduce((s, it) => s + it.amount * it.qty, 0);
  const deliveryDate = /^\d{4}-\d{2}-\d{2}$/.test(b.delivery_date || '') ? b.delivery_date : (b.delivery_date === null || b.delivery_date === '' ? null : d.delivery_date);
  const customerId = Number(b.customer_id) || d.customer_id;
  if (customerId !== d.customer_id && !db.prepare('SELECT 1 FROM rc_customers WHERE id = ?').get(customerId)) {
    return res.status(400).json({ error: 'Customer not found.' });
  }

  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE rc_documents SET doc_type = ?, customer_id = ?, total_amount = ?, notes = ?, delivery_date = ? WHERE id = ?`)
      .run(type, customerId, total, String(b.notes || '').trim() || null, deliveryDate, id);
    db.prepare('DELETE FROM rc_items WHERE document_id = ?').run(id);
    const ins = db.prepare(`INSERT INTO rc_items (document_id, name, category, purity, weight_g, qty, amount, hallmark_no, remarks, position)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const it of cleanItems) ins.run(id, it.name, it.category, it.purity, it.weight_g, it.qty, it.amount, it.hallmark_no, it.remarks, it.position);
    logEv(id, req.principal, 'updated', `Edited: ${cleanItems.length} item${cleanItems.length === 1 ? '' : 's'}, total ${total}`);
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

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

// Clean up expired sessions hourly
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_ms < ?').run(Date.now()), 3600e3).unref();

app.listen(PORT, () => {
  console.log(`\n  Sairam Jewelers running at http://localhost:${PORT}`);
  console.log(`  Customer login: ${LOGIN_METHOD.toUpperCase()} OTP via ${OTP_MODE.toUpperCase()}${OTP_MODE === 'demo' ? ' (codes are shown on screen and printed here)' : ` (daily limit ${DAILY_LIMIT})`}\n`);
});
