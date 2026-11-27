/*
 * Email normalizer, shared by the browser and the Node server.
 * Forgiving about how people type: " Name@Gmail.com ", "mailto:x@y.com", "<x@y.com>",
 * stray spaces, full-width ＠ / 。, trailing punctuation. Also suggests fixes for common domain typos.
 */
(function (root) {
  'use strict';

  var TYPOS = {
    'gmial.com': 'gmail.com', 'gmai.com': 'gmail.com', 'gamil.com': 'gmail.com', 'gnail.com': 'gmail.com',
    'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'gmail.cm': 'gmail.com', 'gmaill.com': 'gmail.com', 'gmail.in': 'gmail.com',
    'yaho.com': 'yahoo.com', 'yahoo.con': 'yahoo.com', 'yahooo.com': 'yahoo.com', 'yhoo.com': 'yahoo.com',
    'hotmial.com': 'hotmail.com', 'hotmai.com': 'hotmail.com', 'hotmail.con': 'hotmail.com',
    'outlok.com': 'outlook.com', 'outlook.con': 'outlook.com', 'outllok.com': 'outlook.com',
    'iclod.com': 'icloud.com', 'icloud.con': 'icloud.com', 'rediffmial.com': 'rediffmail.com'
  };

  var RE = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

  function normalizeEmail(input) {
    var empty = { ok: false, error: 'Please enter your email address.' };
    if (input == null) return empty;
    var s = String(input)
      .replace(/＠/g, '@').replace(/[。．]/g, '.')
      .trim()
      .replace(/^mailto:/i, '')
      .replace(/^<+|>+$/g, '')
      .replace(/\s+/g, '')
      .replace(/[.,;:]+$/, '')
      .toLowerCase();
    if (!s) return empty;
    if (s.length > 254) return { ok: false, error: 'That email address is too long.' };
    var at = s.split('@');
    if (at.length < 2) return { ok: false, error: 'Add the @ and your provider, e.g. name@gmail.com' };
    if (at.length > 2) return { ok: false, error: 'An email address can only have one @.' };
    if (!at[0]) return { ok: false, error: 'Add your name before the @.' };
    if (!/\.[a-z]{2,}$/.test(at[1])) return { ok: false, error: 'Finish the domain, e.g. gmail.com' };
    if (s.indexOf('..') !== -1 || !RE.test(s)) return { ok: false, error: "That email doesn't look right. Please check it." };
    var result = { ok: true, email: s, display: s };
    if (TYPOS[at[1]]) result.suggestion = at[0] + '@' + TYPOS[at[1]];
    return result;
  }

  function maskEmail(email) {
    var p = String(email).split('@');
    if (p.length !== 2) return email;
    var n = p[0];
    var shown = n.length <= 2 ? n[0] : n.slice(0, 2);
    return shown + '•'.repeat(Math.max(2, Math.min(6, n.length - shown.length))) + '@' + p[1];
  }

  var api = { normalizeEmail: normalizeEmail, maskEmail: maskEmail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SJEmail = api;
})(typeof self !== 'undefined' ? self : this);
