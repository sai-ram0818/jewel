'use strict';
/* The Sairam Jewelers lab certificate backend, as one mountable Express router.
   server.js mounts it at the site root; every API path lives under /api. */

const express = require('express');
const path = require('path');
const { loadPrincipal } = require('./auth');
const { UPLOAD_DIR } = require('./env');
const { HttpError } = require('./lib/http');

const api = express.Router();

/* Request bodies, for the lab's own paths only. The older store API below this
   router raises the limit to 15 MB for its image uploads, so a blanket parser
   here would reject them. Multipart is handled per-route by multer. */
const LAB_API = /^\/api\/(auth|me|dashboard|customers|documents|certificates|photos|description|scan|tools|reports|price-list|invoices|admin|public)(?:\/|$)/;
const labJson = express.json({ limit: '2mb' });
const labForm = express.urlencoded({ extended: false, limit: '2mb' });
api.use((req, res, next) => (LAB_API.test(req.path) ? labJson(req, res, next) : next()));
api.use((req, res, next) => (LAB_API.test(req.path) ? labForm(req, res, next) : next()));

/* Photo files (local disk; signed-URL storage can replace this later). */
api.use('/lab-uploads', express.static(UPLOAD_DIR, { maxAge: '30d', immutable: true, fallthrough: true }));

/* Every route may look at req.user; only some require it. */
api.use(loadPrincipal);

/* HTML shells for the lab app (they only need to know whether there is a session). */
api.use(require('./routes/pages'));

/* Public pages and endpoints register their own full paths (/cert/..., /api/public/...). */
api.use(require('./routes/public'));

/* Routers that require a session come after, because several of them apply
   their auth middleware to every path that reaches them. */
api.use('/api', require('./routes/auth'));
api.use('/api', require('./routes/dashboard'));
api.use('/api', require('./routes/customers'));
api.use('/api', require('./routes/documents'));
api.use('/api', require('./routes/certificates'));
api.use('/api', require('./routes/photos'));
api.use('/api', require('./routes/tools'));
api.use('/api', require('./routes/billing'));
api.use('/api/admin', require('./routes/admin'));

/* Single error shape: {error, details?} (§11). */
// eslint-disable-next-line no-unused-vars
api.use((err, req, res, next) => {
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('lab api error:', err);
  if (err.code === '23505') {
    return res.status(409).json({ error: 'That value is already used', details: err.detail });
  }
  if (err.type === 'entity.too.large' || err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'File is too large (max 15 MB)' });
  }
  return res.status(status).json({
    error: status >= 500 ? 'Something went wrong on our side' : err.message,
    ...(err instanceof HttpError && err.details ? { details: err.details } : {}),
  });
});

module.exports = api;
