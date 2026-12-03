'use strict';
/* HTML entry points for the lab app. Every in-app path serves the same shell;
   the client router in public/js/lab/app.js decides what to render. */

const express = require('express');
const path = require('path');

const router = express.Router();
const VIEWS = path.join(__dirname, '..', '..', 'views');

/* Paths owned by the lab app. /dashboard and / stay with the older store pages. */
const APP_PATHS = [
  '/lab',
  '/all',
  '/dumpusers',
  '/receipts',
  '/verify',
  '/photos',
  '/scan',
  '/tools',
  '/reports',
  '/billing',
  '/account',
  '/administration',
  '/finish/:id',
  '/certificates/:id',
];

router.get('/lab/login', (req, res) => {
  if (req.user) return res.redirect('/lab');
  return res.sendFile(path.join(VIEWS, 'lab-login.html'));
});

router.get(APP_PATHS, (req, res) => {
  if (!req.user) return res.redirect(`/lab/login?next=${encodeURIComponent(req.originalUrl)}`);
  return res.sendFile(path.join(VIEWS, 'lab.html'));
});

module.exports = router;
