'use strict';
const { Pool } = require('pg');
const { DATABASE_URL } = require('./env');

if (!DATABASE_URL) {
  console.warn('! No DATABASE_URL / NEONDB_URL found in .env — the lab API will fail on every request.');
}

/* Neon always needs TLS. The ssl option is passed explicitly and sslmode is
   stripped from the URL, which also silences pg's sslmode deprecation warning. */
const needsSsl = /neon\.tech|sslmode=/.test(DATABASE_URL);
const connectionString = DATABASE_URL.replace(/[?&](sslmode|channel_binding)=[^&]*/g, (m) => (m[0] === '?' ? '?' : ''))
  .replace(/\?&/, '?').replace(/[?&]$/, '');

const pool = new Pool({
  connectionString,
  ssl: needsSsl ? { require: true, rejectUnauthorized: false } : undefined,
  max: Number(process.env.PG_POOL_MAX || 20),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 30_000,
});

pool.on('error', (err) => console.error('pg pool error:', err.message));

/** Run a single query on the pool. */
const query = (text, params) => pool.query(text, params);

/** Run `fn(client)` inside a transaction, rolling back on any throw. */
async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
    throw err;
  } finally {
    client.release();
  }
}

const one = async (text, params) => (await query(text, params)).rows[0] || null;
const all = async (text, params) => (await query(text, params)).rows;

module.exports = { pool, query, tx, one, all };
