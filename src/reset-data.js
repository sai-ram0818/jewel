'use strict';
/* Delete all business data (customers, documents, certificates, photos, invoices,
   audit trail) and reset the counters, keeping the lab, users and reference lists.
   Use it to clear test data before going live.

   node src/reset-data.js --yes [--next-document 1000116] [--next-certificate 327]  */

const { pool, query } = require('./db');

async function resetData({ nextDocument = 1000001, nextCertificate = 1, log = console.log } = {}) {
  await query(`
    TRUNCATE TABLE audit_log, invoices, photos, document_lines, certificates, documents, customers
      RESTART IDENTITY CASCADE
  `);
  await query(
    `UPDATE counters SET value = CASE name
       WHEN 'document_number' THEN $1::bigint
       WHEN 'certificate_serial' THEN $2::bigint
       ELSE 0 END`,
    [nextDocument - 1, nextCertificate - 1],
  );
  log(`✓ business data cleared. Next document #${nextDocument}, next certificate serial ${nextCertificate}.`);
}

if (require.main === module) {
  if (!process.argv.includes('--yes')) {
    console.error('Refusing to run without --yes. This deletes every customer, document and certificate.');
    process.exit(1);
  }
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(name);
    return i > -1 ? Number(process.argv[i + 1]) : dflt;
  };
  resetData({ nextDocument: arg('--next-document', 1000001), nextCertificate: arg('--next-certificate', 1) })
    .then(() => pool.end())
    .catch(async (err) => {
      console.error('Reset failed:', err.message);
      await pool.end().catch(() => {});
      process.exit(1);
    });
}

module.exports = { resetData };
