'use strict';
/* Creates the schema and seeds the lab, admin user, lookups and comment templates.
   Idempotent: run it as often as you like.  node src/migrate.js [--reset-counters] */

const fs = require('fs');
const path = require('path');
const { pool, query, one, tx } = require('./db');
const { hashPassword } = require('./auth');
const { customerCode } = require('./lib/ids');

const LAB = {
  name: 'Sairam Jewelers Certification Lab',
  short_name: 'Sairam Jewelers',
  lab_code: 'IGI2V',
  cert_prefix: '80J',
  plan_name: 'CertFyr Pro',
  address: 'Hyderabad, Telangana, India',
  terms_url: 'https://igii.org.in/terms',
  gstin: '36AAAAA0000A1Z5',
};

const LOOKUPS = {
  item_description: ['Ring', 'Nosepin', 'One Pair of Earrings', 'One Pair of Bangles', 'Two Pair of Bangles',
    'Bracelet', 'Pendant', 'Pendant with Chain', 'Necklace', 'Necklace with Pendant', 'Mangalsutra',
    'Mangalsutra with Chain', 'Vaddanam', 'Attachments', 'Loose Diamond', 'Natural Rough Diamond'],
  item_type: ['Jewellery', 'Natural Diamond', 'Lab Grown Diamond', 'Gemstone', 'Rudraksh'],
  metal: ['Yellow Gold', 'White Gold', 'Rose Gold', 'Gold', 'Platinum', 'Silver', 'Two Tone Gold'],
  polish: ['Partly Rhodium Plated', 'Rhodium Plated'],
  stone: ['Natural Diamonds', 'Lab Grown Diamonds', 'Moissanite', 'Cubic Zirconia'],
  color: ['D - E', 'E - F', 'E - F - G', 'F - G', 'G - H', 'H - I', 'I - J'],
  clarity: ['IF', 'VVS', 'VVS - VS', 'VS', 'VS - SI', 'SI', 'I'],
  shape_cut: ['Round Brilliant', 'Princess', 'Oval', 'Pear', 'Marquise', 'Emerald', 'Baguette', 'Mixed'],
  report_format: ['CC', 'A4'],
};

const COMMENTS = [
  'Grading and Identification of origin as per mounting permits.',
  'Grading and Identification of origin as per mounting permits. Style #',
  'Grading and Identification of origin as per mounting permits. Report number engraved.',
  'Grading and Identification of origin as per mounting permits. Report number engraved. Style #',
  'Grading & Identification as mounting permits. Mounting description & weight purported by client. Report number engraved.',
  'Grading & Identification as mounting permits. Mounting description & weight purported by client. Report number engraved. Style #',
];

async function migrate({ log = console.log } = {}) {
  const sql = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await query(sql);
  log('✓ schema created / up to date');

  /* ---- lab ---- */
  let lab = await one('SELECT * FROM labs WHERE lab_code = $1', [LAB.lab_code]);
  if (!lab) {
    lab = (await query(
      `INSERT INTO labs (name, short_name, lab_code, cert_prefix, plan_name, address, terms_url, gstin)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [LAB.name, LAB.short_name, LAB.lab_code, LAB.cert_prefix, LAB.plan_name, LAB.address, LAB.terms_url, LAB.gstin],
    )).rows[0];
    log(`✓ lab created: ${lab.lab_code} (${lab.name})`);
  } else {
    log(`· lab already present: ${lab.lab_code}`);
  }

  /* ---- admin user ---- */
  const username = process.env.SEED_ADMIN_USERNAME || 'sunny';
  const password = process.env.SEED_ADMIN_PASSWORD || 'igii@2026';
  let admin = await one('SELECT * FROM users WHERE lab_id = $1 AND username = $2', [lab.id, username]);
  if (!admin) {
    admin = (await query(
      `INSERT INTO users (lab_id, username, display_name, password_hash, role)
       VALUES ($1,$2,$3,$4,'admin') RETURNING *`,
      [lab.id, username, process.env.SEED_ADMIN_NAME || 'SUNNY', hashPassword(password)],
    )).rows[0];
    log(`✓ admin user created: ${username} / ${password}  (change it after first login)`);
  } else {
    log(`· admin user already present: ${username}`);
  }

  /* ---- counters ---- */
  await query(
    `INSERT INTO counters (lab_id, name, value) VALUES
       ($1,'document_number',$2), ($1,'certificate_serial',$3), ($1,'invoice_number',0)
     ON CONFLICT (lab_id, name) DO NOTHING`,
    [lab.id,
      Number(process.env.SEED_DOCUMENT_NUMBER || 1000000),
      Number(process.env.SEED_CERTIFICATE_SERIAL || 0)],
  );
  log('✓ counters ready');

  /* ---- lookups + comment templates ---- */
  await tx(async (client) => {
    for (const [kind, values] of Object.entries(LOOKUPS)) {
      let i = 0;
      for (const value of values) {
        i += 1;
        await client.query(
          `INSERT INTO lookup_values (lab_id, kind, value, sort_order) VALUES ($1,$2,$3,$4)
           ON CONFLICT (lab_id, kind, value) DO UPDATE SET sort_order = EXCLUDED.sort_order`,
          [lab.id, kind, value, i],
        );
      }
    }
    let n = 0;
    for (const text of COMMENTS) {
      n += 1;
      await client.query(
        `INSERT INTO comment_templates (lab_id, text, sort_order) VALUES ($1,$2,$3)
         ON CONFLICT (lab_id, text) DO UPDATE SET sort_order = EXCLUDED.sort_order`,
        [lab.id, text, n],
      );
    }
    for (const [rt, price] of [['JD', 600], ['GS', 800], ['LD', 700], ['RD', 400]]) {
      await client.query(
        'INSERT INTO price_list (lab_id, report_type, price) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [lab.id, rt, price],
      );
    }
  });
  log('✓ lookup lists, comment templates and price list seeded');

  /* ---- backfill any customer missing its code ---- */
  const missing = await query(
    'UPDATE customers SET code = $1 || id || $2 WHERE lab_id = $3 AND code IS NULL RETURNING id',
    [lab.lab_code, 'USR', lab.id],
  );
  if (missing.rowCount) log(`✓ backfilled ${missing.rowCount} customer code(s)`);

  return { lab, admin };
}

if (require.main === module) {
  migrate()
    .then(async () => {
      const { rows } = await query(
        `SELECT table_name FROM information_schema.tables
          WHERE table_schema = 'public' ORDER BY table_name`,
      );
      console.log(`\nTables in the Neon database (${rows.length}):`);
      console.log(rows.map((r) => `  - ${r.table_name}`).join('\n'));
      await pool.end();
      console.log('\nDone.');
    })
    .catch(async (err) => {
      console.error('\nMigration failed:', err.message);
      await pool.end().catch(() => {});
      process.exit(1);
    });
}

module.exports = { migrate, LOOKUPS, COMMENTS, LAB };
