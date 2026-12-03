'use strict';
/* Identifier formats - §5. These must match the legacy system exactly. */

const crypto = require('crypto');
const { toIstParts, pad } = require('./dates');

const ALPAX_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** 80J + 00326 + 26 + 12 -> 80J003262612 (YY/MM = creation month, IST). */
function certNo(certPrefix, serialNo, createdAt = new Date()) {
  const p = toIstParts(new Date(createdAt));
  return `${certPrefix}${pad(serialNo, 5)}${pad(p.y % 100)}${pad(p.m)}`;
}

/** IGI2V + 20261203 + 8022 + 326 + ART -> IGI2V202612038022326ART */
function longCode(labCode, serialNo, suffix = 'ART', createdAt = new Date(), random4) {
  const p = toIstParts(new Date(createdAt));
  const rnd = random4 !== undefined ? pad(random4, 4) : pad(crypto.randomInt(0, 10000), 4);
  return `${labCode}${p.y}${pad(p.m)}${pad(p.d)}${rnd}${pad(serialNo, 3)}${suffix}`;
}

/** 5 random uppercase alphanumerics, e.g. FAJQF. Uniqueness is checked by the caller. */
function alpaxCode() {
  let out = '';
  for (let i = 0; i < 5; i += 1) out += ALPAX_ALPHABET[crypto.randomInt(0, ALPAX_ALPHABET.length)];
  return out;
}

/** IGI2V38USR */
const customerCode = (labCode, customerId) => `${labCode}${customerId}USR`;

const suffixFor = (lab, reportType) => {
  const map = (lab && lab.suffix_map) || {};
  return map[reportType] || 'ART';
};

module.exports = { certNo, longCode, alpaxCode, customerCode, suffixFor, ALPAX_ALPHABET };
