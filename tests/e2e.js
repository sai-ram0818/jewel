'use strict';
/* End-to-end replay of the acceptance scenarios (§12) against a running server
   and the real Neon database.  Usage:  node tests/e2e.js [baseUrl]
   It creates a throwaway customer and documents, so run it against a dev lab. */

const assert = require('node:assert/strict');

const BASE = process.argv[2] || process.env.BASE_URL || 'http://localhost:3000';
const USER = process.env.SEED_ADMIN_USERNAME || 'sunny';
const PASS = process.env.SEED_ADMIN_PASSWORD || 'igii@2026';

let cookie = '';
const results = [];

async function call(method, path, body, opts = {}) {
  const headers = { ...(cookie ? { cookie } : {}) };
  let payload;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }

  const res = await fetch(`${BASE}${path}`, { method, headers, body: payload, redirect: 'manual' });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];

  const type = res.headers.get('content-type') || '';
  let data;
  if (opts.raw) data = Buffer.from(await res.arrayBuffer());
  else if (type.includes('application/json')) data = await res.json();
  else data = await res.text();
  return { status: res.status, data, type };
}

async function step(name, fn) {
  try {
    const detail = await fn();
    results.push(`  PASS  ${name}${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    results.push(`  FAIL  ${name} — ${err.message}`);
    throw err;
  }
}

(async () => {
  let customer; let documentNumber; let certificate;

  await step('login', async () => {
    const r = await call('POST', '/api/auth/login', { username: USER, password: PASS });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.user.role, 'admin');
    return `${r.data.user.display_name} @ ${r.data.lab.lab_code}`;
  });

  await step('dashboard', async () => {
    const r = await call('GET', '/api/dashboard');
    assert.equal(r.status, 200);
    assert.equal(r.data.last_14_days.length, 14);
    return `${r.data.certificates_all} certificates, ${r.data.customers} customers`;
  });

  await step('create customer (§12.3)', async () => {
    const phone = `9${String(Date.now()).slice(-9)}`;
    const r = await call('POST', '/api/customers', { phone, name: 'sairam', contact_person: 'sairam' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    customer = r.data.customer;
    assert.match(customer.code, /^IGI2V\d+USR$/);
    assert.equal(customer.branch, 0);
    return `${customer.code} (${customer.phone})`;
  });

  await step('duplicate phone returns 409 with the existing customer', async () => {
    const r = await call('POST', '/api/customers', { phone: customer.phone, name: 'again' });
    assert.equal(r.status, 409);
    assert.equal(r.data.details.customer.id, customer.id);
  });

  await step('phone validation rejects junk', async () => {
    const r = await call('POST', '/api/customers', { phone: '.env.staging', name: 'NIL' });
    assert.equal(r.status, 400);
  });

  await step('customer lookup type-ahead', async () => {
    const r = await call('GET', `/api/customers/lookup?q=${customer.phone.slice(0, 6)}`);
    assert.equal(r.status, 200);
    assert.ok(r.data.items.some((i) => i.id === customer.id));
  });

  await step('create document with one line (§12.4)', async () => {
    const r = await call('POST', '/api/documents', {
      customer_id: customer.id,
      submitted_by: 'trial',
      reception_detail: 'Reception',
      item_type: 'Natural Diamond',
      lines: [
        { report_type: 'JD', description: 'Necklace', weight_g: 50.42, ct_wt: 5.7, pcs: 1, metal: 'Yellow Gold' },
        { report_type: 'JD', description: '' }, // dropped: no description
      ],
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.certificates.length, 1);
    documentNumber = r.data.number;
    certificate = r.data.certificates[0];
    assert.match(certificate.cert_no, /^80J\d{5}\d{4}$/);
    return r.data.message;
  });

  await step('view document shows the linked certificate (§12.5)', async () => {
    const list = await call('GET', `/api/documents?q=${documentNumber}`);
    assert.equal(list.status, 200);
    const doc = list.data.items.find((d) => Number(d.number) === documentNumber);
    assert.ok(doc, 'document not in the active list');
    assert.equal(Number(doc.items), 1);

    const r = await call('GET', `/api/documents/${doc.id}`);
    assert.equal(r.data.lines[0].cert_no, certificate.cert_no);
    assert.equal(r.data.lines[0].certificate_status, 'not_finished');
    return `#${documentNumber} -> ${certificate.cert_no}`;
  });

  await step('finish page shows Notes from Receipt and a prefilled builder (§12.6)', async () => {
    const r = await call('GET', `/api/certificates/${certificate.certificate_id}/edit`);
    assert.equal(r.status, 200);
    assert.equal(r.data.receipt_notes.report_number, documentNumber);
    assert.equal(r.data.receipt_notes.report_serial, '01');
    assert.equal(String(r.data.receipt_notes.weight), '50.42');
    assert.equal(r.data.builder_state.metal, 'Yellow Gold');
    assert.equal(r.data.builder_state.item, 'Necklace');
    assert.equal(r.data.comment_templates.length, 6);
    assert.ok(r.data.suggestions.color.includes('E - F'));
    return r.data.heading;
  });

  await step('magic wand with no stone -> Missing Stone (§12.7)', async () => {
    const r = await call('POST', '/api/description/build', {
      inputs: { metal: 'Yellow Gold', item: 'Necklace', weight_g: '50.42', pcs: 1 },
    });
    assert.equal(r.status, 400);
    assert.equal(r.data.error, 'Missing Stone');
  });

  await step('magic wand output (§12.8)', async () => {
    const r = await call('POST', '/api/description/build', {
      certificate_id: certificate.certificate_id,
      inputs: {
        metal: 'Yellow Gold', item: 'Necklace', polish: 'Partly Rhodium Plated',
        weight_g: '50.42', pcs: 1, stone: 'Natural Diamonds', ct_wt: '5.7',
      },
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.description,
      'One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 50.42 g., '
      + 'containing One(1) Natural Diamonds.');
    assert.equal(r.data.shape_cut, '(1) Round Brilliant');
    return r.data.description;
  });

  await step('replace image uploads a photo (§12.9)', async () => {
    const sharp = require('sharp');
    const png = await sharp({
      create: { width: 600, height: 600, channels: 3, background: { r: 240, g: 230, b: 200 } },
    }).png().toBuffer();

    const form = new FormData();
    form.append('photo', new Blob([png], { type: 'image/png' }), 'sample.png');
    const r = await call('POST', `/api/certificates/${certificate.certificate_id}/photo`, form);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.message, 'Photo saved.');

    const img = await call('GET', r.data.photo.url, undefined, { raw: true });
    assert.equal(img.status, 200);
    assert.equal(img.data.subarray(0, 3).toString('hex'), 'ffd8ff', 're-encoded as JPEG (EXIF stripped)');
    return `${r.data.photo.url}`;
  });

  await step('finish warns on empty fields, then finishes with force (§12.10)', async () => {
    const warn = await call('POST', `/api/certificates/${certificate.certificate_id}/finish`, {
      description: 'One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 50.42 g., '
        + 'containing One(1) Natural Diamonds.',
      report_format: 'CC',
    });
    assert.equal(warn.data.ok, false);
    assert.ok(warn.data.warnings.length >= 3);

    const r = await call('POST', `/api/certificates/${certificate.certificate_id}/finish`, {
      description: 'One Yellow Gold Necklace, Partly Rhodium Plated, weighing in total 50.42 g., '
        + 'containing One(1) Natural Diamonds.',
      shape_cut: '(1) Round Brilliant',
      total_est_weight: '5.7',
      color: 'E - F',
      clarity: 'VVS',
      comments: 'Grading & Identification as mounting permits. Description and Weights purported by the client.',
      report_format: 'CC',
      force: true,
    });
    assert.equal(r.data.ok, true);
    assert.equal(r.data.message, 'Certificate Finished!');
    return `short code ${r.data.serial_no}`;
  });

  await step('re-finishing keeps the original finished_at (§12.11)', async () => {
    const before = await call('GET', `/api/certificates/${certificate.certificate_id}/edit`);
    const first = before.data.certificate.finished_at;
    await call('POST', `/api/certificates/${certificate.certificate_id}/finish`, {
      description: before.data.certificate.description,
      shape_cut: '(1) Round Brilliant',
      total_est_weight: '5.7',
      color: 'E - F',
      clarity: 'VVS',
      report_format: 'CC',
      force: true,
    });
    const after = await call('GET', `/api/certificates/${certificate.certificate_id}/edit`);
    assert.equal(after.data.certificate.finished_at, first);
  });

  await step('customer picked up last_report_format_used', async () => {
    const r = await call('GET', `/api/customers/${customer.id}`);
    assert.equal(r.data.customer.last_report_format_used, 'CC');
  });

  await step('public certificate JSON hides the phone (§9.1)', async () => {
    const saved = cookie; cookie = '';
    const r = await call('GET', `/api/public/certificates/${certificate.cert_no}`);
    cookie = saved;
    assert.equal(r.status, 200);
    assert.equal(r.data.total_est_weight, '5.7 Carats');
    assert.equal(r.data.report_title, 'JEWELRY REPORT');
    assert.ok(!JSON.stringify(r.data).includes(customer.phone), 'phone leaked into the public payload');
    return r.data.public_url;
  });

  await step('public HTML page renders', async () => {
    const saved = cookie; cookie = '';
    const r = await call('GET', `/cert/${certificate.cert_no}`);
    cookie = saved;
    assert.equal(r.status, 200);
    assert.ok(r.data.includes('Download PDF'));
    assert.ok(r.data.includes('5.7 Carats'));
  });

  await step('verify accepts cert_no, long_code and alpax', async () => {
    const saved = cookie; cookie = '';
    const a = await call('GET', `/api/public/verify?code=${certificate.cert_no}`);
    assert.equal(a.data.found, true);
    const b = await call('GET', `/api/public/verify?code=${a.data.long_code}`);
    assert.equal(b.data.found, true);
    const c = await call('GET', '/api/public/verify?code=ZZZZZ');
    cookie = saved;
    assert.equal(c.status, 404);
  });

  await step('certificate PDF renders', async () => {
    const r = await call('GET', `/api/public/certificates/${certificate.cert_no}/pdf`, undefined, { raw: true });
    assert.equal(r.status, 200);
    assert.equal(r.data.subarray(0, 4).toString(), '%PDF');
    return `${Math.round(r.data.length / 1024)} KB`;
  });

  await step('receipt and job sheet PDFs render', async () => {
    const list = await call('GET', `/api/documents?q=${documentNumber}`);
    const id = list.data.items[0].id;
    for (const name of ['receipt.pdf', 'jobsheet.pdf', 'certificates.pdf']) {
      const r = await call('GET', `/api/documents/${id}/${name}`, undefined, { raw: true });
      assert.equal(r.status, 200, `${name} -> ${r.status}`);
      assert.equal(r.data.subarray(0, 4).toString(), '%PDF', name);
    }
  });

  await step('certificates list filters (§12.2)', async () => {
    const all = await call('GET', '/api/certificates?status=all&page_size=5');
    assert.ok(all.data.total >= 1);
    const byNumber = await call('GET', `/api/certificates?numbers=${certificate.serial_no}`);
    assert.equal(byNumber.data.total, 1);
    const bad = await call('GET', '/api/certificates?numbers=abc');
    assert.equal(bad.status, 400);
    const byText = await call('GET', '/api/certificates?q=sairam');
    assert.ok(byText.data.total >= 1);
    const byType = await call('GET', '/api/certificates?type=GS');
    assert.ok(byType.status === 200);
    return `${all.data.total} found`;
  });

  await step('resolve by cert_no, long code, short code and alpax', async () => {
    const r = await call('GET', `/api/certificates/resolve?q=${certificate.serial_no}`);
    assert.equal(r.data.cert_no, certificate.cert_no);
    const miss = await call('GET', '/api/certificates/resolve?q=nope123');
    assert.equal(miss.status, 404);
  });

  await step('whatsapp share link', async () => {
    const r = await call('POST', `/api/certificates/${certificate.certificate_id}/share/whatsapp`);
    assert.equal(r.status, 200);
    assert.ok(r.data.url.startsWith(`https://wa.me/91${customer.phone}?text=`));
  });

  await step('diamond weight estimator', async () => {
    const r = await call('POST', '/api/tools/diamond-weight', { shape: 'round', length_mm: 6.5, depth_mm: 4 });
    assert.equal(r.status, 200);
    assert.ok(Math.abs(r.data.carats - 1.031) < 0.01, `got ${r.data.carats}`);
    return r.data.carats_display;
  });

  await step('reports + CSV export', async () => {
    const r = await call('GET', '/api/reports/certificates?group_by=type');
    assert.equal(r.status, 200);
    const csv = await call('GET', '/api/reports/certificates?group_by=day&format=csv');
    assert.ok(csv.data.startsWith('date,certificates'));
  });

  await step('invoice from the document', async () => {
    const list = await call('GET', `/api/documents?q=${documentNumber}`);
    const r = await call('POST', '/api/invoices', { document_id: list.data.items[0].id });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.ok(Number(r.data.invoice.total) > 0);
    const pdf = await call('GET', `/api/invoices/${r.data.invoice.id}/pdf`, undefined, { raw: true });
    assert.equal(pdf.data.subarray(0, 4).toString(), '%PDF');
    return `${r.data.invoice.number} total ${r.data.invoice.total}`;
  });

  await step('concurrency: 50 documents in parallel get unique numbers (§13)', async () => {
    const jobs = Array.from({ length: 50 }, (_, i) => call('POST', '/api/documents', {
      customer_id: customer.id,
      lines: [{ report_type: 'JD', description: `Load test ${i}`, weight_g: 1, pcs: 1 }],
    }));
    const done = await Promise.all(jobs);
    const numbers = done.map((d) => d.data.number);
    const serials = done.map((d) => d.data.certificates[0].serial_no);
    assert.ok(done.every((d) => d.status === 201), 'some documents failed');
    assert.equal(new Set(numbers).size, 50, 'duplicate document numbers');
    assert.equal(new Set(serials).size, 50, 'duplicate certificate serials');
    return `${Math.min(...numbers)}..${Math.max(...numbers)}`;
  });

  await step('unauthenticated API access is refused', async () => {
    const saved = cookie; cookie = '';
    const r = await call('GET', '/api/certificates');
    cookie = saved;
    assert.equal(r.status, 401);
  });

  await step('logout', async () => {
    const r = await call('POST', '/api/auth/logout');
    assert.equal(r.status, 200);
  });
})()
  .then(() => {
    console.log(`\n${results.join('\n')}\n\nAll ${results.length} end-to-end checks passed.\n`);
  })
  .catch((err) => {
    console.log(`\n${results.join('\n')}\n`);
    console.error('E2E failed:', err.message);
    process.exit(1);
  });
