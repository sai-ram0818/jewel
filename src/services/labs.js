'use strict';
const { one } = require('../db');

let cache = null;
let cachedAt = 0;
const TTL = 30_000;

/** The lab row. Cached briefly - settings change rarely. */
async function getLab(labId) {
  if (cache && cache.id === labId && Date.now() - cachedAt < TTL) return cache;
  const row = await one('SELECT * FROM labs WHERE id = $1', [labId]);
  if (row) { cache = row; cachedAt = Date.now(); }
  return row;
}

const invalidateLab = () => { cache = null; };

/** The single lab used when nothing else identifies one (single-tenant install). */
async function defaultLab() {
  return one('SELECT * FROM labs ORDER BY id LIMIT 1');
}

module.exports = { getLab, invalidateLab, defaultLab };
