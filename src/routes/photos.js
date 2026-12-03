'use strict';
/* Photo inbox and editing (§10 "Upload photos", §6.6 Crop / Enhance). */

const express = require('express');
const multer = require('multer');
const { query, one, all } = require('../db');
const { ah, badRequest, notFound, str } = require('../lib/http');
const { requireAuth, audit } = require('../auth');
const photos = require('../services/photos');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: photos.MAX_BYTES, files: 25 } });

const view = (p) => ({
  id: p.id,
  certificate_id: p.certificate_id,
  url: photos.publicUrl(p.storage_key),
  thumb: photos.publicUrl(p.thumb_key),
  width: p.width,
  height: p.height,
  bytes: p.bytes,
  original_name: p.original_name,
  created_at: p.created_at,
});

router.use(requireAuth);

/* Multi-file upload into the inbox. Filenames containing a cert_no or serial attach themselves. */
router.post('/photos/inbox', upload.array('photos', 25), ah(async (req, res) => {
  const files = req.files || [];
  if (!files.length) throw badRequest('No images received');

  const out = [];
  for (const f of files) {
    if (!photos.ACCEPTED.test(f.mimetype || '')) continue;
    const photo = await photos.storeImage(f.buffer, {
      labId: req.lab_id, userId: req.user.id, source: 'inbox', originalName: f.originalname,
    });

    /* auto-match on filename */
    const name = String(f.originalname || '');
    const match = await one(
      `SELECT id FROM certificates
        WHERE lab_id = $1 AND deleted_at IS NULL
          AND ($2 ILIKE '%' || cert_no || '%' OR $2 ILIKE '%' || long_code || '%')
        LIMIT 1`,
      [req.lab_id, name],
    );
    if (match) {
      await query('UPDATE photos SET certificate_id = $1 WHERE id = $2', [match.id, photo.id]);
      await query(
        'UPDATE certificates SET primary_photo_id = COALESCE(primary_photo_id, $1), pdf_cache_key = NULL WHERE id = $2',
        [photo.id, match.id],
      );
      photo.certificate_id = match.id;
    }
    out.push(view(photo));
  }
  await audit(req, 'photo', out.map((p) => p.id).join(','), 'inbox_upload', { count: out.length });
  res.status(201).json({ items: out, total: out.length });
}));

router.get('/photos/inbox', ah(async (req, res) => {
  const unassigned = str(req.query.unassigned) !== '0';
  const items = await all(
    `SELECT * FROM photos
      WHERE lab_id = $1 AND deleted_at IS NULL ${unassigned ? 'AND certificate_id IS NULL' : ''}
      ORDER BY id DESC LIMIT 200`,
    [req.lab_id],
  );
  res.json({ items: items.map(view), total: items.length });
}));

router.post('/photos/:id/crop', ah(async (req, res) => {
  const photo = await photos.getPhoto(req.lab_id, req.params.id);
  if (!photo) throw notFound('Photo not found');
  const variant = await photos.cropVariant(photo, {
    x: Number(req.body.x) || 0,
    y: Number(req.body.y) || 0,
    w: Number(req.body.w) || 0,
    h: Number(req.body.h) || 0,
    rotate: Number(req.body.rotate) || 0,
  }, { labId: req.lab_id, userId: req.user.id });

  if (photo.certificate_id) {
    await query('UPDATE photos SET certificate_id = $1 WHERE id = $2', [photo.certificate_id, variant.id]);
    await query('UPDATE certificates SET primary_photo_id = $1, pdf_cache_key = NULL, updated_at = now() WHERE id = $2',
      [variant.id, photo.certificate_id]);
    variant.certificate_id = photo.certificate_id;
  }
  await audit(req, 'photo', photo.id, 'crop', { variant: variant.id });
  res.json({ photo: view(variant) });
}));

router.post('/photos/:id/enhance', ah(async (req, res) => {
  const photo = await photos.getPhoto(req.lab_id, req.params.id);
  if (!photo) throw notFound('Photo not found');
  const variant = await photos.enhanceVariant(photo, { whiten: !!req.body.whiten },
    { labId: req.lab_id, userId: req.user.id });

  if (photo.certificate_id) {
    await query('UPDATE photos SET certificate_id = $1 WHERE id = $2', [photo.certificate_id, variant.id]);
    await query('UPDATE certificates SET primary_photo_id = $1, pdf_cache_key = NULL, updated_at = now() WHERE id = $2',
      [variant.id, photo.certificate_id]);
    variant.certificate_id = photo.certificate_id;
  }
  await audit(req, 'photo', photo.id, 'enhance', { variant: variant.id });
  res.json({ photo: view(variant) });
}));

router.delete('/photos/:id', ah(async (req, res) => {
  const photo = await photos.getPhoto(req.lab_id, req.params.id);
  if (!photo) throw notFound('Photo not found');
  await query('UPDATE photos SET deleted_at = now() WHERE id = $1', [photo.id]);
  await query('UPDATE certificates SET primary_photo_id = NULL WHERE primary_photo_id = $1', [photo.id]);
  await audit(req, 'photo', photo.id, 'delete');
  res.json({ ok: true });
}));

module.exports = router;
