'use strict';
/* Small HTTP helpers: typed errors, async route wrapper, pagination, validation. */

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.details = details;
  }
}

const badRequest = (msg, details) => new HttpError(400, msg, details);
const unauthorized = (msg = 'Not signed in') => new HttpError(401, msg);
const forbidden = (msg = 'Not allowed') => new HttpError(403, msg);
const notFound = (msg = 'Not found') => new HttpError(404, msg);
const conflict = (msg, details) => new HttpError(409, msg, details);

/** Wrap an async route so rejected promises reach the error middleware. */
const ah = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function pagination(query, defaultSize = 50) {
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(500, Math.max(1, Number(query.page_size) || defaultSize));
  return { page, pageSize, offset: (page - 1) * pageSize, limit: pageSize };
}

const str = (v) => (v === undefined || v === null ? '' : String(v).trim());
const nilIfEmpty = (v) => { const s = str(v); return s === '' ? null : s; };
const numOrNull = (v) => {
  const s = str(v);
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const intOrNull = (v) => {
  const n = numOrNull(v);
  return n === null ? null : Math.trunc(n);
};

/** Normalise an Indian mobile number: strip spaces/+91, require 10 digits 6-9. */
function normalizeLabPhone(input, { allowForeign = false } = {}) {
  let s = str(input).replace(/[\s\-()]/g, '');
  if (!s) throw badRequest('Phone is required');
  s = s.replace(/^\+?91/, '').replace(/^0+/, '');
  if (/^[6-9]\d{9}$/.test(s)) return s;
  if (allowForeign) {
    const digits = str(input).replace(/[^\d+]/g, '');
    if (digits.replace(/\D/g, '').length >= 6) return digits;
  }
  throw badRequest('Enter a valid 10-digit mobile number starting with 6-9');
}

module.exports = {
  HttpError, badRequest, unauthorized, forbidden, notFound, conflict,
  ah, pagination, str, nilIfEmpty, numOrNull, intOrNull, normalizeLabPhone,
};
