/* Shared UI helpers: theme toggle (with circular reveal), toasts, fetch wrapper. */
(function () {
  'use strict';
  var root = document.documentElement;

  function setTheme(t) {
    root.setAttribute('data-theme', t);
    try { localStorage.setItem('sj-theme', t); } catch (e) {}
    document.querySelectorAll('[data-theme-toggle]').forEach(function (b) {
      b.setAttribute('aria-pressed', String(t === 'dark'));
      b.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
    });
  }

  function toggleTheme(ev) {
    var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!document.startViewTransition || reduce) { setTheme(next); return; }
    var x = ev && ev.clientX ? ev.clientX : innerWidth - 40;
    var y = ev && ev.clientY ? ev.clientY : 40;
    var r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    var vt = document.startViewTransition(function () { setTheme(next); });
    vt.ready.then(function () {
      root.animate(
        { clipPath: ['circle(0px at ' + x + 'px ' + y + 'px)', 'circle(' + r + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)', pseudoElement: '::view-transition-new(root)' }
      );
    }).catch(function () {});
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-theme-toggle]');
    if (b) toggleTheme(e);
  });
  document.addEventListener('DOMContentLoaded', function () { setTheme(root.getAttribute('data-theme') || 'light'); });

  var ICONS = {
    success: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
    error: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/></svg>',
    info: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>',
    key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="m10.8 12.2 8.7-8.7M17 6l2 2M14.5 8.5l2 2"/></svg>'
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(message, type, opts) {
    type = type || 'info'; opts = opts || {};
    var host = document.getElementById('toasts');
    if (!host) { host = document.createElement('div'); host.id = 'toasts'; host.className = 'toasts'; document.body.appendChild(host); }
    var el = document.createElement('div');
    el.className = 'toast toast-' + type;
    el.setAttribute('role', type === 'error' ? 'alert' : 'status');
    el.innerHTML = '<span class="toast-icon">' + (ICONS[opts.icon || type] || ICONS.info) + '</span>' +
      '<div class="toast-body">' + (opts.title ? '<strong>' + esc(opts.title) + '</strong>' : '') + '<span>' + (opts.html ? message : esc(message)) + '</span></div>' +
      (opts.action ? '<button class="toast-action" type="button">' + esc(opts.action.label) + '</button>' : '') +
      '<button class="toast-close" type="button" aria-label="Dismiss">&times;</button>';
    host.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('show'); });
    function close() { el.classList.remove('show'); el.classList.add('hide'); setTimeout(function () { el.remove(); }, 300); }
    el.querySelector('.toast-close').onclick = close;
    if (opts.action) el.querySelector('.toast-action').onclick = function () { opts.action.onClick(); close(); };
    setTimeout(close, opts.duration || (type === 'error' ? 6000 : 4500));
    return close;
  }

  async function api(url, body, method) {
    var res = await fetch(url, {
      method: method || (body ? 'POST' : 'GET'),
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin'
    });
    var data = {};
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      var err = new Error(data.error || 'Something went wrong. Please try again.');
      err.status = res.status; err.data = data;
      throw err;
    }
    return data;
  }

  function setLoading(btn, on) {
    if (!btn) return;
    btn.classList.toggle('loading', !!on);
    btn.disabled = !!on;
    btn.setAttribute('aria-busy', String(!!on));
  }

  function shake(el) {
    if (!el) return;
    el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
  }

  window.SJ = { toast: toast, api: api, setTheme: setTheme, setLoading: setLoading, shake: shake, esc: esc };
})();
