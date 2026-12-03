'use strict';
/* Certificate creation - shared by the reception intake flow (§6.5) and by
   "+ New certificate" (§6.7). Always called inside a transaction. */

const { certNo, longCode, alpaxCode, suffixFor } = require('../lib/ids');

/** Pick a 5-char alpax code that is free for this lab. */
async function uniqueAlpax(client, labId) {
  for (let i = 0; i < 25; i += 1) {
    const code = alpaxCode();
    const { rows } = await client.query(
      'SELECT 1 FROM certificates WHERE lab_id = $1 AND alpax_code = $2',
      [labId, code],
    );
    if (!rows.length) return code;
  }
  throw new Error('Could not allocate a unique alpax code');
}

async function uniqueLongCode(client, lab, serialNo, suffix, createdAt) {
  for (let i = 0; i < 25; i += 1) {
    const code = longCode(lab.lab_code, serialNo, suffix, createdAt);
    const { rows } = await client.query(
      'SELECT 1 FROM certificates WHERE lab_id = $1 AND long_code = $2',
      [lab.id, code],
    );
    if (!rows.length) return code;
  }
  throw new Error('Could not allocate a unique long code');
}

/**
 * Create one certificate. The serial number must already be reserved with
 * nextCounter / nextCounterBlock before the transaction opened (see counters.js).
 * @param {import('pg').PoolClient} client transaction client
 */
async function createCertificate(client, lab, data) {
  const createdAt = data.created_at ? new Date(data.created_at) : new Date();
  const serialNo = Number(data.serial_no);
  if (!serialNo) throw new Error('createCertificate needs a reserved serial_no');
  const reportType = data.report_type || 'JD';
  const suffix = suffixFor(lab, reportType);

  const cert_no = certNo(lab.cert_prefix, serialNo, createdAt);
  const long_code = await uniqueLongCode(client, lab, serialNo, suffix, createdAt);
  const alpax_code = await uniqueAlpax(client, lab.id);

  const { rows } = await client.query(
    `INSERT INTO certificates
       (lab_id, serial_no, cert_no, long_code, alpax_code, customer_id, document_id,
        document_line_id, report_type, status, description, weight_g, report_format,
        receipt_notes, builder_state, created_by, created_at, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'not_finished',$10,$11,$12,$13,$14,$15,$16,$16)
     RETURNING *`,
    [
      lab.id, serialNo, cert_no, long_code, alpax_code, data.customer_id,
      data.document_id || null, data.document_line_id || null, reportType,
      data.description || null, data.weight_g ?? null, data.report_format || lab.default_report_format || 'CC',
      JSON.stringify(data.receipt_notes || {}), JSON.stringify(data.builder_state || {}),
      data.created_by || null, createdAt,
    ],
  );
  return rows[0];
}

/** report_format for a new certificate: customer default -> last used -> lab default. */
const pickReportFormat = (customer, lab) => customer.default_report_format
  || customer.last_report_format_used
  || lab.default_report_format
  || 'CC';

/* Weights are shown exactly as the front desk typed them ("40.50" keeps its
   trailing zero), so the raw text wins over the rounded numeric column. */
const asTyped = (text, numeric) => (text !== undefined && text !== null && text !== ''
  ? String(text)
  : (numeric === null || numeric === undefined ? '' : String(numeric)));

/** The "Notes from Receipt" snapshot stored on the certificate (§6.5). */
const receiptNotesFor = (document, line) => ({
  report_type: line.report_type,
  report_number: Number(document.number),
  report_serial: String(line.serial).padStart(2, '0'),
  pcs: line.pcs,
  ctwt: asTyped(line.ct_text, line.ct_wt),
  metal: line.metal,
  report: line.report_type,
  weight: asTyped(line.weight_text, line.weight_g),
  description: line.description,
  style: line.style,
});

/** Builder inputs pre-filled from the receipt line (§8 prefill column). */
const builderStateFor = (line) => ({
  metal: line.metal || '',
  item: line.description || '',
  polish: '',
  weight_g: asTyped(line.weight_text, line.weight_g),
  pcs: line.pcs ?? '',
  stone: '',
  gem_count: '',
  colored_count: '',
  ct_wt: asTyped(line.ct_text, line.ct_wt),
});

module.exports = { createCertificate, asTyped, pickReportFormat, receiptNotesFor, builderStateFor, uniqueAlpax };
