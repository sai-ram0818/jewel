'use strict';
/* GET /api/dashboard (§6.1) - all counters in one round trip. */

const express = require('express');
const { one, all } = require('../db');
const { ah, str, notFound } = require('../lib/http');
const { requireAuth } = require('../auth');
const { istRangeStart, istDateKey, formatDateTime } = require('../lib/dates');
const { getLab } = require('../services/labs');

const router = express.Router();

router.get('/dashboard', requireAuth, ah(async (req, res) => {
  const labId = req.lab_id;
  const lab = await getLab(labId);

  const dayStart = istRangeStart('day');
  const weekStart = istRangeStart('week');
  const monthStart = istRangeStart('month');
  const yearStart = istRangeStart('year');
  const last14Start = new Date(dayStart.getTime() - 13 * 86_400_000);

  const [counts, docsToday, customers, series, latest, planUsed] = await Promise.all([
    one(
      `SELECT
         count(*) FILTER (WHERE finished_at >= $2) AS today,
         count(*) FILTER (WHERE finished_at >= $3) AS week,
         count(*) FILTER (WHERE finished_at >= $4) AS month,
         count(*) FILTER (WHERE finished_at >= $5) AS year,
         count(*) AS total
       FROM certificates WHERE lab_id = $1 AND deleted_at IS NULL`,
      [labId, dayStart, weekStart, monthStart, yearStart],
    ),
    one('SELECT count(*) AS n FROM documents WHERE lab_id = $1 AND deleted_at IS NULL AND received_at >= $2', [labId, dayStart]),
    one('SELECT count(*) AS n FROM customers WHERE lab_id = $1 AND deleted_at IS NULL', [labId]),
    all(
      `SELECT to_char(finished_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD') AS date, count(*) AS count
         FROM certificates
        WHERE lab_id = $1 AND deleted_at IS NULL AND finished_at >= $2
        GROUP BY 1 ORDER BY 1`,
      [labId, last14Start],
    ),
    all(
      `SELECT c.id, c.cert_no, c.long_code, c.serial_no, c.description, c.status,
              COALESCE(c.finished_at, c.created_at) AS date, cu.name AS customer_name
         FROM certificates c JOIN customers cu ON cu.id = c.customer_id
        WHERE c.lab_id = $1 AND c.deleted_at IS NULL
        ORDER BY COALESCE(c.finished_at, c.created_at) DESC, c.id DESC
        LIMIT 8`,
      [labId],
    ),
    lab && lab.plan_cert_quota
      ? one(
        `SELECT count(*) AS n FROM certificates
          WHERE lab_id = $1 AND deleted_at IS NULL
            AND created_at >= COALESCE($2::timestamptz, '-infinity')
            AND created_at <= COALESCE($3::timestamptz, 'infinity')`,
        [labId, lab.plan_period_start, lab.plan_period_end],
      )
      : Promise.resolve({ n: 0 }),
  ]);

  /* Fill the 14-day series so every day is present, even the empty ones. */
  const byDate = new Map(series.map((r) => [r.date, Number(r.count)]));
  const last14 = [];
  for (let i = 13; i >= 0; i -= 1) {
    const d = new Date(dayStart.getTime() - i * 86_400_000);
    const key = istDateKey(d);
    last14.push({ date: key, count: byDate.get(key) || 0 });
  }

  const quota = lab && lab.plan_cert_quota ? Number(lab.plan_cert_quota) : 0;
  const packageUsedPct = quota ? Math.round((Number(planUsed.n) / quota) * 100) : 0;

  res.json({
    certificates_today: Number(counts.today),
    certificates_week: Number(counts.week),
    certificates_month: Number(counts.month),
    certificates_year: Number(counts.year),
    certificates_all: Number(counts.total),
    customers: Number(customers.n),
    documents_today: Number(docsToday.n),
    package_used_pct: packageUsedPct,
    plan: lab ? { name: lab.plan_name, quota: quota || null, used: Number(planUsed.n) } : null,
    last_14_days: last14,
    last_14_days_total: last14.reduce((s, r) => s + r.count, 0),
    latest_certificates: latest.map((r) => ({
      id: r.id,
      cert_no: r.cert_no,
      long_code: r.long_code,
      serial_no: r.serial_no,
      customer_name: r.customer_name,
      description: r.description,
      status: r.status,
      date: r.date,
      date_display: formatDateTime(r.date),
    })),
  });
}));

/* Certificate management box: resolve any code to a certificate. */
router.get('/certificates/resolve', requireAuth, ah(async (req, res) => {
  const q = str(req.query.q);
  if (!q) throw notFound('Enter a certificate id');
  const row = await one(
    `SELECT id, cert_no, serial_no, status FROM certificates
      WHERE lab_id = $1 AND deleted_at IS NULL
        AND (upper(cert_no) = upper($2) OR upper(long_code) = upper($2)
             OR upper(alpax_code) = upper($2)
             OR (($2 ~ '^[0-9]+$') AND serial_no = NULLIF($2,'')::int))
      LIMIT 1`,
    [req.lab_id, q],
  );
  if (!row) throw notFound('No certificate matches that id');
  res.json(row);
}));

module.exports = router;
