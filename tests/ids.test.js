'use strict';
/* §5 identifier formats, with the worked examples from the recordings. */

const test = require('node:test');
const assert = require('node:assert/strict');
const { certNo, longCode, alpaxCode, customerCode } = require('../src/lib/ids');
const { parseNumbersFilter, FilterError } = require('../src/lib/numbers');
const { istToUtc, formatDate, istDateKey } = require('../src/lib/dates');

/* An IST wall-clock instant for the given date (noon, so no timezone edge cases). */
const at = (iso) => new Date(`${iso}T12:00:00+05:30`);

test('cert_no - prefix + 5-digit serial + YY + MM of creation', () => {
  assert.equal(certNo('80J', 326, at('2026-12-03')), '80J003262612');
  assert.equal(certNo('80J', 325, at('2026-11-30')), '80J003252611');
  assert.equal(certNo('80J', 324, at('2026-11-26')), '80J003242611');
  assert.equal(certNo('80J', 323, at('2026-11-13')), '80J003232611');
});

test('long_code - lab + YYYYMMDD + 4 random digits + 3-digit serial + suffix', () => {
  assert.equal(longCode('IGI2V', 326, 'ART', at('2026-12-03'), 8022), 'IGI2V202612038022326ART');
  assert.equal(longCode('IGI2V', 325, 'ART', at('2026-11-30'), 8410), 'IGI2V202611308410325ART');
  assert.equal(longCode('IGI2V', 323, 'ART', at('2026-11-13'), 5215), 'IGI2V202611135215323ART');

  const generated = longCode('IGI2V', 7, 'ART', at('2026-12-03'));
  assert.match(generated, /^IGI2V20261203\d{4}007ART$/);
});

test('alpax_code - 5 uppercase alphanumerics', () => {
  for (let i = 0; i < 200; i += 1) assert.match(alpaxCode(), /^[A-Z0-9]{5}$/);
});

test('customer code', () => {
  assert.equal(customerCode('IGI2V', 38), 'IGI2V38USR');
});

test('numbers filter mini-language', () => {
  const a = parseNumbersFilter('320-325', 'serial_no');
  assert.equal(a.sql, '(serial_no BETWEEN $1 AND $2)');
  assert.deepEqual(a.params, [320, 325]);

  const b = parseNumbersFilter('12,20-30,>5', 'c.serial_no');
  assert.equal(b.sql, '(c.serial_no = $1 OR c.serial_no BETWEEN $2 AND $3 OR c.serial_no > $4)');
  assert.deepEqual(b.params, [12, 20, 30, 5]);

  assert.equal(parseNumbersFilter('', 'serial_no'), null);
  assert.throws(() => parseNumbersFilter('abc', 'serial_no'), (e) => e instanceof FilterError && e.status === 400);
});

test('IST date handling', () => {
  /* 03-12-2026 00:00 IST is 02-12-2026 18:30 UTC. */
  assert.equal(istToUtc('03/12/2026').toISOString(), '2026-12-02T18:30:00.000Z');
  assert.equal(istToUtc('2026-12-03', '04:19 PM').toISOString(), '2026-12-03T10:49:00.000Z');
  assert.equal(formatDate('2026-12-03T10:49:00.000Z'), '03-12-2026');
  /* 18:40 UTC is already the next IST day. */
  assert.equal(istDateKey(new Date('2026-12-02T18:40:00.000Z')), '2026-12-03');
});
