'use strict';
/* Number -> Indian-English words, title case. §8.5 of the spec.
   1 -> One, 14 -> Fourteen, 500 -> Five Hundred, 562 -> Five Hundred and Sixty-Two,
   120000 -> One Lakh Twenty Thousand. Supports up to 99,99,99,999 (crores). */

const ONES = ['Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen',
  'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

/** 0-99 in words, hyphenated above twenty ("Sixty-Two"). */
function underHundred(n) {
  if (n < 20) return ONES[n];
  const t = TENS[Math.floor(n / 10)];
  const r = n % 10;
  return r ? `${t}-${ONES[r]}` : t;
}

/** 0-999, with "and" after Hundred when a remainder follows. */
function underThousand(n) {
  if (n < 100) return underHundred(n);
  const h = `${ONES[Math.floor(n / 100)]} Hundred`;
  const r = n % 100;
  return r ? `${h} and ${underHundred(r)}` : h;
}

function numberToWords(value) {
  let n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return '';
  if (n === 0) return 'Zero';
  const neg = n < 0;
  n = Math.abs(n);

  const parts = [];
  const crore = Math.floor(n / 10000000);
  if (crore) { parts.push(`${underThousand(crore)} Crore`); n %= 10000000; }
  const lakh = Math.floor(n / 100000);
  if (lakh) { parts.push(`${underHundred(lakh)} Lakh`); n %= 100000; }
  const thousand = Math.floor(n / 1000);
  if (thousand) { parts.push(`${underHundred(thousand)} Thousand`); n %= 1000; }
  if (n) parts.push(underThousand(n));

  const out = parts.join(' ');
  return neg ? `Minus ${out}` : out;
}

module.exports = { numberToWords, underHundred, underThousand };
