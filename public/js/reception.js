/* Reception: list, create customer, create document, view detail, archive/restore, print. */
(function () {
  'use strict';
  const { api, toast, setLoading, shake, esc } = window.SJ;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const num = new Intl.NumberFormat('en-IN');
  const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');
  function ago(iso) {
    if (!iso) return '-';
    const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
    if (s < 45) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  const initials = (n) => String(n || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
  const fmtPhone = (p) => (/^\+91\d{10}$/.test(p) ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p || '');

  const TYPE_LABEL = { receipt: 'Receipt', invoice: 'Invoice', estimate: 'Estimate', repair: 'Repair job', order: 'Custom order' };
  const RECEPTION_MODES = [['reception', 'Reception'], ['recheck', 'Recheck'], ['screening', 'Screening']];
  const ITEM_TYPES = [['jewelry', 'Jewelry'], ['lab_grown', 'Lab-grown Jewelry'], ['natural_diamond', 'Natural Diamond'], ['uncut_diamond', 'Uncut Diamond']];
  const METALS = ['Gold', 'Yellow Gold', 'White Gold'];
  const DESCRIPTIONS = [
    'Ring', 'Nose Pin', 'One Pair of Earrings', 'One Pair of Bangles', 'Two Pairs of Bangles',
    'Bracelet', 'Pendant', 'Pendant with Chain', 'Necklace', 'Necklace with Pendant',
    'Mangal Sutra', 'Mangal Sutra with Chain', 'Vardhanam', 'Attachments',
    'Loose Diamond', 'Natural Rough Diamond',
  ];
  let adminsCache = null;
  async function getAdmins() {
    if (adminsCache) return adminsCache;
    try { const r = await api('/api/reception/admins'); adminsCache = r.admins; return r.admins; }
    catch (e) { return []; }
  }

  const fmtDeliv = (iso) => {
    if (!iso) return null;
    const d = new Date(iso + 'T00:00');
    return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  };
  const daysUntil = (iso) => {
    if (!iso) return null;
    const a = new Date(); a.setHours(0, 0, 0, 0);
    const b = new Date(iso + 'T00:00');
    return Math.round((b - a) / 86400000);
  };

  const state = { scope: 'active', type: '', q: '', docs: [], stats: null, loaded: false, searchTimer: null };

  /* -------------------------------------------------------------- loading */
  async function load(opts = {}) {
    if (opts.silent !== true) renderSkeleton();
    try {
      const qs = new URLSearchParams({ scope: state.scope, type: state.type || '', q: state.q || '' }).toString();
      const data = await api('/api/reception?' + qs);
      state.docs = data.documents;
      state.stats = data.stats;
      state.loaded = true;
      render();
    } catch (err) {
      toast(err.message, 'error', { title: 'Could not load reception' });
    }
  }

  function renderSkeleton() {
    $('#rcKpis').innerHTML = Array(4).fill('<div class="rc-kpi sk-card" style="height:76px"></div>').join('');
    $('#rcTable').innerHTML = '<tbody><tr><td><div class="sk-card" style="height:300px;margin:16px 0"></div></td></tr></tbody>';
  }

  function render() {
    const s = state.stats || {};
    $('#rcKpis').innerHTML = [
      kpi('Pending today', num.format(s.pending), '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'),
      kpi('Delivered today', num.format(s.deliveredToday), '<svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg>', 'em'),
      kpi('Pieces out today', num.format(s.piecesOut), '<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/></svg>'),
      kpi('Value handed over', inr.format(s.valueOut || 0), '<svg viewBox="0 0 24 24"><path d="M12 1v22M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"/></svg>', 'em'),
    ].join('');
    $('#rcInactiveCount').textContent = s.archivedCount || '';
    $('#navReception').textContent = s.pending ? s.pending : '';

    const t = $('#rcTable');
    const inactive = state.scope === 'inactive';
    if (!state.docs.length) {
      t.innerHTML = `<tbody><tr><td colspan="6"><div class="rc-empty">
        <svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/></svg>
        <strong>${inactive ? 'No inactive documents' : (state.q || state.type ? 'No matches' : 'No documents yet')}</strong>
        <p>${inactive ? 'Documents you close will appear here.' : (state.q || state.type ? 'Try clearing the search or type filter.' : 'Create the first receipt to get started.')}</p>
        ${!inactive && !state.q && !state.type ? '<button class="btn-mini gold" id="rcEmptyNew" type="button"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>New document</button>' : ''}
      </div></td></tr></tbody>`;
      const b = $('#rcEmptyNew'); if (b) b.onclick = openNewDoc;
      return;
    }
    t.innerHTML = `<thead><tr>
      <th>Document</th><th>Customer</th><th>Items</th><th>Delivery</th><th>Status</th><th></th>
    </tr></thead><tbody>${state.docs.map(rowHtml).join('')}</tbody>`;
    $$('.row-btn', t).forEach((b) => b.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = Number(b.dataset.id);
      if (b.dataset.action === 'view') openDetail(id);
      else if (b.dataset.action === 'edit') openEdit(id);
      else if (b.dataset.action === 'close') closeDoc(id, b.dataset.no);
      else if (b.dataset.action === 'restore') restoreDocById(id, b.dataset.no);
    }));
  }

  function kpi(label, value, icon, em) {
    return `<div class="rc-kpi"><span class="k">${label}</span><span class="v">${value}</span><span class="ic ${em || ''}">${icon}</span></div>`;
  }

  function delivCell(d) {
    const txt = fmtDeliv(d.delivery_date);
    if (!txt) return '<span class="deliv none">Not set</span>';
    const dd = daysUntil(d.delivery_date);
    let cls = '', note = '';
    if (d.status === 'delivered' || d.status === 'archived') { note = d.delivered_at ? 'Delivered' : (d.archived_at ? 'Closed' : ''); }
    else if (dd < 0) { cls = 'overdue'; note = `Overdue by ${Math.abs(dd)}d`; }
    else if (dd === 0) { cls = 'today'; note = 'Today'; }
    else if (dd === 1) { note = 'Tomorrow'; }
    else if (dd <= 7) { note = `In ${dd} days`; }
    return `<span class="deliv ${cls}">${esc(txt)}${note ? `<small>${esc(note)}</small>` : ''}</span>`;
  }

  function rowHtml(d) {
    const pieces = d.item_count || 0;
    const w = d.total_weight_g ? `${(Math.round(d.total_weight_g * 100) / 100)} g` : '';
    const sub = d.customer_phone ? fmtPhone(d.customer_phone) : (d.customer_email || 'No contact on file');
    const when = d.delivered_at ? `Delivered ${ago(d.delivered_at)}` : (d.archived_at ? `Closed ${ago(d.archived_at)}` : `Added ${ago(d.created_at)}`);
    const archived = d.status === 'archived';
    const actions = archived
      ? `<button class="row-btn view" data-action="view" data-id="${d.id}" type="button"><svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>View</button>
         <button class="row-btn restore" data-action="restore" data-id="${d.id}" data-no="${esc(d.doc_no)}" type="button"><svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>Restore</button>`
      : `<button class="row-btn view" data-action="view" data-id="${d.id}" type="button"><svg viewBox="0 0 24 24"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>View</button>
         <button class="row-btn edit" data-action="edit" data-id="${d.id}" type="button"${d.status === 'delivered' ? ' disabled title="Undo delivery first to edit"' : ''}><svg viewBox="0 0 24 24"><path d="M17 3l4 4-12 12H5v-4z"/><path d="M14 6l4 4"/></svg>Edit</button>
         <button class="row-btn close" data-action="close" data-id="${d.id}" data-no="${esc(d.doc_no)}" type="button"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>Close</button>`;
    return `<tr>
      <td><span class="doc-no">${esc(d.doc_no)}<small>${esc(TYPE_LABEL[d.doc_type] || d.doc_type)}</small></span></td>
      <td><div class="cust-cell"><span class="cust-ava">${esc(initials(d.customer_name))}</span><div class="cust">${esc(d.customer_name)}<small>${esc(sub)}</small></div></div></td>
      <td class="items-cell">${num.format(pieces)}<small>${w ? esc(w) + ' · ' : ''}${inr.format(d.total_amount || 0)}</small></td>
      <td>${delivCell(d)}</td>
      <td><span class="badge ${esc(d.status)}">${esc(d.status)}</span><br><small style="color:var(--faint);font-size:11px;font-weight:500">${esc(when)}</small></td>
      <td><div class="row-actions">${actions}</div></td>
    </tr>`;
  }

  /* -------------------------------------------------------- toolbar binds */
  const inactiveBtn = $('#rcInactiveToggle');
  inactiveBtn.addEventListener('click', () => {
    state.scope = state.scope === 'inactive' ? 'active' : 'inactive';
    const on = state.scope === 'inactive';
    inactiveBtn.setAttribute('aria-pressed', String(on));
    $('#rcToggleLabel').textContent = on ? 'Back to active' : 'View inactive documents';
    $('#rcHeroTitle').textContent = on ? 'Inactive documents' : 'Documents for jewellery & stones brought in';
    $('#rcHeroSub').textContent = on ? 'Closed and archived records. Restore any of them to bring them back to the active list.' : "Track every piece from the moment it enters the counter until it reaches the customer's hand.";
    load();
  });

  $('#rcSearch').addEventListener('input', (e) => {
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => { state.q = e.target.value.trim(); load({ silent: true }); }, 220);
  });
  $$('.rc-chip', $('#rcTypeChips')).forEach((c) => c.addEventListener('click', () => {
    state.type = c.dataset.type;
    $$('.rc-chip', $('#rcTypeChips')).forEach((x) => x.setAttribute('aria-selected', String(x === c)));
    load({ silent: true });
  }));
  $('#rcRefresh').addEventListener('click', async (e) => {
    const b = e.currentTarget; b.disabled = true;
    await load({ silent: true });
    toast('Reception refreshed', 'success');
    setTimeout(() => (b.disabled = false), 400);
  });
  $('#rcNewCust').addEventListener('click', () => openNewCustomer());
  $('#rcNewDoc').addEventListener('click', () => openNewDoc());

  // "/" focuses search when reception is open
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.target.matches('input, textarea, select, [contenteditable]')) return;
    const panel = document.querySelector('.view.active[data-panel="reception"]');
    if (!panel) return;
    e.preventDefault();
    $('#rcSearch').focus();
    $('#rcSearch').select();
  });

  /* ==================================================================== */
  /*                                MODAL                                 */
  /* ==================================================================== */
  const modal = $('#rcModal');
  const card = $('#rcModalCard');
  let onClose = null;

  function openModal(html, { onMount, onCloseFn, wide = false, extraWide = false } = {}) {
    card.className = 'modal-card' + (wide ? ' wide' : '') + (extraWide ? ' extra-wide' : '');
    card.innerHTML = html;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    onClose = onCloseFn || null;
    const close = () => closeModal();
    $$('[data-close]', modal).forEach((b) => b.addEventListener('click', close));
    document.addEventListener('keydown', escClose);
    if (onMount) onMount(card);
    setTimeout(() => {
      const first = card.querySelector('input, select, textarea, button');
      if (first) first.focus();
    }, 60);
  }
  function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = '';
    document.removeEventListener('keydown', escClose);
    if (onClose) onClose();
    onClose = null;
  }
  function escClose(e) { if (e.key === 'Escape') closeModal(); }

  /* ------------------------------------------------- New customer modal */
  function openNewCustomer(returnTo) {
    openModal(`
      <div class="modal-head">
        <div><h3 id="rcModalTitle">New customer</h3><p class="sub">Add a customer to your reception book.</p></div>
        <button class="modal-close" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div>
      <form class="modal-body" id="newCustForm">
        <div class="form-grid">
          <div class="full"><label class="f-label" for="cName">Full name *</label><input id="cName" class="f-input" required autocomplete="off"></div>
          <div><label class="f-label" for="cPhone">Phone</label><input id="cPhone" class="f-input" type="tel" autocomplete="off" placeholder="98765 43210"></div>
          <div><label class="f-label" for="cEmail">Email</label><input id="cEmail" class="f-input" type="email" autocomplete="off" placeholder="name@example.com"></div>
          <div class="full"><label class="f-label" for="cAddr">Address</label><textarea id="cAddr" class="f-area" rows="2"></textarea></div>
          <div class="full"><label class="f-label" for="cNotes">Notes</label><textarea id="cNotes" class="f-area" rows="2" placeholder="Anniversary, preferences, etc."></textarea></div>
        </div>
      </form>
      <div class="modal-foot">
        <button class="btn-mini ghost" data-close type="button">Cancel</button>
        <button class="btn-mini gold" id="cSave" type="button">Save customer</button>
      </div>
    `, {
      onMount: () => {
        $('#cSave').addEventListener('click', async () => {
          const body = { name: $('#cName').value, phone: $('#cPhone').value, email: $('#cEmail').value, address: $('#cAddr').value, notes: $('#cNotes').value };
          if (!body.name.trim()) { shake($('#cName')); $('#cName').focus(); return; }
          const btn = $('#cSave'); setLoading(btn, true);
          try {
            const r = await api('/api/reception/customers', body);
            toast(`${r.customer.name} saved`, 'success', { title: 'Customer added' });
            if (returnTo) returnTo(r.customer); else closeModal();
          } catch (err) {
            toast(err.message, 'error', { title: 'Could not save' });
          } finally { setLoading(btn, false); }
        });
      }
    });
  }

  /* ---------------------------------------------------- New document modal */
  function openNewDoc() { openDocForm({ mode: 'new' }); }
  function openEdit(id) { openDocForm({ mode: 'edit', id }); }

  async function openDocForm({ mode, id }) {
    let existing = null;
    if (mode === 'edit') {
      try { const r = await api('/api/reception/documents/' + id); existing = r.document; }
      catch (err) { toast(err.message, 'error'); return; }
    }
    const admins = await getAdmins();
    const items = existing ? existing.items.map((it) => ({
      name: it.name || '', report: it.report || '', weight_g: it.weight_g || '', ct_weight: it.ct_weight ?? '',
      qty: it.qty || 1, metal: it.metal || 'Gold', style: it.style || ''
    })) : [newItem()];
    let picked = existing ? existing.customer : null;
    let custTimer = null;
    let custMode = picked ? 'picked' : 'search'; // 'picked' | 'search' | 'quick'
    const isEdit = mode === 'edit';

    openModal(`
      <div class="modal-head">
        <div>
          <h3 id="rcModalTitle">${isEdit ? 'Edit document' : 'New document'}</h3>
          <p class="sub">${isEdit ? `Editing <strong>${esc(existing.doc_no)}</strong>. Every change is saved to the timeline.` : 'Grading & reception form'}</p>
        </div>
        <button class="modal-close" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div>
      <form class="modal-body" id="newDocForm">
        <section class="f-section">
          <div class="f-section-head"><h4>1. Customer</h4><p>Pick an existing customer, or capture a quick walk-in with name and/or phone.</p></div>
          <div class="cust-picker" id="custPicker"></div>
        </section>

        <section class="f-section">
          <div class="f-section-head"><h4>2. Reception details</h4><p>Who received it, what kind of request this is, and when it is due back.</p></div>
          <div class="form-grid">
            <div><label class="f-label" for="dSubmitted">Submitted by</label>
              <input id="dSubmitted" class="f-input" list="adminsDl" autocomplete="off" value="${esc(existing && existing.submitted_by || (window.SJReceptionMe && window.SJReceptionMe.name) || '')}" placeholder="Contact person at the counter">
              <datalist id="adminsDl">${admins.map((a) => `<option value="${esc(a.name)}">`).join('')}</datalist>
            </div>
            <div><label class="f-label" for="dMode">Reception type</label>
              <select id="dMode" class="f-select">
                ${RECEPTION_MODES.map(([v, l]) => `<option value="${v}" ${(existing && existing.reception_mode) === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div><label class="f-label" for="dItemType">Item type</label>
              <select id="dItemType" class="f-select">
                ${ITEM_TYPES.map(([v, l]) => `<option value="${v}" ${(existing && existing.item_type) === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select>
            </div>
            <div><label class="f-label" for="dDeliv">Expected delivery date</label>
              <input id="dDeliv" class="f-input" type="date" value="${esc(existing && existing.delivery_date || '')}">
            </div>
            <div class="full"><label class="f-label" for="dNotes">Grading request / Comments</label>
              <textarea id="dNotes" class="f-area" rows="2" placeholder="Prong check, re-polishing, specific grading request, etc.">${esc(existing && existing.notes || '')}</textarea>
            </div>
            <input type="hidden" id="dType" value="${esc(existing && existing.doc_type || 'receipt')}">
          </div>
        </section>

        <section class="f-section">
          <div class="f-section-head" style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
            <div><h4>3. Items</h4><p>Each line gets its own serial, report and metal info.</p></div>
            <div class="f-section-aside" style="font-size:13px;color:var(--muted)">Total weight: <strong id="dTotalWt" style="color:var(--text);font-variant-numeric:tabular-nums">0.000 g</strong></div>
          </div>
          <div class="items-wrap">
            <div class="items-grid-head">
              <span>#</span><span>Report</span><span>Description</span><span>Weight (g)</span><span>CT wt</span><span>Pieces</span><span>Metal</span><span>Style</span><span></span>
            </div>
            <div id="itemsList"></div>
            <button type="button" class="add-item" id="addItem"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>Add a line</button>
          </div>
        </section>
      </form>
      <div class="modal-foot">
        <button class="btn-mini ghost" data-close type="button">Cancel</button>
        <button class="btn-mini gold" id="dSave" type="button">${isEdit ? 'Save changes' : 'Create document'}</button>
      </div>
    `, { wide: true, extraWide: true, onMount: () => mountNewDoc() });

    function newItem() { return { name: '', report: '', weight_g: '', ct_weight: '', qty: 1, metal: 'Gold', style: '' }; }
    function renderItems() {
      $('#itemsList').innerHTML = items.map((it, i) => `
        <div class="items-grid-row" data-i="${i}">
          <span class="serial">${i + 1}</span>
          <input class="f-input" data-k="report" placeholder="e.g. IGI-12345" value="${esc(it.report)}">
          <select class="f-select" data-k="name">
            <option value="">Select…</option>
            ${DESCRIPTIONS.map((d) => `<option value="${esc(d)}" ${it.name === d ? 'selected' : ''}>${esc(d)}</option>`).join('')}
          </select>
          <input class="f-input num" data-k="weight_g" type="number" inputmode="decimal" min="0" max="99.999" step="0.001" placeholder="0.000" value="${esc(it.weight_g)}">
          <input class="f-input num" data-k="ct_weight" type="number" inputmode="decimal" min="0" step="0.001" placeholder="0.000" value="${esc(it.ct_weight)}">
          <input class="f-input num" data-k="qty" type="number" min="1" step="1" value="${esc(it.qty)}">
          <select class="f-select" data-k="metal">
            ${METALS.map((m) => `<option value="${esc(m)}" ${it.metal === m ? 'selected' : ''}>${esc(m)}</option>`).join('')}
          </select>
          <input class="f-input" data-k="style" placeholder="e.g. Halo solitaire" value="${esc(it.style)}">
          <button type="button" class="del" aria-label="Remove line" ${items.length === 1 ? 'disabled' : ''}><svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14"/></svg></button>
        </div>
      `).join('');
      $$('#itemsList .items-grid-row').forEach((row) => {
        const i = Number(row.dataset.i);
        $$('.f-input, .f-select', row).forEach((inp) => inp.addEventListener('input', (e) => {
          items[i][e.target.dataset.k] = e.target.value;
          if (e.target.dataset.k === 'weight_g' && Number(e.target.value) > 99.999) e.target.value = '99.999';
          updateTotal();
        }));
        $('.del', row).addEventListener('click', () => {
          if (items.length > 1) { items.splice(i, 1); renderItems(); updateTotal(); }
        });
      });
    }
    function updateTotal() {
      const w = items.reduce((s, it) => s + (Number(it.weight_g) || 0) * (Number(it.qty) || 1), 0);
      const totalEl = $('#dTotalWt'); if (totalEl) totalEl.textContent = (Math.round(w * 1000) / 1000).toFixed(3) + ' g';
    }
    function pickCustomer(c) {
      picked = c;
      custMode = 'picked';
      const pk = document.createElement('div');
      pk.className = 'picked';
      pk.innerHTML = `<div class="ava" style="width:38px;height:38px;border-radius:50%;background:linear-gradient(135deg,#5BCBB2,var(--emerald));color:#fff;display:grid;place-items:center;font-weight:700">${esc(initials(c.name))}</div>
        <div><strong>${esc(c.name)}</strong><small>${esc([fmtPhone(c.phone), c.email].filter(Boolean).join(' · ') || 'No contact on file')}</small></div>
        <button type="button" class="swap">Change</button>`;
      const host = $('#custPicker');
      host.innerHTML = '';
      host.appendChild(pk);
      pk.querySelector('.swap').addEventListener('click', () => { picked = null; mountCustPicker(); });
    }
    function mountCustPicker() {
      $('#custPicker').innerHTML = `
        <div class="cust-switch" role="tablist">
          <button type="button" class="cs-tab" data-ct="search" aria-selected="${custMode !== 'quick'}">Find existing</button>
          <button type="button" class="cs-tab" data-ct="quick" aria-selected="${custMode === 'quick'}">Quick entry · walk-in</button>
        </div>
        <div class="cust-body" id="custBody"></div>`;
      $$('.cs-tab').forEach((t) => t.addEventListener('click', () => {
        custMode = t.dataset.ct;
        $$('.cs-tab').forEach((x) => x.setAttribute('aria-selected', String(x === t)));
        mountCustBody();
      }));
      if (custMode === 'picked') custMode = 'search';
      mountCustBody();
    }
    function mountCustBody() {
      const body = $('#custBody');
      if (custMode === 'quick') {
        body.innerHTML = `
          <div class="form-grid">
            <div><label class="f-label" for="qName">Customer name</label>
              <input id="qName" class="f-input" placeholder="e.g. Ananya Rao" autocomplete="off"></div>
            <div><label class="f-label" for="qPhone">Phone</label>
              <input id="qPhone" class="f-input" type="tel" placeholder="98765 43210" autocomplete="off"></div>
            <div class="full"><p class="f-hint">Fill in name, phone, or both. If the phone number is already on record, we'll reuse that customer.</p></div>
          </div>`;
      } else {
        body.innerHTML = `
          <div class="cust-picker">
            <input id="dCust" class="f-input" type="search" autocomplete="off" placeholder="Search by name, phone or email…">
            <div class="cust-list" id="custList" hidden></div>
          </div>`;
        const inp = $('#dCust');
        inp.addEventListener('input', () => { clearTimeout(custTimer); custTimer = setTimeout(() => searchCust(inp.value.trim()), 180); });
        inp.addEventListener('focus', () => searchCust(inp.value.trim()));
        searchCust('');
      }
    }
    async function searchCust(q) {
      const list = $('#custList'); if (!list) return;
      try {
        const r = await api('/api/reception/customers?q=' + encodeURIComponent(q));
        const rows = r.customers.map((c) => `<button type="button" data-id="${c.id}">
          <span class="ava">${esc(initials(c.name))}</span>
          <span><strong>${esc(c.name)}</strong><small>${esc([fmtPhone(c.phone), c.email].filter(Boolean).join(' · ') || 'No contact')}</small></span>
        </button>`).join('');
        list.innerHTML = (rows || '<div class="empty">No matches yet.</div>');
        list.hidden = false;
        $$('#custList button[data-id]').forEach((b) => b.addEventListener('click', () => {
          const c = r.customers.find((x) => x.id === Number(b.dataset.id));
          if (c) pickCustomer(c);
        }));
      } catch (err) { list.innerHTML = '<div class="empty">Could not search.</div>'; list.hidden = false; }
    }

    async function resolveQuickCustomer() {
      const name = ($('#qName') && $('#qName').value || '').trim();
      const phone = ($('#qPhone') && $('#qPhone').value || '').trim();
      if (!name && !phone) throw new Error('Enter a customer name or phone number.');
      const r = await api('/api/reception/customers', { name, phone });
      return r.customer;
    }

    function mountNewDoc() {
      renderItems();
      updateTotal();
      $('#addItem').addEventListener('click', () => { items.push(newItem()); renderItems(); });
      if (picked) pickCustomer(picked); else mountCustPicker();
      $('#dSave').addEventListener('click', async () => {
        const btn = $('#dSave'); setLoading(btn, true);
        try {
          let cust = picked;
          if (!cust && custMode === 'quick') cust = await resolveQuickCustomer();
          if (!cust) throw new Error('Pick or create a customer first.');
          const payload = {
            doc_type: $('#dType').value || 'receipt',
            customer_id: cust.id,
            submitted_by: $('#dSubmitted').value,
            reception_mode: $('#dMode').value,
            item_type: $('#dItemType').value,
            notes: $('#dNotes').value,
            delivery_date: $('#dDeliv').value || null,
            items: items.filter((it) => (it.name || '').trim()),
          };
          if (!payload.items.length) throw new Error('Add at least one item (pick a description).');
          let r;
          if (isEdit) r = await api('/api/reception/documents/' + id, payload, 'PUT');
          else r = await api('/api/reception/documents', payload);
          toast(`${r.document.doc_no} ${isEdit ? 'updated' : 'created'}`, 'success', { title: isEdit ? 'Changes saved' : 'Document saved' });
          closeModal();
          await load({ silent: true });
          openDetail(r.document.id);
        } catch (err) { toast(err.message, 'error', { title: 'Could not save' }); }
        finally { setLoading(btn, false); }
      });
    }
  }

  /* -------------------------------------------------- close + restore ops */
  async function closeDoc(id, no) {
    if (!confirm(`Close document ${no}?\n\nIt will move to Inactive and won't appear in the main list. You can restore it anytime.`)) return;
    try { await api(`/api/reception/documents/${id}/archive`, { reason: 'Closed by reception' }); toast(`${no} closed`, 'success'); await load({ silent: true }); }
    catch (err) { toast(err.message, 'error'); }
  }
  async function restoreDocById(id, no) {
    try { await api(`/api/reception/documents/${id}/restore`, {}); toast(`${no} restored`, 'success'); await load({ silent: true }); }
    catch (err) { toast(err.message, 'error'); }
  }

  /* ---------------------------------------------------- Detail view modal */
  async function openDetail(id) {
    openModal(`<div class="modal-body"><div class="sk-card" style="height:360px"></div></div>`, { wide: true });
    try {
      const r = await api('/api/reception/documents/' + id);
      renderDetail(r.document, r.events);
    } catch (err) {
      card.innerHTML = `<div class="modal-head"><h3>Document not found</h3><button class="modal-close" data-close><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div><div class="modal-body"><div class="rc-empty"><strong>${esc(err.message)}</strong></div></div>`;
      $$('[data-close]', card).forEach((b) => b.addEventListener('click', closeModal));
    }
  }

  function renderDetail(d, events) {
    const c = d.customer;
    const typeLabel = TYPE_LABEL[d.doc_type] || d.doc_type;
    const itemsRows = d.items.map((it) => `<tr>
      <td class="it-name">${esc(it.name)}<small>${esc([it.category, it.purity, it.hallmark_no && 'HUID ' + it.hallmark_no].filter(Boolean).join(' · '))}</small></td>
      <td>${it.weight_g ? (Math.round(it.weight_g * 100) / 100) + ' g' : '-'}</td>
      <td>${num.format(it.qty || 1)}</td>
      <td>${inr.format(it.amount || 0)}</td>
      <td>${inr.format((it.amount || 0) * (it.qty || 1))}</td>
    </tr>`).join('');

    const nextAction = (() => {
      if (d.status === 'pending') return { to: 'ready', label: 'Mark as ready' };
      if (d.status === 'ready') return { to: 'delivered', label: 'Mark delivered' };
      if (d.status === 'delivered') return { to: 'ready', label: 'Undo delivery' };
      return null;
    })();

    card.className = 'modal-card wide';
    card.innerHTML = `
      <div class="detail-head">
        <div class="ic"><svg viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 13h6M9 17h4"/></svg></div>
        <div class="meta">
          <div class="doc-no">${esc(d.doc_no)}</div>
          <h3>${esc(typeLabel)} · ${esc(c.name)}</h3>
          <div class="pills">
            <span class="badge ${esc(d.status)}">${esc(d.status)}</span>
            <span class="type-pill">${esc(typeLabel)}</span>
            <span class="pill">Created ${esc(ago(d.created_at))}</span>
            ${d.delivered_at ? `<span class="pill pill-green"><span class="dot"></span>Delivered ${esc(ago(d.delivered_at))}</span>` : ''}
          </div>
        </div>
        <button class="modal-close close" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div>
      <div class="detail-body">
        <div class="detail-grid">
          <div class="detail-section">
            <h4>Items (${d.items.length})</h4>
            <table class="items-table">
              <thead><tr><th>Item</th><th>Wt</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
              <tbody>${itemsRows}</tbody>
              <tfoot><tr><td colspan="2">Total</td><td>${num.format(d.pieces)}</td><td></td><td>${inr.format(d.total_amount || 0)}</td></tr></tfoot>
            </table>
            <div class="totals">
              <div><span class="muted">Total weight</span><span>${(Math.round(d.total_weight_g * 1000) / 1000)} g</span></div>
              <div><span class="muted">Pieces</span><span>${num.format(d.pieces)}</span></div>
              <div class="big"><span>Total amount</span><span>${inr.format(d.total_amount || 0)}</span></div>
            </div>
            ${d.notes ? `<div class="detail-section" style="margin-top:20px"><h4>Notes</h4><p style="margin:0;color:var(--muted);line-height:1.6;white-space:pre-wrap">${esc(d.notes)}</p></div>` : ''}
          </div>
          <div class="detail-section">
            <h4>Customer</h4>
            <div class="cust-card">
              <div class="nm"><span class="ava">${esc(initials(c.name))}</span><div><strong>${esc(c.name)}</strong><small>Reception customer #${c.id}</small></div></div>
              <dl>
                ${c.phone ? `<dt>Phone</dt><dd>${esc(fmtPhone(c.phone))}</dd>` : ''}
                ${c.email ? `<dt>Email</dt><dd>${esc(c.email)}</dd>` : ''}
                ${!c.phone && !c.email ? '<dt>Contact</dt><dd style="color:var(--faint)">Not on file</dd>' : ''}
              </dl>
            </div>
            <div class="detail-section" style="margin-top:20px"><h4>Delivery</h4>
              <div class="cust-card">
                <dl>
                  ${d.delivery_date ? `<dt>Expected</dt><dd>${esc(fmtDeliv(d.delivery_date))}</dd>` : ''}
                  ${d.delivered_at ? `<dt>Collected by</dt><dd>${esc(d.delivered_to || '-')}</dd><dt>When</dt><dd>${esc(fmtDateTime(d.delivered_at))}</dd>` : ''}
                  ${!d.delivery_date && !d.delivered_at ? '<dt>Status</dt><dd style="color:var(--faint)">No date set yet</dd>' : ''}
                </dl>
              </div></div>
            <div class="detail-section" style="margin-top:20px"><h4>Timeline</h4>
              <ul class="timeline">${events.map(evItem).join('') || '<li><small>No events yet.</small></li>'}</ul>
            </div>
          </div>
        </div>
      </div>
      <div class="modal-foot">
        <button class="btn-mini" id="dPrint" type="button"><svg viewBox="0 0 24 24"><polyline points="6 9 6 2 18 2 18 9"/><rect x="6" y="14" width="12" height="8"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/></svg>Print receipt</button>
        ${d.status === 'archived'
          ? `<button class="btn-mini" id="dRestore" type="button"><svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>Restore</button>`
          : `<button class="btn-mini" id="dEdit" type="button" ${d.status === 'delivered' ? 'disabled title="Undo delivery first to edit"' : ''}><svg viewBox="0 0 24 24"><path d="M17 3l4 4-12 12H5v-4z"/><path d="M14 6l4 4"/></svg>Edit</button>
             <button class="btn-mini danger" id="dArchive" type="button"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>Close</button>`}
        ${nextAction ? `<button class="btn-mini gold" id="dStatus" type="button">${esc(nextAction.label)}</button>` : ''}
      </div>
    `;
    $$('[data-close]', card).forEach((b) => b.addEventListener('click', closeModal));
    const print = $('#dPrint'); if (print) print.addEventListener('click', () => printDoc(d));
    const edit = $('#dEdit'); if (edit) edit.addEventListener('click', () => { closeModal(); setTimeout(() => openEdit(d.id), 80); });
    const arc = $('#dArchive'); if (arc) arc.addEventListener('click', () => archiveDoc(d));
    const rst = $('#dRestore'); if (rst) rst.addEventListener('click', () => restoreDoc(d));
    const st = $('#dStatus'); if (st) st.addEventListener('click', () => changeStatus(d, nextAction.to));
  }

  function evItem(e) {
    const kind = e.kind;
    const label = ({ created: 'Document created', status: 'Status updated', delivered: 'Delivered', archived: 'Archived', restored: 'Restored' })[kind] || kind;
    return `<li>
      <span class="dot ${kind}"><svg viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></svg></span>
      <strong>${esc(label)}</strong>
      ${e.detail ? `<small>${esc(e.detail)}${e.admin_name ? ' · by ' + esc(e.admin_name) : ''}</small>` : (e.admin_name ? `<small>by ${esc(e.admin_name)}</small>` : '')}
      <time>${esc(fmtDateTime(e.created_at))}</time>
    </li>`;
  }

  async function changeStatus(d, to) {
    let delivered_to = null;
    if (to === 'delivered') {
      delivered_to = prompt('Name of the person collecting this?', d.customer.name);
      if (!delivered_to) return;
    }
    try {
      const r = await api(`/api/reception/documents/${d.id}/status`, { status: to, delivered_to });
      toast(`Marked as ${to}`, 'success');
      await load({ silent: true });
      renderDetail(r.document, (await api('/api/reception/documents/' + d.id)).events);
    } catch (err) { toast(err.message, 'error', { title: 'Could not update' }); }
  }
  async function archiveDoc(d) {
    const reason = prompt('Reason for archiving? (optional)', '') || '';
    try {
      await api(`/api/reception/documents/${d.id}/archive`, { reason });
      toast(`${d.doc_no} archived`, 'success');
      closeModal(); await load({ silent: true });
    } catch (err) { toast(err.message, 'error'); }
  }
  async function restoreDoc(d) {
    try {
      await api(`/api/reception/documents/${d.id}/restore`, {});
      toast(`${d.doc_no} restored`, 'success');
      closeModal(); await load({ silent: true });
    } catch (err) { toast(err.message, 'error'); }
  }

  /* ----------------------------------------------------------- Print */
  function printDoc(d) {
    const c = d.customer;
    const rows = d.items.map((it) => `<tr>
      <td>${esc(it.name)}${it.category || it.purity ? `<br><small style="color:#666">${esc([it.category, it.purity].filter(Boolean).join(' · '))}</small>` : ''}</td>
      <td>${it.weight_g || ''}</td>
      <td>${it.qty}</td>
      <td class="right">${inr.format(it.amount * it.qty)}</td>
    </tr>`).join('');
    let area = document.getElementById('printArea');
    if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
    area.innerHTML = `<h1 style="font-family:Georgia,serif">Sairam Jewelers</h1>
      <p style="color:#666;margin:4px 0 24px">Crafted in gold. Trusted for generations.</p>
      <div style="display:flex;justify-content:space-between;margin-bottom:16px">
        <div><strong>${esc(TYPE_LABEL[d.doc_type] || d.doc_type)}</strong><br>${esc(d.doc_no)}</div>
        <div style="text-align:right">${esc(fmtDateTime(d.created_at))}</div>
      </div>
      <div style="padding:12px;border:1px solid #ccc;margin-bottom:16px">
        <strong>${esc(c.name)}</strong><br>
        ${esc([fmtPhone(c.phone), c.email].filter(Boolean).join(' · '))}
      </div>
      <table><thead><tr><th>Item</th><th>Wt (g)</th><th>Qty</th><th class="right">Amount</th></tr></thead>
        <tbody>${rows}</tbody>
        <tfoot><tr><th colspan="3" class="right">Total</th><th class="right">${inr.format(d.total_amount)}</th></tr></tfoot>
      </table>
      ${d.notes ? `<p style="margin-top:16px"><strong>Notes:</strong> ${esc(d.notes)}</p>` : ''}
      <p style="margin-top:32px;color:#666;font-size:12px">Please retain this receipt until collection. All weights and amounts are indicative at the time of receipt.</p>`;
    window.print();
  }

  /* --------------------------------------------- Dashboard integration */
  window.SJReception = {
    activate() { if (!state.loaded) load(); else load({ silent: true }); },
    newCustomer() { openNewCustomer(); },
  };
})();
