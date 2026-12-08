# Sairam Jewelers lab certificate backend

Built from `flow.md`. Node + Express + PostgreSQL (Neon), no ORM, no S3 — photos
are stored in Neon (`stored_files` table) and served from `/lab-uploads/...` and `/uploads/...`.

## Run it

```bash
npm install
npm run migrate      # creates every table on Neon, seeds the lab, admin, lookups
npm start            # http://localhost:3000
npm test             # unit tests: ID formats (§5), description builder (§8)
npm run test:e2e     # replays the acceptance scenarios (§12) against a running server
```

`.env` needs `NEONDB_URL` (already set). Optional: `PORT`, `PUBLIC_BASE_URL`
(used in QR codes and WhatsApp links), `UPLOAD_DIR`, `PG_POOL_MAX`.

Seeded lab admin: **sunny / igii@2026** — change it on first login
(`PATCH /api/me`), or set `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` before
the first migrate.

To clear test data before going live, keeping the lab, users and lists:

```bash
node src/reset-data.js --yes --next-document 1000116 --next-certificate 327
```

## Layout

```
src/
  app.js            the whole API as one mountable Express router
  db.js             pg pool + tx() helper          migrate.js   schema + seed
  schema.sql        14 tables, idempotent          reset-data.js
  auth.js           scrypt passwords, cookie sessions, audit()
  lib/              ids.js (§5)  description.js (§8)  numwords.js  numbers.js
                    dates.js (IST)  http.js (errors, phone validation)
  services/         counters.js  certificates.js  photos.js (sharp)  labs.js
  pdf/              certificate.js (the CC card)  documents.js (receipt, job
                    sheet, invoice)  theme.js (matches public/css/base.css)
  routes/           auth dashboard customers documents certificates photos
                    tools billing admin public
```

The older Sairam store API still runs underneath at `/api/store/*`
(`/api/store/dashboard`, `/api/store/auth/admin`, …) with its tables in the same Neon database (`app/store_db.py`);
the lab system owns `/api/*` and the public `/cert/*` pages.

## Design decisions worth knowing

- **Numbering.** `counters` rows are incremented in a statement of their own,
  *before* the intake transaction opens. The row lock is held for one round
  trip, and a transaction never borrows a second pool connection while holding
  one. A rolled-back save leaves a gap, exactly as a Postgres sequence would.
  Verified by the 50-parallel-document test in `tests/e2e.js`.
- **Time.** Everything is stored in UTC; every display value and every "today /
  this week" boundary is computed in IST (`src/lib/dates.js`).
- **Weights as typed.** `40.50` must keep its trailing zero in the description,
  so the receipt snapshot and builder state keep the raw text next to the
  rounded `numeric` column.
- **Photos.** Re-encoded with sharp on upload, which strips EXIF (and GPS). A
  ~1600px display copy and a ~400px thumbnail are written; crop and enhance
  create new variants and keep the original.
- **Public pages** expose only finished, non-deleted certificates, never a
  customer phone number, and are rate limited per IP.
- **Deletes** are always soft — certificates are legal documents.

## API

Auth `POST /api/auth/login` · `POST /api/auth/logout` · `GET|PATCH /api/me`

Dashboard `GET /api/dashboard` · `GET /api/certificates/resolve?q=`

Customers `GET /api/customers` · `GET /api/customers/lookup?q=` ·
`POST /api/customers` · `GET|PATCH|DELETE /api/customers/:id` ·
`POST /api/customers/:id/membership`

Reception `GET /api/documents?status=active|closed|all&q=` · `POST /api/documents` ·
`GET|PATCH /api/documents/:id` · `POST /api/documents/:id/close|reopen` ·
`GET /api/documents/:id/receipt.pdf | jobsheet.pdf | certificates.pdf`

Certificates `GET /api/certificates?status&type&q&numbers&customer&issued_from…` ·
`POST /api/certificates` · `GET /api/certificates/:id/edit` ·
`PATCH /api/certificates/:id` · `POST /api/certificates/:id/finish` ·
`DELETE /api/certificates/:id` · `POST /api/certificates/bulk` ·
`POST /api/certificates/:id/photo` · `.../photo/from-inbox` ·
`POST /api/certificates/:id/share/whatsapp` · `POST /api/description/build`

Photos `POST|GET /api/photos/inbox` · `POST /api/photos/:id/crop|enhance` ·
`DELETE /api/photos/:id`

Tools `GET /api/scan/:code` · `POST /api/tools/diamond-weight` ·
`GET /api/reports/certificates?from&to&group_by&format=csv`

Billing `GET|PUT /api/price-list` · `GET|POST /api/invoices` ·
`GET /api/invoices/:id` · `GET /api/invoices/:id/pdf` · `POST /api/invoices/:id/status`

Administration (admin only) `GET|POST /api/admin/users` ·
`PATCH /api/admin/users/:id` · `GET|PATCH /api/admin/lab` ·
`GET /api/admin/lookups` · `PUT /api/admin/lookups/:kind` ·
`GET|PUT /api/admin/comment-templates` · `GET /api/admin/audit`

Public (no auth) `GET /cert/:certNo` · `GET /api/public/certificates/:certNo` ·
`GET /api/public/certificates/:certNo/pdf` · `GET /api/public/verify?code=`

Errors are `{error, details?}` with 400 / 401 / 403 / 404 / 409 / 429.
Every list returns `{items, total, page, page_size}`.

## Screens

There is **one app**. The lab lives inside the existing Sairam Jewelers
dashboard (`views/dashboard.html`): the same sidebar, brand, gold-and-emerald
palette on near-black, and the same hash router. The store sections are
unchanged; a second nav group, "Certificate lab", holds the new ones.

`public/js/lab/*.js` renders each lab screen into its own
`<div class="lab-mount">` panel. `app.js` is no longer a shell — it exposes
`LAB.activate(view, tail, search)`, which `setView()` in `public/js/dashboard.js`
calls, plus the shared modal, combobox, formatting and `LAB.page()` registry.

| hash | screen |
|---|---|
| `#lab` | lab dashboard: counters, 14-day chart, cert-ID boxes, latest 8 |
| `#certs` | certificates list: chips, number filter, more filters, columns, bulk actions |
| `#certs/finish/:id` | Finish page: photo tools, fields, comment templates, Description Builder |
| `#intake` | reception list, New Document modal, View sheet, Close / Reopen, PDFs |
| `#clients` | lab customers, New Customer modal, edit sheet with membership |
| `#verify` `#scan` | the Verify tab and the scan box |
| `#estimator` `#reports` `#billing` | weight estimator, reports + CSV, price list and invoices |
| `#administration` | users, lab settings, lists, comment templates, audit log |

The old paths (`/lab`, `/all`, `/finish/326`, …) still work: `src/routes/pages.js`
redirects each one to its hash, so bookmarks and printed QR codes survive.

Sign-in is the store's own (`/`, admin email + password). `setStoreResolver` in
`src/auth.js` lets the lab API accept that cookie, creating the matching lab
user on first use, so one sign-in opens both halves.

Public, no sign-in: `/cert/:certNo` (the report page) and `/verify-report`
(a code box for buyers), both server-rendered.
