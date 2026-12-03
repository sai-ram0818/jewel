'use strict';
/* The lab screens live inside the Sairam Jewelers dashboard now. These paths
   stay valid — old links, bookmarks and printed QR codes — but they redirect
   into the one app at /dashboard#<view>. */

const express = require('express');

const router = express.Router();

/* lab path -> dashboard view (public/js/lab/app.js keeps the same map). */
const VIEW_OF = {
  '/lab': 'lab',
  '/all': 'certs',
  '/receipts': 'intake',
  '/dumpusers': 'clients',
  '/verify': 'verify',
  '/scan': 'scan',
  '/tools': 'estimator',
  '/reports': 'reports',
  '/billing': 'billing',
  '/administration': 'administration',
  '/photos': 'photos',
  '/account': 'overview',
};

function target(view, query) {
  const qs = new URLSearchParams(query || {}).toString();
  return `/dashboard#${view}${qs ? `?${qs}` : ''}`;
}

Object.keys(VIEW_OF).forEach((p) => {
  router.get(p, (req, res) => res.redirect(target(VIEW_OF[p], req.query)));
});

/* Deep links keep their tail: /finish/326 -> /dashboard#certs/finish/326 */
router.get('/finish/:id', (req, res) => res.redirect(target(`certs/finish/${req.params.id}`, req.query)));
router.get('/certificates/:id', (req, res) => res.redirect(target(`certs/certificates/${req.params.id}`, req.query)));
router.get('/lab/login', (req, res) => res.redirect('/'));

module.exports = router;
