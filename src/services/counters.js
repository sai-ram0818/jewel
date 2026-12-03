'use strict';
/* Atomic per-lab counters (§3.6). The UPDATE ... RETURNING takes a row lock, so two
   front-desk users never receive the same document number or certificate serial.

   Allocation runs BEFORE the caller opens its transaction, in a statement of
   its own. The row lock is then held for a single round trip instead of for
   the whole intake transaction, and a transaction never has to borrow a second
   pool connection while holding one (which would deadlock the pool under load).
   A rolled-back transaction leaves a gap in the sequence, exactly as a Postgres
   sequence would. */

const START = { document_number: 1000001, certificate_serial: 1, invoice_number: 1 };

const { query } = require('../db');

/**
 * Allocate the next value of a counter.
 * @param {number} labId
 * @param {string} name document_number | certificate_serial | invoice_number
 */
async function nextCounter(labId, name) {
  const start = START[name] !== undefined ? START[name] : 1;
  const upd = await query(
    'UPDATE counters SET value = value + 1 WHERE lab_id = $1 AND name = $2 RETURNING value',
    [labId, name],
  );
  if (upd.rows.length) return Number(upd.rows[0].value);

  // First use of this counter for the lab.
  const ins = await query(
    `INSERT INTO counters (lab_id, name, value) VALUES ($1,$2,$3)
       ON CONFLICT (lab_id, name) DO UPDATE SET value = counters.value + 1
     RETURNING value`,
    [labId, name, start],
  );
  return Number(ins.rows[0].value);
}

/**
 * Reserve `count` consecutive values in one statement.
 * @returns {Promise<number[]>} the reserved values, in order.
 */
async function nextCounterBlock(labId, name, count) {
  if (count <= 0) return [];
  const start = START[name] !== undefined ? START[name] : 1;
  const upd = await query(
    'UPDATE counters SET value = value + $3 WHERE lab_id = $1 AND name = $2 RETURNING value',
    [labId, name, count],
  );
  let last;
  if (upd.rows.length) {
    last = Number(upd.rows[0].value);
  } else {
    const ins = await query(
      `INSERT INTO counters (lab_id, name, value) VALUES ($1,$2,$3)
         ON CONFLICT (lab_id, name) DO UPDATE SET value = counters.value + $4
       RETURNING value`,
      [labId, name, start + count - 1, count],
    );
    last = Number(ins.rows[0].value);
  }
  return Array.from({ length: count }, (_, i) => last - count + 1 + i);
}

module.exports = { nextCounter, nextCounterBlock, START };
