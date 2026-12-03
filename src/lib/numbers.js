'use strict';
/* The "Numbers e.g. 12,20-30,>5" mini-language for filtering on serial_no (§6.2).
   Grammar: comma-separated terms; each is N, A-B (inclusive), >N, <N, >=N, <=N.
   Terms are OR-ed. Invalid input throws, and the route turns that into a 400. */

class FilterError extends Error {
  constructor(message) { super(message); this.name = 'FilterError'; this.status = 400; }
}

/**
 * @returns {{sql: string, params: any[]}|null} null when the input is empty.
 * @param column a trusted column expression, e.g. "c.serial_no"
 * @param startIndex the next free $N placeholder index
 */
function parseNumbersFilter(input, column = 'serial_no', startIndex = 1) {
  const raw = String(input || '').trim();
  if (!raw) return null;

  const params = [];
  const clauses = [];
  let idx = startIndex;
  const ph = (v) => { params.push(v); return `$${idx++}`; };
  const int = (s, term) => {
    if (!/^\d+$/.test(s)) throw new FilterError(`Invalid number filter: "${term}"`);
    return Number(s);
  };

  for (const term of raw.split(',')) {
    const t = term.trim();
    if (!t) continue;
    let m;
    if ((m = t.match(/^(>=|<=|>|<)\s*(\d+)$/))) {
      clauses.push(`${column} ${m[1]} ${ph(int(m[2], t))}`);
    } else if ((m = t.match(/^(\d+)\s*-\s*(\d+)$/))) {
      const a = int(m[1], t); const b = int(m[2], t);
      clauses.push(`${column} BETWEEN ${ph(Math.min(a, b))} AND ${ph(Math.max(a, b))}`);
    } else if (/^\d+$/.test(t)) {
      clauses.push(`${column} = ${ph(Number(t))}`);
    } else {
      throw new FilterError(`Invalid number filter: "${t}". Use e.g. 12,20-30,>5`);
    }
  }
  if (!clauses.length) return null;
  return { sql: `(${clauses.join(' OR ')})`, params, nextIndex: idx };
}

module.exports = { parseNumbersFilter, FilterError };
