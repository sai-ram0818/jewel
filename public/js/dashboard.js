/* Admin dashboard. This console has one role: store administrator. */
(function () {
  'use strict';
  const { api, toast, esc } = window.SJ;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const num = new Intl.NumberFormat('en-IN');
  const fmtCompactINR = (v) => {
    if (v >= 1e7) return '₹' + (v / 1e7).toFixed(2) + ' Cr';
    if (v >= 1e5) return '₹' + (v / 1e5).toFixed(2) + ' L';
    return inr.format(v || 0);
  };
  const fmtPhone = (p) => (/^\+91\d{10}$/.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p || '-');
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
  const fmtDay = (d) => (d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '-');
  const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '-');
  function ago(iso) {
    if (!iso) return 'never';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    if (s < 86400 * 7) return Math.round(s / 86400) + ' d ago';
    return fmtDate(iso);
  }
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const initials = (name) => String(name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

  const ICON = {
    users: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>',
    doc: '<svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
    gem: '<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 4.4 3.4 8.3 8 9 4.6-.7 8-4.6 8-9V6z"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    photo: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.8"/><path d="m21 15-5-5L5 21"/></svg>',
    store: '<svg viewBox="0 0 24 24"><path d="M3 9h18l-1.5 10.5a2 2 0 0 1-2 1.5H6.5a2 2 0 0 1-2-1.5z"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/></svg>',
  };
  const ART = {
    Necklaces: { a1: '#1c6b5c', a2: '#0b2620', svg: '<svg viewBox="0 0 100 100"><path d="M18 20c0 30 14 48 32 48s32-18 32-48"/><path d="M26 22c2 24 12 38 24 38s22-14 24-38"/><circle cx="50" cy="74" r="7"/><path d="M50 81v6"/><circle cx="36" cy="58" r="2.5"/><circle cx="64" cy="58" r="2.5"/><circle cx="27" cy="44" r="2.5"/><circle cx="73" cy="44" r="2.5"/></svg>' },
    Rings: { a1: '#6b3a5c', a2: '#22101d', svg: '<svg viewBox="0 0 100 100"><circle cx="50" cy="62" r="24"/><circle cx="50" cy="62" r="18"/><path d="M40 30h20l6 8-16 14-16-14z"/><path d="M34 38h32M44 30l-4 8 10 14 10-14-4-8"/></svg>' },
    Earrings: { a1: '#7a5a1c', a2: '#2a1d08', svg: '<svg viewBox="0 0 100 100"><path d="M34 14a6 6 0 1 1 0 12"/><path d="M34 26v8"/><path d="M20 52a14 14 0 0 1 28 0z"/><path d="M20 52l3 10M27 52l1 12M34 52v13M41 52l-1 12M48 52l-3 10"/><path d="M66 14a6 6 0 1 1 0 12"/><path d="M66 26v8"/><path d="M52 52a14 14 0 0 1 28 0z"/><path d="M52 52l3 10M59 52l1 12M66 52v13M73 52l-1 12M80 52l-3 10"/><circle cx="34" cy="40" r="4"/><circle cx="66" cy="40" r="4"/></svg>' },
    Bangles: { a1: '#1c3f6b', a2: '#0a1526', svg: '<svg viewBox="0 0 100 100"><ellipse cx="42" cy="50" rx="26" ry="26"/><ellipse cx="42" cy="50" rx="20" ry="20"/><ellipse cx="60" cy="50" rx="26" ry="26"/><ellipse cx="60" cy="50" rx="20" ry="20"/><circle cx="42" cy="24" r="2"/><circle cx="60" cy="76" r="2"/></svg>' },
  };

  let data = null;
  let currentCat = 'All';

  /* ------------------------------------------------------- load */
  async function load() {
    try {
      data = await api('/api/store/dashboard');
    } catch (err) {
      if (err.status === 401) { window.location.href = '/'; return; }
      toast(err.message, 'error', { title: 'Could not load dashboard' });
      return;
    }
    render();
  }

  function render() {
    const me = data.me;
    const s = data.stats;
    document.body.dataset.role = 'admin';
    window.SJReceptionMe = me;

    $('#userName').textContent = me.name;
    $('#userRole').textContent = 'Administrator';
    $('#avatar').textContent = initials(me.name);
    $('#menuHead').innerHTML = `<strong>${esc(me.name)}</strong>${esc(me.email)}`;
    $('#sideRate').textContent = inr.format(data.goldRates['22K'] || 0);

    $('#navReception').textContent = s.pending || '';
    $('#navCustomers').textContent = s.customers || '';
    $('#navPhotos').textContent = s.photos || '';
    $('#navShowcase').textContent = s.showcaseLive || '';

    $('#heroDate').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const first = me.name.split(/\s+/)[0] === 'Store' ? me.name.split(/\s+/)[1] : me.name.split(/\s+/)[0];
    $('#heroTitle').innerHTML = `${greet}, <em>${esc(first)}</em>`;
    $('#heroSub').textContent = s.pending
      ? `${num.format(s.pending)} document${s.pending === 1 ? '' : 's'} still with the store${s.overdue ? `, ${num.format(s.overdue)} past the promised date` : ''}. ${num.format(s.docsToday)} opened today.`
      : `Nothing pending at the counter. ${num.format(s.docsToday)} document${s.docsToday === 1 ? '' : 's'} opened today.`;

    renderKpis();
    renderRates();
    renderSideCard();
    renderBottom();
    renderChips();
    renderProducts();
    renderCustomers();
    renderActivity();
    renderAdmins();
    setView(location.hash.slice(1) || 'overview', false);
  }

  /* ------------------------------------------------------- KPIs */
  function kpi({ label, value, foot, icon, em, meter, warn }) {
    return `<div class="kpi">
      <div class="kpi-top"><span class="kpi-label">${label}</span><span class="kpi-icon ${em ? 'em' : ''}">${icon}</span></div>
      <div class="kpi-value">${value}</div>
      ${meter != null ? `<div class="meter ${warn ? 'warn' : ''}"><span style="width:0" data-w="${Math.min(100, meter)}"></span></div>` : ''}
      <div class="kpi-foot">${foot}</div>
    </div>`;
  }
  function renderKpis() {
    const s = data.stats;
    const done = s.docsTotal ? (s.delivered / s.docsTotal) * 100 : 0;
    $('#kpis').innerHTML = [
      kpi({
        label: 'Pending at the counter', value: num.format(s.pending), icon: ICON.clock, em: true,
        foot: s.overdue ? `<span class="pill pill-red">${num.format(s.overdue)} overdue</span>` : '<span class="pill pill-green">All on schedule</span>',
      }),
      kpi({
        label: 'Value held', value: fmtCompactINR(s.pendingValue), icon: ICON.gem,
        foot: 'Across every pending document',
      }),
      kpi({
        label: 'Delivered', value: `${num.format(s.delivered)}<small> / ${num.format(s.docsTotal)}</small>`, icon: ICON.check,
        meter: done, warn: done < 40, foot: `${num.format(s.docsToday)} document${s.docsToday === 1 ? '' : 's'} opened today`,
      }),
      kpi({
        label: 'Customers', value: num.format(s.customers), icon: ICON.users, em: true,
        foot: s.newCustomersToday ? `<span class="pill pill-green">+${s.newCustomersToday} today</span>` : 'No new customers today',
      }),
    ].join('');
    requestAnimationFrame(() => setTimeout(() => $$('.meter > span').forEach((x) => { x.style.width = x.dataset.w + '%'; }), 50));
  }

  /* ------------------------------------------------------ rates */
  function renderRates() {
    const r = data.goldRates;
    const items = [['24K', 'Gold 24K', '#E8C46A'], ['22K', 'Gold 22K', '#D4A944'], ['18K', 'Gold 18K', '#B07D1F'], ['Silver', 'Silver', '#A8B0B8']]
      .filter(([k]) => r[k] != null);
    $('#rates').innerHTML = items.map(([k, label, c]) => `
      <div class="rate" style="--c:${c}">
        <div class="rate-k"><i></i>${label}</div>
        <div class="rate-v">${inr.format(r[k])}</div>
        <div class="rate-u">per gram</div>
      </div>`).join('');
    if (!$('#ratesCard .rates-note')) {
      $('#ratesCard .rates').insertAdjacentHTML('afterend', `<p class="rates-note">${esc(r.note || 'Demo rates.')}</p>`);
    }
  }

  /* -------------------------------------------- right side card */
  function renderSideCard() {
    const days = data.stats.last7;
    const max = Math.max(1, ...days.map((d) => d.docs));
    const todayKey = days[days.length - 1].day;
    $('#sideCard').innerHTML = `
      <div class="card-head"><h3>Documents, last 7 days</h3><span class="muted">${num.format(days.reduce((a, d) => a + d.docs, 0))} total</span></div>
      <div class="bars">${days.map((d, i) => {
        const h = d.docs ? Math.max(8, (d.docs / max) * 100) : 4;
        const label = new Date(d.day + 'T00:00').toLocaleDateString('en-IN', { weekday: 'short' });
        return `<div class="bar ${d.day === todayKey ? 'today' : ''}" title="${d.docs} on ${d.day}">
          <div class="bar-track"><div class="bar-fill ${d.docs ? '' : 'zero'}" style="height:${h}%;animation-delay:${i * 60}ms">${d.docs ? `<span>${d.docs}</span>` : ''}</div></div>
          <small>${d.day === todayKey ? 'Today' : label}</small></div>`;
      }).join('')}</div>`;
  }

  /* ------------------------------------------- overview bottom */
  const DOC_LABEL = { receipt: 'Receipt', invoice: 'Invoice', estimate: 'Estimate', repair: 'Repair', order: 'Order' };
  function statusPill(d) {
    if (d.status === 'delivered') return '<span class="pill pill-green"><span class="dot"></span>Delivered</span>';
    const late = d.delivery_date && d.delivery_date < new Date().toISOString().slice(0, 10);
    return late ? '<span class="pill pill-red"><span class="dot"></span>Overdue</span>' : '<span class="pill pill-gold"><span class="dot"></span>Pending</span>';
  }
  function renderBottom() {
    const docs = data.recentDocs;
    $('#overviewBottom').innerHTML = `
      <div class="card-head"><h3>Latest documents</h3><button class="link-btn" data-goto="reception">Open reception &rarr;</button></div>
      ${docs.length ? `<div class="table-wrap"><table class="table">
        <thead><tr><th>No.</th><th>Customer</th><th>Type</th><th>Status</th><th>Amount</th><th>Opened</th></tr></thead>
        <tbody>${docs.map((d) => `<tr>
          <td class="mono">#${esc(d.doc_no)}</td>
          <td>${esc(d.customer_name)}<span class="sub">${esc(fmtPhone(d.customer_phone))}</span></td>
          <td>${esc(DOC_LABEL[d.doc_type] || d.doc_type)}</td>
          <td>${statusPill(d)}</td>
          <td class="mono">${inr.format(d.total_amount || 0)}</td>
          <td>${esc(ago(d.created_at))}<span class="sub">${esc(d.delivery_date ? 'Due ' + fmtDay(d.delivery_date) : 'No date set')}</span></td>
        </tr>`).join('')}</tbody></table></div>`
      : emptyState('No documents yet', 'Open the reception desk to take in the first piece.')}`;
  }

  function emptyState(title, text) {
    return `<div class="empty">${ICON.gem}<strong>${esc(title)}</strong>${esc(text)}</div>`;
  }

  /* ------------------------------------------------- inventory */
  function renderChips() {
    const cats = ['All', ...new Set(data.products.map((p) => p.category))];
    $('#catChips').innerHTML = cats.map((c) => `<button class="chip" role="tab" type="button" aria-selected="${c === currentCat}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
  }
  function productCard(p, i = 0) {
    const art = ART[p.category] || ART.Necklaces;
    const low = p.stock <= 2;
    return `<article class="product" style="animation-delay:${i * 40}ms">
      <div class="p-art" style="--a1:${art.a1};--a2:${art.a2}">${art.svg}
        ${p.tag ? `<span class="p-tag">${esc(p.tag)}</span>` : ''}<span class="p-purity">${esc(p.purity)}</span></div>
      <div class="p-body">
        <div class="p-cat">${esc(p.category)}</div>
        <h4 class="p-name">${esc(p.name)}</h4>
        <div class="p-meta"><span class="p-price">${inr.format(p.price)}</span><span class="p-weight">${p.weight_g} g</span></div>
        <div class="p-stock ${low ? 'low' : ''}"><i></i>${low ? `Only ${p.stock} left` : `${p.stock} in stock`}</div>
      </div>
    </article>`;
  }
  function renderProducts() {
    const list = data.products.filter((p) => currentCat === 'All' || p.category === currentCat);
    $('#products').innerHTML = list.map(productCard).join('');
  }
  $('#catChips').addEventListener('click', (e) => {
    const b = e.target.closest('.chip');
    if (!b) return;
    currentCat = b.dataset.cat;
    $$('#catChips .chip').forEach((c) => c.setAttribute('aria-selected', String(c === b)));
    renderProducts();
  });

  /* ------------------------------------------------- customers */
  function renderCustomers(filter = '') {
    const all = data.customers;
    const q = filter.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const list = all.filter((c) => !q
      || (c.name && c.name.toLowerCase().includes(q))
      || (c.email && c.email.toLowerCase().includes(q))
      || (c.phone && qDigits && c.phone.replace(/\D/g, '').includes(qDigits)));

    const withDocs = all.filter((c) => c.doc_count > 0).length;
    const value = all.reduce((s, c) => s + (c.total_value || 0), 0);
    $('#cuKpis').innerHTML = [
      kpi({ label: 'Customers', value: num.format(all.length), icon: ICON.users, em: true, foot: `${num.format(withDocs)} with at least one document` }),
      kpi({ label: 'Added today', value: num.format(data.stats.newCustomersToday), icon: ICON.store, foot: 'New records created today' }),
      kpi({ label: 'Lifetime value', value: fmtCompactINR(value), icon: ICON.gem, foot: 'Total of every document raised' }),
    ].join('');

    $('#custCount').textContent = `· ${all.length}`;
    const t = $('#custTable');
    if (!all.length) {
      t.innerHTML = `<tbody><tr><td>${emptyState('No customers yet', 'Add one here or from the reception desk.')}</td></tr></tbody>`;
      return;
    }
    t.innerHTML = `<thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Documents</th><th>Value</th><th>Last document</th></tr></thead>
      <tbody>${list.map((c) => `<tr>
        <td><div class="who"><span class="avatar cust">${esc(initials(c.name))}</span><span>${esc(c.name)}${c.address ? `<span class="sub">${esc(c.address)}</span>` : ''}</span></div></td>
        <td class="mono">${esc(fmtPhone(c.phone))}</td>
        <td>${esc(c.email || '-')}</td>
        <td class="mono">${num.format(c.doc_count)}</td>
        <td class="mono">${inr.format(c.total_value || 0)}</td>
        <td>${esc(c.last_doc_at ? ago(c.last_doc_at) : 'none yet')}<span class="sub">Added ${esc(fmtDate(c.created_at))}</span></td>
      </tr>`).join('') || `<tr><td colspan="6" class="empty">No customers match “${esc(filter)}”.</td></tr>`}</tbody>`;
  }
  $('#custSearch').addEventListener('input', (e) => renderCustomers(e.target.value));
  $('#cuNew').addEventListener('click', () => {
    if (window.SJReception) window.SJReception.newCustomer();
  });

  /* -------------------------------------------------- activity */
  const METHOD = { password: 'Email & password' };
  function renderActivity() {
    const t = $('#activityTable');
    if (!data.activity.length) {
      t.innerHTML = `<tbody><tr><td>${emptyState('No activity yet', 'Sign-in attempts will be listed here.')}</td></tr></tbody>`;
      return;
    }
    t.innerHTML = `<thead><tr><th>Status</th><th>Who</th><th>Method</th><th>When</th></tr></thead>
      <tbody>${data.activity.map((e) => `<tr>
        <td>${e.success ? '<span class="pill pill-green"><span class="dot"></span>Success</span>' : '<span class="pill pill-red"><span class="dot"></span>Failed</span>'}</td>
        <td><span class="mono">${esc(e.identifier)}</span>${e.detail ? `<span class="sub">${esc(e.detail)}</span>` : ''}</td>
        <td>${esc(METHOD[e.method] || e.method)}</td>
        <td>${esc(ago(e.created_at))}<span class="sub">${esc(fmtDateTime(e.created_at))}</span></td>
      </tr>`).join('')}</tbody>`;
  }
  function renderAdmins() {
    $('#adminCount').textContent = `${data.admins.length} authorised`;
    $('#adminList').innerHTML = data.admins.map((a) => `<li>
      <span class="avatar">${esc(initials(a.name))}</span>
      <span class="info"><strong>${esc(a.name)}</strong><small>${esc(a.email)}</small></span>
      ${a.email === data.me.email ? '<span class="pill pill-gold you">You</span>' : `<small title="Last sign-in">${esc(a.last_login_at ? ago(a.last_login_at) : 'never')}</small>`}
    </li>`).join('');
  }

  /* ---------------------------------------------------- routing */
  const TITLES = {
    overview: ['Overview', 'How the store looks right now'],
    reception: ['Reception', 'Digital reception book: documents, deliveries & customers'],
    photos: ['Upload photos', 'Shared photo library for the store'],
    showcase: ['Showcase CMS', 'Manage the ornaments shown at the counter'],
    customers: ['Customers', 'Every customer the store has a record for'],
    collection: ['Inventory', 'Hallmarked gold & certified diamonds in stock'],
    activity: ['Staff activity', 'Security log of every admin sign-in attempt'],
    lab: ['Lab overview', 'Certificates issued, in progress and due'],
    certs: ['Certificates', 'Every report the lab has issued'],
    intake: ['Lab intake', 'Documents, receipts and job sheets'],
    clients: ['Lab clients', 'Everyone who submits goods to the lab'],
    verify: ['Verify', 'Check a certificate number or long code'],
    scan: ['Scan', 'Open a certificate from its QR code'],
    estimator: ['Weight estimator', 'Diamond weight from its measurements'],
    reports: ['Reports', 'Issued certificates by day, type or staff'],
    billing: ['Billing', 'Price list and invoices'],
    administration: ['Administration', 'Users, lab settings, lists and the audit log'],
  };
  const LAB_VIEWS = ['lab', 'certs', 'intake', 'clients', 'verify', 'scan', 'estimator', 'reports', 'billing', 'administration'];
  function setView(route, push = true) {
    /* A route is view[/tail][?query] — e.g. certs/finish/326?from=all */
    const [pathPart, search = ''] = String(route || '').split('?');
    const [name_, ...rest] = pathPart.split('/');
    let name = name_;
    const tail = rest.join('/');
    if (!TITLES[name]) { name = 'overview'; }
    $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.panel === name));
    $('#pageTitle').textContent = TITLES[name][0];
    $('#pageSub').textContent = TITLES[name][1];
    const hash = '#' + name + (tail ? '/' + tail : '') + (search ? '?' + search : '');
    if (push && location.hash !== hash) history.pushState(null, '', hash);
    if (name === 'reception' && window.SJReception) window.SJReception.activate();
    if (name === 'photos' && window.SJPhotos) window.SJPhotos.activate();
    if (name === 'showcase' && window.SJShowcase) window.SJShowcase.activate();
    if (LAB_VIEWS.includes(name) && window.LAB) window.LAB.activate(name, tail, search);
    closeSidebar();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('.nav a[data-view], [data-goto]');
    if (!a) return;
    e.preventDefault();
    setView(a.dataset.view || a.dataset.goto);
  });
  window.addEventListener('popstate', () => setView(location.hash.slice(1) || 'overview', false));
  window.addEventListener('hashchange', () => setView(location.hash.slice(1) || 'overview', false));

  /* -------------------------------------------- sidebar (mobile) */
  const sidebar = $('#sidebar');
  const scrim = $('#scrim');
  function openSidebar() { sidebar.classList.add('open'); scrim.classList.add('show'); $('#menuBtn').setAttribute('aria-expanded', 'true'); }
  function closeSidebar() { sidebar.classList.remove('open'); scrim.classList.remove('show'); }
  const app = document.querySelector('.app');
  const DESKTOP = () => window.matchMedia('(min-width: 981px)').matches;

  function setCollapsed(on) {
    app.classList.toggle('nav-collapsed', on);
    $('#menuBtn').setAttribute('aria-expanded', String(!on));
    try { localStorage.setItem('sj-nav', on ? 'closed' : 'open'); } catch (e) {}
  }
  try { if (localStorage.getItem('sj-nav') === 'closed') setCollapsed(true); } catch (e) {}

  $('#menuBtn').addEventListener('click', () => {
    if (DESKTOP()) { setCollapsed(!app.classList.contains('nav-collapsed')); return; }
    if (sidebar.classList.contains('open')) closeSidebar(); else openSidebar();
  });
  scrim.addEventListener('click', closeSidebar);

  /* ------------------------------------------------- user menu */
  const chip = $('#userChip');
  const menu = $('#userMenu');
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = menu.hidden;
    menu.hidden = !open;
    chip.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (!menu.hidden && !e.target.closest('.user-menu')) { menu.hidden = true; chip.setAttribute('aria-expanded', 'false'); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { menu.hidden = true; chip.setAttribute('aria-expanded', 'false'); closeSidebar(); }
  });
  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/store/auth/logout', {}); } catch (e) {}
    window.location.href = '/';
  });

  load();
})();
