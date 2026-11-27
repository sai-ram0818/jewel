/*
 * Phone number normalizer, shared by the browser and the Node server.
 * Accepts almost any human format and returns E.164 (+919876543210):
 *   "98765 43210", "98765-43210", "(987) 654-3210", "+91 98765 43210",
 *   "091-98765-43210", "0091 9876543210", "91 9876543210", "tel: 9876543210"
 */
(function (root) {
  'use strict';

  function formatDisplay(e164) {
    if (/^\+91\d{10}$/.test(e164)) return '+91 ' + e164.slice(3, 8) + ' ' + e164.slice(8);
    if (/^\+1\d{10}$/.test(e164)) return '+1 ' + e164.slice(2, 5) + ' ' + e164.slice(5, 8) + ' ' + e164.slice(8);
    return e164;
  }

  function normalizePhone(input, defaultCountryCode) {
    var cc = String(defaultCountryCode || '91').replace(/\D/g, '') || '91';
    var empty = { ok: false, error: 'Please enter your mobile number.' };
    if (input == null) return empty;

    // Convert full-width / Devanagari / other Unicode digits to ASCII.
    var s = String(input).trim().replace(/[０-９]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xFF10 + 48);
    }).replace(/[०-९]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0x0966 + 48);
    });

    var cleaned = s.replace(/[^\d+]/g, '');
    var hasPlus = cleaned.charAt(0) === '+';
    var digits = cleaned.replace(/\D/g, '');
    if (!digits) return empty;

    if (!hasPlus && digits.indexOf('00') === 0) { hasPlus = true; digits = digits.slice(2); }

    var full;
    if (hasPlus) {
      // "+91 0 98765 43210" -> drop trunk zero after the country code
      if (digits.indexOf(cc + '0') === 0) digits = cc + digits.slice(cc.length).replace(/^0+/, '');
      full = digits;
    } else {
      digits = digits.replace(/^0+/, '');
      if (digits.length === 10) full = cc + digits;
      else if (digits.length === 10 + cc.length && digits.indexOf(cc) === 0) full = digits;
      else if (digits.length < 10) return { ok: false, error: 'That number looks too short. Mobile numbers have 10 digits.' };
      else if (digits.length <= 15) full = digits;
      else return { ok: false, error: 'That number looks too long. Please check it.' };
    }

    if (full.length < 8 || full.length > 15) return { ok: false, error: 'Please enter a valid mobile number.' };
    if (full.indexOf('91') === 0) {
      if (full.length !== 12) return { ok: false, error: 'Indian mobile numbers have exactly 10 digits.' };
      if (!/^[6-9]/.test(full.slice(2))) return { ok: false, error: 'Indian mobile numbers start with 6, 7, 8 or 9.' };
    }

    var e164 = '+' + full;
    return { ok: true, e164: e164, display: formatDisplay(e164) };
  }

  var api = { normalizePhone: normalizePhone, formatDisplay: formatDisplay };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SJPhone = api;
})(typeof self !== 'undefined' ? self : this);
