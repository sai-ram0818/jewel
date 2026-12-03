'use strict';
/* Photo storage on local disk (no S3). Every upload is re-encoded with sharp,
   which also drops EXIF (and therefore GPS) data. Two derivatives are kept:
   a ~1600px display copy (the stored file) and a ~400px thumbnail. */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const { UPLOAD_DIR } = require('../env');
const { query, one } = require('../db');
const { badRequest } = require('../lib/http');

const DISPLAY_MAX = 1600;
const THUMB_MAX = 400;
const MAX_BYTES = 15 * 1024 * 1024;
const ACCEPTED = /^image\/(jpeg|jpg|png|webp|heic|heif|avif)$/i;

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const keyPath = (key) => path.join(UPLOAD_DIR, key);
const publicUrl = (key) => (key ? `/lab-uploads/${key}` : null);

/** Write buffer as a display copy + thumbnail, return the DB row fields. */
async function storeImage(buffer, { labId, userId, source = 'upload', originalName = null, variantOf = null }) {
  if (!buffer || !buffer.length) throw badRequest('Empty file');
  if (buffer.length > MAX_BYTES) throw badRequest('Image is larger than 15 MB');

  let meta;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw badRequest('That file is not a readable image');
  }

  const id = crypto.randomBytes(12).toString('hex');
  const key = `${id}.jpg`;
  const thumbKey = `${id}_t.jpg`;

  const display = await sharp(buffer, { failOn: 'none' })
    .rotate()                                   // apply EXIF orientation, then drop EXIF
    .resize({ width: DISPLAY_MAX, height: DISPLAY_MAX, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88, chromaSubsampling: '4:4:4' })
    .toBuffer({ resolveWithObject: true });

  const thumb = await sharp(buffer, { failOn: 'none' })
    .rotate()
    .resize({ width: THUMB_MAX, height: THUMB_MAX, fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 })
    .toBuffer();

  fs.writeFileSync(keyPath(key), display.data);
  fs.writeFileSync(keyPath(thumbKey), thumb);

  const { rows } = await query(
    `INSERT INTO photos (lab_id, storage_key, thumb_key, mime, width, height, bytes, source, variant_of, original_name, created_by)
     VALUES ($1,$2,$3,'image/jpeg',$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
    [labId, key, thumbKey, display.info.width, display.info.height, display.data.length,
      source, variantOf, originalName, userId || null],
  );
  return rows[0];
}

const readPhoto = (key) => {
  const p = keyPath(key);
  return fs.existsSync(p) ? fs.readFileSync(p) : null;
};

/** Crop / rotate an existing photo into a new variant (the original is kept). */
async function cropVariant(photo, { x, y, w, h, rotate = 0 }, ctx) {
  const src = readPhoto(photo.storage_key);
  if (!src) throw badRequest('Original image file is missing');
  let img = sharp(src);
  if (w > 0 && h > 0) {
    img = img.extract({
      left: Math.max(0, Math.round(x)), top: Math.max(0, Math.round(y)),
      width: Math.round(w), height: Math.round(h),
    });
  }
  if (rotate) img = img.rotate(Number(rotate));
  const out = await img.jpeg({ quality: 92 }).toBuffer();
  return storeImage(out, { ...ctx, variantOf: photo.id, source: photo.source });
}

/** Auto white-balance / contrast / sharpen, optionally whitening the background. */
async function enhanceVariant(photo, { whiten = false } = {}, ctx) {
  const src = readPhoto(photo.storage_key);
  if (!src) throw badRequest('Original image file is missing');
  let img = sharp(src).normalise().modulate({ saturation: 1.05 }).sharpen();
  if (whiten) img = img.linear(1.12, -10);
  const out = await img.jpeg({ quality: 92 }).toBuffer();
  return storeImage(out, { ...ctx, variantOf: photo.id, source: photo.source });
}

const getPhoto = (labId, id) => one('SELECT * FROM photos WHERE id = $1 AND lab_id = $2 AND deleted_at IS NULL', [id, labId]);

module.exports = {
  storeImage, readPhoto, cropVariant, enhanceVariant, getPhoto,
  publicUrl, keyPath, UPLOAD_DIR, MAX_BYTES, ACCEPTED,
};
