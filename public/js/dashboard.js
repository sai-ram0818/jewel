/* Dashboard: role-aware rendering for admins and customers. */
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
    return inr.format(v);
  };
  const fmtPhone = (p) => (/^\+91\d{10}$/.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p);
  const custLabel = (u) => u.email || fmtPhone(u.phone || '');
  const custAvatar = (u) => (u.email ? u.email[0].toUpperCase() : String(u.phone || '··').slice(-2));
  const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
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

  const ICON = {
    users: '<svg viewBox="0 0 24 24"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/></svg>',
    login: '<svg viewBox="0 0 24 24"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3"/></svg>',
    sms: '<svg viewBox="0 0 24 24"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><path d="M8 9h8M8 13h5"/></svg>',
    gem: '<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20"/></svg>',
    check: '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>',
    x: '<svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    shield: '<svg viewBox="0 0 24 24"><path d="M12 3 4 6v6c0 4.4 3.4 8.3 8 9 4.6-.7 8-4.6 8-9V6z"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  };
  const ART = {
    Necklaces: { a1: '#1c6b5c', a2: '#0b2620', svg: '<svg viewBox="0 0 100 100"><path d="M18 20c0 30 14 48 32 48s32-18 32-48"/><path d="M26 22c2 24 12 38 24 38s22-14 24-38"/><circle cx="50" cy="74" r="7"/><path d="M50 81v6"/><circle cx="36" cy="58" r="2.5"/><circle cx="64" cy="58" r="2.5"/><circle cx="27" cy="44" r="2.5"/><circle cx="73" cy="44" r="2.5"/></svg>' },
    Rings: { a1: '#6b3a5c', a2: '#22101d', svg: '<svg viewBox="0 0 100 100"><circle cx="50" cy="62" r="24"/><circle cx="50" cy="62" r="18"/><path d="M40 30h20l6 8-16 14-16-14z"/><path d="M34 38h32M44 30l-4 8 10 14 10-14-4-8"/></svg>' },
    Earrings: { a1: '#7a5a1c', a2: '#2a1d08', svg: '<svg viewBox="0 0 100 100"><path d="M34 14a6 6 0 1 1 0 12"/><path d="M34 26v8"/><path d="M20 52a14 14 0 0 1 28 0z"/><path d="M20 52l3 10M27 52l1 12M34 52v13M41 52l-1 12M48 52l-3 10"/><path d="M66 14a6 6 0 1 1 0 12"/><path d="M66 26v8"/><path d="M52 52a14 14 0 0 1 28 0z"/><path d="M52 52l3 10M59 52l1 12M66 52v13M73 52l-1 12M80 52l-3 10"/><circle cx="34" cy="40" r="4"/><circle cx="66" cy="40" r="4"/></svg>' },
    Bangles: { a1: '#1c3f6b', a2: '#0a1526', svg: '<svg viewBox="0 0 100 100"><ellipse cx="42" cy="50" rx="26" ry="26"/><ellipse cx="42" cy="50" rx="20" ry="20"/><ellipse cx="60" cy="50" rx="26" ry="26"/><ellipse cx="60" cy="50" rx="20" ry="20"/><circle cx="42" cy="24" r="2"/><circle cx="60" cy="76" r="2"/></svg>' },
  };

  let data = null;
  let currentView = 'overview';
  let currentCat = 'All';

  /* ------------------------------------------------------- load */
  async function load() {
    try {
      data = await api('/api/dashboard');
    } catch (err) {
      if (err.status === 401) { window.location.href = '/'; return; }
      toast(err.message, 'error', { title: 'Could not load dashboard' });
      return;
    }
    render();
  }

  function render() {
    const me = data.me;
    const isAdmin = me.role === 'admin';
    document.body.dataset.role = me.role;

    // user chip
    const display = isAdmin ? me.name : custLabel(me);
    $('#userName').textContent = display;
    $('#userRole').textContent = isAdmin ? 'Administrator' : 'Customer';
    $('#avatar').textContent = isAdmin ? initials(me.name) : custAvatar(me);
    $('#menuHead').innerHTML = isAdmin
      ? `<strong>${esc(me.name)}</strong>${esc(me.email)}`
      : `<strong>${esc(custLabel(me))}</strong>Member since ${esc(fmtDate(me.created_at))}`;

    $$('[data-admin]').forEach((el) => { el.hidden = !isAdmin; });
    $('#sideRate').textContent = inr.format(data.goldRates['22K'] || 0);

    // hero
    $('#heroDate').textContent = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    if (isAdmin) {
      $('#heroTitle').innerHTML = `${greet}, <em>${esc(me.name.split(' ')[0] === 'Store' ? me.name.split(' ')[1] : me.name.split(' ')[0])}</em>`;
      $('#heroSub').textContent = `${num.format(data.stats.loginsToday)} sign-in${data.stats.loginsToday === 1 ? '' : 's'} today, ${num.format(data.stats.customers)} customer${data.stats.customers === 1 ? '' : 's'} in total. Here's how the store looks.`;
    } else {
      $('#heroTitle').innerHTML = `${greet}, <em>welcome to Sairam</em>`;
      $('#heroSub').textContent = 'Explore our latest hallmarked collection and today’s gold rates.';
    }

    renderKpis(isAdmin);
    renderRates();
    renderSideCard(isAdmin);
    renderBottom(isAdmin);
    renderChips();
    renderProducts();
    if (isAdmin) {
      $('#navCustomers').textContent = data.customers.length || '';
      renderCustomers();
      renderActivity();
      renderAdmins();
    }
    setView(location.hash.slice(1) || 'overview', false);
  }

  function initials(name) {
    return String(name || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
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
  function renderKpis(isAdmin) {
    const el = $('#kpis');
    if (isAdmin) {
      const s = data.stats;
      const usedPct = s.dailyOtpLimit ? (s.otpUsedToday / s.dailyOtpLimit) * 100 : 0;
      el.innerHTML = [
        kpi({ label: 'Customers', value: num.format(s.customers), icon: ICON.users, em: true, foot: `<span class="pill pill-green">+${s.newCustomersToday} today</span>` }),
        kpi({ label: 'Sign-ins today', value: num.format(s.loginsToday), icon: ICON.login, foot: s.failedToday ? `<span class="pill pill-red">${s.failedToday} failed</span> attempts` : 'No failed attempts' }),
        data.otpMode === 'resend'
          ? kpi({ label: 'OTP emails today', value: `${s.otpUsedToday}<small> / ${s.dailyOtpLimit}</small>`, icon: ICON.sms, meter: usedPct, warn: usedPct >= 80, foot: `${Math.max(0, s.dailyOtpLimit - s.otpUsedToday)} emails left today (Resend free tier)` })
          : data.otpMode === 'firebase'
          ? kpi({ label: 'Firebase OTPs today', value: `${s.otpUsedToday}<small> / ${s.dailyOtpLimit}</small>`, icon: ICON.sms, meter: usedPct, warn: usedPct >= 80, foot: `${Math.max(0, s.dailyOtpLimit - s.otpUsedToday)} free SMS left today` })
          : kpi({ label: 'OTP requests today', value: num.format(s.otpRequestsToday), icon: ICON.sms, foot: '<span class="pill pill-gold">Demo mode</span> no SMS used' }),
        kpi({ label: 'Inventory value', value: fmtCompactINR(s.inventoryValue), icon: ICON.gem, em: true, foot: `${num.format(s.pieces)} pieces across ${data.products.length} designs` }),
      ].join('');
    } else {
      const me = data.me;
      el.innerHTML = [
        kpi({ label: 'Your visits', value: num.format(me.login_count), icon: ICON.login, foot: 'Verified sign-ins' }),
        kpi({ label: 'Member since', value: `<span style="font-size:22px">${esc(fmtDate(me.created_at))}</span>`, icon: ICON.shield, em: true, foot: me.email ? 'Email verified by OTP' : 'Phone verified by OTP' }),
        kpi({ label: '22K gold today', value: inr.format(data.goldRates['22K']), icon: ICON.gem, foot: 'per gram, demo rate' }),
        kpi({ label: 'Designs in store', value: num.format(data.products.length), icon: ICON.gem, em: true, foot: 'BIS hallmarked' }),
      ].join('');
    }
    requestAnimationFrame(() => setTimeout(() => $$('.meter > span', el).forEach((s) => { s.style.width = s.dataset.w + '%'; }), 50));
  }

  /* ------------------------------------------------------ rates */
  function renderRates() {
    const r = data.goldRates;
    const items = [
      ['24K', 'Gold 24K', '#E8C46A'], ['22K', 'Gold 22K', '#D4A944'], ['18K', 'Gold 18K', '#B07D1F'], ['Silver', 'Silver', '#A8B0B8'],
    ].filter(([k]) => r[k] != null);
    $('#rates').innerHTML = items.map(([k, label, c]) => `
      <div class="rate" style="--c:${c}">
        <div class="rate-k"><i></i>${label}</div>
        <div class="rate-v">${inr.format(r[k])}</div>
        <div class="rate-u">per gram</div>
      </div>`).join('');
    $('#ratesCard .rates').insertAdjacentHTML('afterend', `<p class="rates-note">${esc(r.note || 'Demo rates.')}</p>`);
  }

  /* -------------------------------------------- right side card */
  function renderSideCard(isAdmin) {
    const el = $('#sideCard');
    if (isAdmin) {
      const days = data.stats.last7;
      const max = Math.max(1, ...days.map((d) => d.logins));
      const todayKey = days[days.length - 1].day;
      el.innerHTML = `
        <div class="card-head"><h3>Sign-ins, last 7 days</h3><span class="muted">${num.format(days.reduce((a, d) => a + d.logins, 0))} total</span></div>
        <div class="bars">${days.map((d, i) => {
          const h = d.logins ? Math.max(8, (d.logins / max) * 100) : 4;
          const label = new Date(d.day + 'T00:00').toLocaleDateString('en-IN', { weekday: 'short' });
          return `<div class="bar ${d.day === todayKey ? 'today' : ''}" title="${d.logins} sign-ins on ${d.day}">
            <div class="bar-track"><div class="bar-fill ${d.logins ? '' : 'zero'}" style="height:${h}%;animation-delay:${i * 60}ms">${d.logins ? `<span>${d.logins}</span>` : ''}</div></div>
            <small>${d.day === todayKey ? 'Today' : label}</small></div>`;
        }).join('')}</div>`;
    } else {
      const me = data.me;
      el.innerHTML = `
        <div class="card-head"><h3>Your account</h3><span class="pill pill-green"><span class="dot"></span>Verified</span></div>
        <div class="acct">
          <div class="acct-row"><span>${me.email ? 'Email' : 'Mobile'}</span><strong style="word-break:break-all">${esc(custLabel(me))}</strong></div>
          <div class="acct-row"><span>Member since</span><strong>${esc(fmtDate(me.created_at))}</strong></div>
          <div class="acct-row"><span>Last sign-in</span><strong>${esc(fmtDateTime(me.last_login_at))}</strong></div>
          <div class="acct-row"><span>Total visits</span><strong>${num.format(me.login_count)}</strong></div>
        </div>`;
    }
  }

  /* ------------------------------------------- overview bottom */
  function renderBottom(isAdmin) {
    const el = $('#overviewBottom');
    if (isAdmin) {
      const items = data.activity.slice(0, 6);
      el.innerHTML = `
        <div class="card-head"><h3>Recent sign-in activity</h3><button class="link-btn" data-goto="activity">View all &rarr;</button></div>
        ${items.length ? `<ul class="feed">${items.map(feedItem).join('')}</ul>` : emptyState('No sign-ins yet', 'Activity will show up here as customers and admins sign in.')}`;
    } else {
      const featured = data.products.slice(0, 4);
      el.innerHTML = `
        <div class="card-head"><h3>Featured for you</h3><button class="link-btn" data-goto="collection">Full collection &rarr;</button></div>
        <div class="products">${featured.map(productCard).join('')}</div>`;
    }
  }

  function describeMethod(m) {
    return { 'otp-email': 'Email OTP', 'otp-email-demo': 'Email OTP (demo)', 'otp-firebase': 'Phone OTP (Firebase)', 'otp-demo': 'Phone OTP (demo)', otp: 'Phone OTP', password: 'Email & password' }[m] || m;
  }
  function feedItem(e) {
    const who = e.role === 'customer' ? fmtPhone(e.identifier) : e.identifier;
    return `<li>
      <span class="ev-icon ${e.success ? '' : 'fail'}">${e.success ? ICON.check : ICON.x}</span>
      <span class="ev-text"><strong>${esc(who)}</strong> ${e.success ? 'signed in' : 'failed to sign in'}
        <small>${e.role === 'admin' ? 'Admin' : 'Customer'} · ${esc(describeMethod(e.method))}${e.detail && !e.success ? ' · ' + esc(e.detail) : ''}</small></span>
      <time datetime="${esc(e.created_at)}" title="${esc(fmtDateTime(e.created_at))}">${ago(e.created_at)}</time>
    </li>`;
  }

  function emptyState(title, text) {
    return `<div class="empty">${ICON.gem.replace('<svg', '<svg')}<strong>${esc(title)}</strong>${esc(text)}</div>`;
  }

  /* ------------------------------------------------ collection */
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
    $$('.chip').forEach((c) => c.setAttribute('aria-selected', String(c === b)));
    renderProducts();
  });

  /* ------------------------------------------------- customers */
  function renderCustomers(filter = '') {
    const q = filter.trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    const list = data.customers.filter((c) => !q
      || (c.email && c.email.includes(q))
      || (c.phone && qDigits && c.phone.replace(/\D/g, '').includes(qDigits)));
    $('#custCount').textContent = `· ${data.customers.length}`;
    const t = $('#custTable');
    if (!data.customers.length) {
      t.innerHTML = `<tbody><tr><td colspan="5">${emptyState('No customers yet', 'Customers appear here after their first OTP sign-in.')}</td></tr></tbody>`;
      return;
    }
    t.innerHTML = `<thead><tr><th>Customer</th><th>Entered as</th><th>Joined</th><th>Last sign-in</th><th>Visits</th></tr></thead>
      <tbody>${list.map((c) => `<tr>
        <td><div class="who"><span class="avatar cust">${esc(custAvatar(c))}</span><span class="mono">${esc(custLabel(c))}<span class="sub">${c.email ? 'Email' : c.via_firebase ? 'Phone · Firebase verified' : 'Phone · demo OTP'}</span></span></div></td>
        <td><code>${esc(c.raw_input || '-')}</code></td>
        <td>${esc(fmtDate(c.created_at))}</td>
        <td>${esc(ago(c.last_login_at))}<span class="sub">${esc(fmtDateTime(c.last_login_at))}</span></td>
        <td class="mono">${num.format(c.login_count)}</td>
      </tr>`).join('') || `<tr><td colspan="5" class="empty">No customers match “${esc(filter)}”.</td></tr>`}</tbody>`;
  }
  $('#custSearch').addEventListener('input', (e) => renderCustomers(e.target.value));

  /* -------------------------------------------------- activity */
  function renderActivity() {
    const t = $('#activityTable');
    if (!data.activity.length) {
      t.innerHTML = `<tbody><tr><td>${emptyState('No activity yet', 'Sign-in attempts will be listed here.')}</td></tr></tbody>`;
      return;
    }
    t.innerHTML = `<thead><tr><th>Status</th><th>Who</th><th>Method</th><th>When</th></tr></thead>
      <tbody>${data.activity.map((e) => `<tr>
        <td>${e.success ? '<span class="pill pill-green"><span class="dot"></span>Success</span>' : '<span class="pill pill-red"><span class="dot"></span>Failed</span>'}</td>
        <td><span class="mono">${esc(e.role === 'customer' ? fmtPhone(e.identifier) : e.identifier)}</span><span class="sub">${e.role === 'admin' ? 'Admin' : 'Customer'}${e.detail ? ' · ' + esc(e.detail) : ''}</span></td>
        <td>${esc(describeMethod(e.method))}</td>
        <td>${esc(ago(e.created_at))}<span class="sub">${esc(fmtDateTime(e.created_at))}</span></td>
      </tr>`).join('')}</tbody>`;
  }
  function renderAdmins() {
    $('#adminList').innerHTML = data.admins.map((a) => `<li>
      <span class="avatar">${esc(initials(a.name))}</span>
      <span class="info"><strong>${esc(a.name)}</strong><small>${esc(a.email)}</small></span>
      ${a.email === data.me.email ? '<span class="pill pill-gold you">You</span>' : `<small title="Last sign-in">${esc(a.last_login_at ? ago(a.last_login_at) : 'never')}</small>`}
    </li>`).join('');
  }

  /* ---------------------------------------------------- routing */
  const TITLES = {
    overview: ['Overview', () => (data && data.me.role === 'admin' ? 'Store performance at a glance' : 'Your Sairam account')],
    collection: ['Collection', () => 'Hallmarked gold & certified diamonds'],
    reception: ['Reception', () => 'Digital reception book: documents, deliveries & customers'],
    customers: ['Customers', () => 'Everyone who has signed in with OTP'],
    activity: ['Sign-in activity', () => 'Security log of every sign-in attempt'],
  };
  function setView(name, push = true) {
    if (!TITLES[name]) name = 'overview';
    const link = $(`.nav a[data-view="${name}"]`);
    if (link && link.hidden) name = 'overview';
    currentView = name;
    $$('.nav a').forEach((a) => a.classList.toggle('active', a.dataset.view === name));
    $$('.view').forEach((v) => v.classList.toggle('active', v.dataset.panel === name));
    $('#pageTitle').textContent = TITLES[name][0];
    $('#pageSub').textContent = TITLES[name][1]();
    if (push && location.hash !== '#' + name) history.pushState(null, '', '#' + name);
    if (name === 'reception' && window.SJReception) window.SJReception.activate();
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

  /* -------------------------------------------- sidebar (mobile) */
  const sidebar = $('#sidebar');
  const scrim = $('#scrim');
  function openSidebar() { sidebar.classList.add('open'); scrim.classList.add('show'); $('#menuBtn').setAttribute('aria-expanded', 'true'); }
  function closeSidebar() { sidebar.classList.remove('open'); scrim.classList.remove('show'); $('#menuBtn').setAttribute('aria-expanded', 'false'); }
  $('#menuBtn').addEventListener('click', openSidebar);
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
    try { await api('/api/auth/logout', {}); } catch (e) {}
    window.location.href = '/';
  });

  load();
})();
