'use strict';
/* Public, unauthenticated endpoints (§9): the certificate page, its JSON, its
   PDF, and the Verify lookup. Only finished, non-deleted certificates are
   visible, and customer phone numbers never appear in a public payload. */

const express = require('express');
const { one } = require('../db');
const { ah, notFound, str } = require('../lib/http');
const { getLab, defaultLab } = require('../services/labs');
const photos = require('../services/photos');
const { renderCertificatePdf, displayWeight, TITLES } = require('../pdf/certificate');
const { formatDate } = require('../lib/dates');
const { PUBLIC_BASE_URL } = require('../env');

const router = express.Router();

/* ------------------------------------------------------------ rate limit */
const hits = new Map();
function rateLimit(max = 120, windowMs = 60_000) {
  return (req, res, next) => {
    const key = req.ip || 'anon';
    const now = Date.now();
    const rec = hits.get(key);
    if (!rec || rec.reset < now) { hits.set(key, { n: 1, reset: now + windowMs }); return next(); }
    rec.n += 1;
    if (rec.n > max) return res.status(429).json({ error: 'Too many requests. Please slow down.' });
    return next();
  };
}
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
}, 120_000).unref();

/** Find a finished certificate by any of its codes. */
async function findPublic(code, { allowDraft = false } = {}) {
  const c = await one(
    `SELECT c.*, cu.name AS customer_name
       FROM certificates c JOIN customers cu ON cu.id = c.customer_id
      WHERE c.deleted_at IS NULL
        AND (upper(c.cert_no) = upper($1) OR upper(c.long_code) = upper($1) OR upper(c.alpax_code) = upper($1))
      LIMIT 1`,
    [code],
  );
  if (!c) return null;
  if (c.status !== 'finished' && !allowDraft) return null;
  return c;
}

async function publicPayload(c, req) {
  const lab = await getLab(c.lab_id);
  const photo = c.primary_photo_id ? await one('SELECT * FROM photos WHERE id = $1', [c.primary_photo_id]) : null;
  const isStaff = !!(req.user && req.user.lab_id === c.lab_id);
  return {
    cert_no: c.cert_no,
    long_code: c.long_code,
    report_type: c.report_type,
    report_title: TITLES[c.report_type] || TITLES.JD,
    description: c.description,
    shape_cut: c.shape_cut,
    total_est_weight: displayWeight(c.total_est_weight),
    color: c.color,
    clarity: c.clarity,
    comments: c.comments,
    issued_on: c.finished_at ? formatDate(c.finished_at) : null,
    photo_url: photo ? photos.publicUrl(photo.storage_key) : null,
    pdf_url: `/api/public/certificates/${c.cert_no}/pdf`,
    public_url: `${PUBLIC_BASE_URL}/cert/${c.cert_no}`,
    lab: { name: lab.name, short_name: lab.short_name, logo_url: lab.logo_url, terms_url: lab.terms_url },
    status: c.status,
    ...(isStaff ? {
      id: c.id,
      can_edit: true,
      can_delete: req.user.role === 'admin',
      customer: { id: c.customer_id, name: c.customer_name },
    } : {}),
  };
}

/* ------------------------------------------------------------------ JSON */
router.get('/api/public/certificates/:certNo', rateLimit(), ah(async (req, res) => {
  const allowDraft = req.query.preview === '1' && !!req.user;
  const c = await findPublic(str(req.params.certNo), { allowDraft });
  if (!c) throw notFound('Certificate not found');
  res.json(await publicPayload(c, req));
}));

/* ------------------------------------------------------------------- PDF */
router.get('/api/public/certificates/:certNo/pdf', rateLimit(60), ah(async (req, res) => {
  const wantsPrint = req.query.print === '1' && !!req.user;
  const c = await findPublic(str(req.params.certNo), { allowDraft: !!req.user });
  if (!c) throw notFound('Certificate not found');
  const lab = await getLab(c.lab_id);
  const photo = c.primary_photo_id ? await one('SELECT * FROM photos WHERE id = $1', [c.primary_photo_id]) : null;

  const buf = await renderCertificatePdf(c, lab, {
    photo, publicUrl: `${PUBLIC_BASE_URL}/cert/${c.cert_no}`, print: wantsPrint,
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition',
    `${req.query.download === '1' ? 'attachment' : 'inline'}; filename="${c.cert_no}.pdf"`);
  res.setHeader('Cache-Control', 'public, max-age=120');
  res.send(buf);
}));

/* ---------------------------------------------------------------- verify */
router.get('/api/public/verify', rateLimit(60), ah(async (req, res) => {
  const code = str(req.query.code);
  if (!code) throw notFound('Enter a certificate code');
  const c = await findPublic(code);
  if (!c) return res.status(404).json({ error: 'not found', found: false });
  return res.json({ found: true, ...(await publicPayload(c, req)) });
}));

/* ------------------------------------------------------------ HTML page */
const esc = (s) => String(s === null || s === undefined ? '' : s)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function certificatePage(p) {
  const row = (label, value) => (value
    ? `<div class="row"><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>` : '');
  return `<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(p.description || p.cert_no)} · ${esc(p.lab.short_name || p.lab.name)}</title>
<meta name="description" content="${esc(p.report_title)} ${esc(p.cert_no)}">
<link rel="stylesheet" href="/css/base.css">
<style>
  body { background: var(--bg); color: var(--text); font-family: var(--font); margin: 0; }
  .wrap { max-width: 980px; margin: 0 auto; padding: 32px 20px 64px; }
  .lab { text-align: center; margin-bottom: 26px; }
  .lab h1 { font-family: var(--font-display); font-size: 28px; letter-spacing: .06em; margin: 0 0 4px; }
  .lab p { color: var(--muted); margin: 0; font-size: 13px; }
  .badge { display: inline-block; margin-top: 12px; padding: 4px 14px; border-radius: 999px;
           background: var(--emerald-soft); color: var(--emerald); font-size: 12px;
           letter-spacing: .14em; text-transform: uppercase; font-weight: 600; }
  .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg);
          box-shadow: var(--shadow-md); overflow: hidden; display: grid; grid-template-columns: 1fr 320px; }
  @media (max-width: 760px) { .card { grid-template-columns: 1fr; } }
  .body { padding: 26px 28px; }
  .title { font-family: var(--font-display); font-size: 22px; line-height: 1.35; margin: 0 0 18px; }
  .row { display: grid; grid-template-columns: 150px 1fr; gap: 12px; padding: 10px 0;
         border-top: 1px solid var(--border); }
  dt { color: var(--muted); font-size: 11px; letter-spacing: .1em; text-transform: uppercase; margin: 2px 0 0; }
  dd { margin: 0; font-size: 15px; }
  .weight dd { font-family: var(--font-display); font-size: 20px; font-weight: 600; color: var(--gold-ink); }
  .side { background: var(--bg); border-left: 1px solid var(--border); padding: 20px;
          display: flex; flex-direction: column; gap: 14px; align-items: center; }
  .side img { width: 100%; border-radius: var(--radius); border: 1px solid var(--border); background: #fff; }
  .missing { width: 100%; aspect-ratio: 1; display: grid; place-items: center; color: var(--faint);
             border: 1px dashed var(--border-strong); border-radius: var(--radius); font-size: 13px; }
  .btn { display: block; width: 100%; box-sizing: border-box; text-align: center; text-decoration: none;
         padding: 11px 14px; border-radius: var(--radius-sm); font-weight: 600; font-size: 14px; }
  .btn-primary { background: var(--gold); color: var(--on-gold); }
  .btn-ghost { border: 1px solid var(--border-strong); color: var(--text); }
  .codes { text-align: center; color: var(--faint); font-size: 11px; word-break: break-all; }
  footer { margin-top: 26px; color: var(--muted); font-size: 11.5px; text-align: center; line-height: 1.6; }
</style>
</head>
<body>
<div class="wrap">
  <div class="lab">
    ${p.lab.logo_url ? `<img src="${esc(p.lab.logo_url)}" alt="" height="54">` : ''}
    <h1>${esc(p.lab.name)}</h1>
    <p>${esc(p.report_title)}</p>
    <span class="badge">Report ${esc(p.cert_no)}</span>
  </div>

  <div class="card">
    <div class="body">
      <h2 class="title">${esc(p.description || '—')}</h2>
      <dl>
        ${row('Report No', p.cert_no)}
        ${row('Shape and Cut', p.shape_cut)}
        <div class="row weight"><dt>Total Est. Wt.</dt><dd>${esc(p.total_est_weight)}</dd></div>
        ${row('Color', p.color)}
        ${row('Clarity', p.clarity)}
        ${row('Comments', p.comments)}
        ${row('Issued on', p.issued_on)}
      </dl>
    </div>
    <aside class="side">
      ${p.photo_url ? `<img src="${esc(p.photo_url)}" alt="${esc(p.description || p.cert_no)}">`
    : '<div class="missing">Image missing</div>'}
      <a class="btn btn-primary" href="${esc(p.pdf_url)}?download=1">Download PDF</a>
      ${p.can_edit ? `<a class="btn btn-ghost" href="/finish/${esc(String(p.id))}">Edit</a>` : ''}
      ${p.can_edit ? `<a class="btn btn-ghost" href="#" data-whatsapp="${esc(String(p.id))}">Send on WhatsApp</a>` : ''}
      ${p.can_delete ? `<a class="btn btn-ghost" href="#" data-delete="${esc(String(p.id))}">Delete</a>` : ''}
      <div class="codes">${esc(p.long_code)}</div>
    </aside>
  </div>

  <footer>
    Important notice: this report is subject to ${esc(p.lab.short_name || p.lab.name)}'s Terms and Conditions
    ${p.lab.terms_url ? `found at <a href="${esc(p.lab.terms_url)}">${esc(p.lab.terms_url)}</a>` : ''}.
    It is not a valuation or an appraisal.
  </footer>
</div>
<script>
  document.addEventListener('click', async (e) => {
    const wa = e.target.closest('[data-whatsapp]');
    if (wa) {
      e.preventDefault();
      const r = await fetch('/api/certificates/' + wa.dataset.whatsapp + '/share/whatsapp', { method: 'POST' });
      if (r.ok) window.open((await r.json()).url, '_blank');
      return;
    }
    const del = e.target.closest('[data-delete]');
    if (del) {
      e.preventDefault();
      if (!confirm('Delete this certificate? It disappears from public pages.')) return;
      const r = await fetch('/api/certificates/' + del.dataset.delete, { method: 'DELETE' });
      if (r.ok) location.href = '/all';
    }
  });
</script>
</body>
</html>`;
}

router.get('/cert/:certNo', rateLimit(), ah(async (req, res) => {
  const allowDraft = req.query.preview === '1' && !!req.user;
  const c = await findPublic(str(req.params.certNo), { allowDraft });
  if (!c) {
    const lab = await defaultLab();
    return res.status(404).type('html').send(`<!DOCTYPE html><html><head><meta charset="utf-8">
      <title>Certificate not found</title><link rel="stylesheet" href="/css/base.css"></head>
      <body style="font-family:system-ui;text-align:center;padding:14vh 20px;background:#FAF6EE;color:#1F1A14">
      <h1 style="font-weight:600">Certificate not found</h1>
      <p style="color:#6E6557">No ${esc(lab ? lab.short_name || lab.name : 'lab')} report matches
      <strong>${esc(req.params.certNo)}</strong>.</p></body></html>`);
  }
  return res.type('html').send(certificatePage(await publicPayload(c, req)));
}));

/* A public "is this report genuine?" page, linked from the staff sign-in. */
router.get('/verify-report', rateLimit(), ah(async (req, res) => {
  const lab = await defaultLab();
  res.type('html').send(`<!DOCTYPE html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Verify a certificate · ${esc(lab ? lab.short_name || lab.name : 'Lab')}</title>
<link rel="stylesheet" href="/css/base.css">
<link rel="stylesheet" href="/css/lab.css">
</head>
<body class="lab-auth">
<main class="auth-wrap" style="width:min(560px,100%)">
  <section class="auth-card">
    <h1>Verify a certificate</h1>
    <p class="auth-sub">${esc(lab ? lab.name : '')}</p>
    <form id="f" style="display:flex;gap:8px">
      <input class="f-input" id="code" placeholder="Report number, long code or 5-letter code" required>
      <button class="btn-mini gold" type="submit">Check</button>
    </form>
    <div id="out" style="margin-top:18px;text-align:left"></div>
  </section>
</main>
<script>
  document.getElementById('f').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('code').value.trim();
    const out = document.getElementById('out');
    out.innerHTML = 'Checking…';
    const r = await fetch('/api/public/verify?code=' + encodeURIComponent(code));
    if (!r.ok) {
      out.innerHTML = '<div class="warn-box" style="background:var(--danger-soft);border-color:var(--danger);color:var(--danger)">'
        + 'No report matches that code.</div>';
      return;
    }
    const d = await r.json();
    out.innerHTML = '<div class="warn-box" style="background:var(--success-soft);border-color:var(--success);color:var(--success)">'
      + 'Genuine report</div>'
      + '<dl class="notes-list" style="margin-top:12px">'
      + '<dt>Report no</dt><dd>' + d.cert_no + '</dd>'
      + '<dt>Description</dt><dd>' + (d.description || '-') + '</dd>'
      + '<dt>Total est. wt.</dt><dd>' + d.total_est_weight + '</dd>'
      + '<dt>Issued</dt><dd>' + (d.issued_on || '-') + '</dd></dl>'
      + '<p style="margin-top:14px"><a class="btn-mini" href="/cert/' + d.cert_no + '">Open the full report</a></p>';
  });
</script>
</body>
</html>`);
}));

module.exports = router;
module.exports.findPublic = findPublic;
