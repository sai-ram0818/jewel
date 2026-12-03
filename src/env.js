'use strict';
/* Loads .env once, without overriding real environment variables. */
const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', '.env');
if (fs.existsSync(ENV_PATH)) {
  for (const raw of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = val;
  }
}

const DATABASE_URL = process.env.DATABASE_URL || process.env.NEONDB_URL || process.env.NEON_DATABASE_URL || '';

module.exports = {
  DATABASE_URL,
  PORT: Number(process.env.PORT || 3000),
  TZ_IST: 'Asia/Kolkata',
  PUBLIC_BASE_URL: process.env.PUBLIC_BASE_URL || `http://localhost:${process.env.PORT || 3000}`,
  UPLOAD_DIR: process.env.UPLOAD_DIR || path.join(__dirname, '..', 'data', 'lab-uploads'),
  SESSION_DAYS: 7,
};
