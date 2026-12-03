/* Certificate lab, mounted inside the Sairam Jewelers dashboard shell.
   Page modules still register with LAB.page(path, renderFn); the dashboard's
   hash router decides which one is showing. */
(function () {
  'use strict';

  var esc = window.SJ.esc;
  var routes = [];
  var state = { me: null, lab: null };

  /* ------------------------------------------------------------- helpers */
  function el(id) { return document.getElementById(id); }

  /* Each lab screen owns one <div class="lab-mount"> inside the dashboard. */
  var current = null;
  function view() {
    return document.querySelector('.lab-mount[data-lab="' + (current || 'lab') + '"]');
  }

  function h(html) { var t = document.createElement('template'); t.innerHTML = html.trim(); return t.content; }

  function money(n) { return Number(n || 0).toFixed(2); }

  /* Postgres numeric(12,3) comes back as "50.420" - show it as it was typed. */
  function num(v) {
    if (v === null || v === undefined || v === '') return '';
    var s = String(v);
    return /^-?\d+\.\d+$/.test(s) ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  }

  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    var p = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric'
    }).formatToParts(d).reduce(function (a, x) { a[x.type] = x.value; return a; }, {});
    return p.day + '-' + p.month + '-' + p.year;
  }

  function fmtDateTime(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    var t = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false
    }).format(d);
    return fmtDate(iso) + ', ' + t;
  }

  function todayIso() {
    var p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    return p; // YYYY-MM-DD
  }

  function initials(name) {
    return String(name || '?').trim().split(/\s+/).slice(0, 2).map(function (w) { return w[0]; }).join('').toUpperCase();
  }

  function qs(obj) {
    var p = new URLSearchParams();
    Object.keys(obj || {}).forEach(function (k) {
      var v = obj[k];
      if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return;
      p.set(k, Array.isArray(v) ? v.join(',') : v);
    });
    var s = p.toString();
    return s ? '?' + s : '';
  }

  function statusPill(status) {
    return status === 'finished'
      ? '<span class="pill pill-green"><i class="dot"></i>Finished</span>'
      : '<span class="pill pill-gold"><i class="dot"></i>Not finished</span>';
  }

  var TYPE_LABEL = { JD: 'Jewellery', GS: 'Gem', LD: 'Diamond', RD: 'Rudraksh' };

  function empty(title, note, action) {
    return '<div class="rc-empty">'
      + '<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M10 3 8 9l4 12 4-12-2-6"/></svg>'
      + '<strong>' + esc(title) + '</strong><p>' + esc(note || '') + '</p>'
      + (action || '') + '</div>';
  }

  function loading(label) {
    return '<div class="lab-loading"><span class="spin"></span> ' + esc(label || 'Loading…') + '</div>';
  }

  /* The dashboard owns the topbar heading; a screen only names the tab. */
  function setTitle(title) {
    document.title = title + ' · Sairam Jewelers';
  }

  /* --------------------------------------------------------------- modal */
  function modal(opts) {
    var host = el('modal');
    host.innerHTML = '<div class="modal-scrim" data-close></div>'
      + '<div class="modal-card ' + (opts.size || '') + '" role="dialog" aria-modal="true">'
      + '<div class="modal-head"><div><h3>' + esc(opts.title) + '</h3>'
      + (opts.sub ? '<p class="sub">' + esc(opts.sub) + '</p>' : '') + '</div>'
      + '<button class="modal-close" type="button" data-close aria-label="Close">'
      + '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>'
      + '<div class="modal-body">' + opts.body + '</div>'
      + (opts.foot ? '<div class="modal-foot">' + opts.foot + '</div>' : '')
      + '</div>';
    host.hidden = false;
    document.body.style.overflow = 'hidden';
    host.querySelectorAll('[data-close]').forEach(function (b) { b.onclick = closeModal; });
    document.addEventListener('keydown', escClose);
    var focusable = host.querySelector('input, select, textarea, button:not([data-close])');
    if (focusable) setTimeout(function () { focusable.focus(); }, 60);
    if (opts.onOpen) opts.onOpen(host);
    return host;
  }

  function escClose(e) { if (e.key === 'Escape') closeModal(); }

  function closeModal() {
    var host = el('modal');
    host.hidden = true;
    host.innerHTML = '';
    document.body.style.overflow = '';
    document.removeEventListener('keydown', escClose);
  }

  function confirmModal(title, message, confirmLabel, danger) {
    return new Promise(function (resolve) {
      modal({
        title: title,
        body: '<p style="margin:0;color:var(--muted)">' + esc(message) + '</p>',
        foot: '<button class="btn-mini" type="button" data-no>Cancel</button>'
          + '<button class="btn-mini ' + (danger ? 'danger' : 'gold') + '" type="button" data-yes>'
          + esc(confirmLabel || 'Confirm') + '</button>',
        onOpen: function (host) {
          host.querySelector('[data-no]').onclick = function () { closeModal(); resolve(false); };
          host.querySelector('[data-yes]').onclick = function () { closeModal(); resolve(true); };
        }
      });
    });
  }

  /* ------------------------------------------------------------ combobox */
  /* Turns <input data-combo> into a filtering dropdown over a list of values. */
  function combo(input, values) {
    if (!input) return;
    var pop = document.createElement('div');
    pop.className = 'combo-pop';
    pop.hidden = true;
    input.parentNode.classList.add('combo');
    input.parentNode.appendChild(pop);

    function render() {
      var q = input.value.trim().toLowerCase();
      var hits = (values || []).filter(function (v) { return !q || String(v).toLowerCase().indexOf(q) > -1; }).slice(0, 40);
      if (!hits.length) { pop.hidden = true; return; }
      pop.innerHTML = hits.map(function (v) { return '<button type="button">' + esc(v) + '</button>'; }).join('');
      pop.hidden = false;
      pop.querySelectorAll('button').forEach(function (b) {
        b.onmousedown = function (e) {
          e.preventDefault();
          input.value = b.textContent;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          pop.hidden = true;
        };
      });
    }
    input.addEventListener('focus', render);
    input.addEventListener('input', render);
    input.addEventListener('blur', function () { setTimeout(function () { pop.hidden = true; }, 120); });
  }

  var ready = null;

  /* -------------------------------------------------------------- router */
  function page(pattern, render) { routes.push({ pattern: pattern, render: render }); }

  function match(path) {
    for (var i = 0; i < routes.length; i++) {
      var r = routes[i];
      if (typeof r.pattern === 'string') {
        if (r.pattern === path) return { route: r, params: {} };
      } else {
        var m = path.match(r.pattern);
        if (m) return { route: r, params: m.slice(1) };
      }
    }
    return null;
  }

  /* Dashboard view name <-> lab path. A path with a tail (/finish/326) keeps
     the tail in the hash: #certs/finish/326. */
  var VIEW_PATH = {
    lab: '/lab', certs: '/all', intake: '/receipts', clients: '/dumpusers',
    verify: '/verify', scan: '/scan', estimator: '/tools', reports: '/reports',
    billing: '/billing', administration: '/administration'
  };
  var PATH_VIEW = {};
  Object.keys(VIEW_PATH).forEach(function (v) { PATH_VIEW[VIEW_PATH[v]] = v; });

  function hashFor(url) {
    var u = new URL(url, location.origin);
    var path = u.pathname.replace(/\/+$/, '') || '/lab';
    var v = PATH_VIEW[path];
    if (!v) {                      /* a deep path such as /finish/326 */
      v = 'certs/' + path.replace(/^\//, '');
    }
    return '#' + v + (u.search || '');
  }

  /* Called by the dashboard router: name is the view, tail the extra segments. */
  async function activate(name, tail, search) {
    var path = tail ? '/' + tail : (VIEW_PATH[name] || '/lab');
    current = name;
    var host = view();
    if (!host) return;
    var found = match(path);
    closeModal();
    if (!found) {
      host.innerHTML = empty('Page not found', 'That screen does not exist in the certificate system.');
      return;
    }
    host.innerHTML = loading();
    try {
      await ready;                 /* screens read LAB.state.me and .lab */
      await found.route.render(host, found.params, new URLSearchParams(search || ''));
    } catch (err) {
      if (err && err.status === 401) { location.href = '/'; return; }
      host.innerHTML = empty('Could not load this page', err.message || 'Please try again.');
      SJ.toast(err.message || 'Something went wrong.', 'error');
    }
  }

  /* Lab screens link with <a data-link href="/all?customer=5">. */
  function navigate(url) {
    location.hash = hashFor(url);
  }

  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[data-link]');
    if (a && a.getAttribute('href') && !a.target) {
      e.preventDefault();
      navigate(a.getAttribute('href'));
    }
  });

  /* --------------------------------------------------------------- state */
  ready = (async function () {
    try {
      var me = await SJ.api('/api/me');
      state.me = me.user;
      state.lab = me.lab;
      var admin = el('navAdmin');
      if (admin && state.me.role !== 'admin') admin.hidden = true;
      refreshCounts();
    } catch (err) { /* the lab session is separate; screens report their own 401 */ }
  })();

  /* Sidebar badges. Best effort: a failure here must never break a page. */
  async function refreshCounts() {
    function put(id, v) { var n = el(id); if (n) n.textContent = v || ''; }
    try {
      var d = await SJ.api('/api/dashboard');
      put('navCerts', d.certificates_all);
      put('navClients', d.customers);
    } catch (err) { /* ignore */ }
    try {
      var docs = await SJ.api('/api/documents?status=active&page_size=1');
      put('navDocs', docs.total);
    } catch (err) { /* ignore */ }
  }

  window.LAB = {
    page: page, navigate: navigate, activate: activate, ready: ready, state: state,
    esc: esc, h: h, el: el, view: view, qs: qs, money: money, num: num,
    fmtDate: fmtDate, fmtDateTime: fmtDateTime, todayIso: todayIso, initials: initials,
    statusPill: statusPill, TYPE_LABEL: TYPE_LABEL, empty: empty, loading: loading,
    setTitle: setTitle, modal: modal, closeModal: closeModal, confirm: confirmModal,
    combo: combo, refreshCounts: refreshCounts, VIEW_PATH: VIEW_PATH
  };
})();
