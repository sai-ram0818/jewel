/* Showcase CMS: the ornaments customers see — create, edit, feature, retire. */
(function () {
  'use strict';
  const { api, toast, setLoading, shake, esc } = window.SJ;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

  const CATEGORIES = ['Ring', 'Necklace', 'Earrings', 'Bangles', 'Bracelet', 'Pendant', 'Mangal Sutra', 'Chain', 'Nose Pin', 'Anklet', 'Waist Belt', 'Coin / Bar'];
  const OCCASIONS = ['Everyday', 'Bridal', 'Festive', 'Office', 'Engagement', 'Anniversary', 'Gifting', 'Temple'];
  const GENDERS = ['Women', 'Men', 'Unisex', 'Kids'];
  const METALS = ['Yellow Gold', 'White Gold', 'Rose Gold', 'Platinum', 'Silver'];
  const PURITIES = ['24K', '22K', '18K', '14K', '950 Pt', '925 Silver'];
  const STONES = ['None', 'Natural Diamond', 'Lab-grown Diamond', 'Uncut / Polki', 'Ruby', 'Emerald', 'Sapphire', 'Pearl', 'Kundan', 'Cubic Zirconia'];
  const STATUSES = [['active', 'Live'], ['draft', 'Draft'], ['sold', 'Sold'], ['archived', 'Archived']];
  const STATUS_LABEL = Object.fromEntries(STATUSES);

  const state = { items: [], stats: null, status: '', q: '', loaded: false, timer: null };

  /* -------------------------------------------------------------- loading */
  async function load(opts = {}) {
    try {
      const qs = new URLSearchParams({ scope: state.status || 'all', q: state.q || '' }).toString();
      const r = await api('/api/showcase?' + qs);
      state.items = r.ornaments;
      state.stats = r.stats;
      state.loaded = true;
      render();
      if (!opts.silent) return;
    } catch (err) { toast(err.message, 'error', { title: 'Could not load showcase' }); }
  }

  function renderKpis() {
    const s = state.stats;
    if (!s) { $('#scKpis').innerHTML = ''; return; }
    const cards = [
      ['Ornaments', s.total, 'box'],
      ['Live', s.active, 'eye'],
      ['Drafts', s.draft, 'pen'],
      ['Featured', s.featured, 'star'],
    ];
    const ICONS = {
      box: '<path d="M21 16V8l-9-5-9 5v8l9 5z"/><path d="m3.3 7.5 8.7 5 8.7-5M12 22V12.5"/>',
      eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
      pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
      star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/>',
    };
    $('#scKpis').innerHTML = cards.map(([k, v, ic], i) => `<div class="rc-kpi">
      <span class="k">${k}</span>
      <span class="ic${i % 2 ? ' em' : ''}"><svg viewBox="0 0 24 24">${ICONS[ic]}</svg></span>
      <span class="v">${v}</span>
    </div>`).join('');
  }

  function render() {
    renderKpis();
    const nav = $('#navShowcase');
    if (nav && state.stats) nav.textContent = state.stats.active || '';

    if (!state.items.length) {
      $('#scGrid').innerHTML = `<div class="rc-empty" style="grid-column:1/-1">
        <svg viewBox="0 0 24 24"><path d="M3 9h18l-1.5 10.5a2 2 0 0 1-2 1.5H6.5a2 2 0 0 1-2-1.5z"/><path d="M8 9V6a4 4 0 0 1 8 0v3"/></svg>
        <strong>${state.q || state.status ? 'Nothing matches that filter' : 'Your showcase is empty'}</strong>
        <p>${state.q || state.status ? 'Try another search or status.' : 'Add your first ornament so customers have something to browse.'}</p>
      </div>`;
      return;
    }

    $('#scGrid').innerHTML = state.items.map((o) => `
      <article class="sc-card" data-id="${o.id}">
        <div class="sc-thumb">
          ${o.hero_url
            ? `<img src="${esc(o.hero_url)}" alt="${esc(o.name)}" loading="lazy">`
            : `<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/><path d="M2 9h20M10 3 8 9l4 12 4-12-2-6"/></svg>`}
          ${o.featured ? '<span class="sc-star" title="Featured">★</span>' : ''}
          <span class="badge sc-status ${esc(o.status)}">${esc(STATUS_LABEL[o.status] || o.status)}</span>
        </div>
        <div class="sc-body">
          <h4>${esc(o.name)}</h4>
          <p class="sc-meta">${esc([o.category, o.metal, o.purity].filter(Boolean).join(' · ') || 'No details yet')}</p>
          <p class="sc-price">${o.price_inr != null ? esc(inr.format(o.price_inr)) : '<span class="muted">Price on request</span>'}</p>
          <p class="sc-sub">${esc(o.sku ? 'SKU ' + o.sku : '')}${o.sku && o.stock != null ? ' · ' : ''}${o.stock != null ? esc(o.stock + ' in stock') : ''}</p>
        </div>
        <div class="sc-actions">
          <button type="button" class="row-btn edit" data-act="edit">
            <svg viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>Edit
          </button>
          <button type="button" class="row-btn ${o.featured ? 'restore' : ''}" data-act="feature" title="${o.featured ? 'Remove from featured' : 'Mark as featured'}">
            <svg viewBox="0 0 24 24"><path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z"/></svg>${o.featured ? 'Featured' : 'Feature'}
          </button>
          <button type="button" class="row-btn close" data-act="delete" title="Delete">
            <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14"/></svg>
          </button>
        </div>
      </article>`).join('');

    $$('#scGrid .sc-card').forEach((cardEl) => {
      const id = Number(cardEl.dataset.id);
      $$('[data-act]', cardEl).forEach((b) => b.addEventListener('click', () => {
        if (b.dataset.act === 'edit') openForm(state.items.find((x) => x.id === id));
        else if (b.dataset.act === 'feature') toggleFeature(id);
        else remove(id);
      }));
    });
  }

  async function toggleFeature(id) {
    const o = state.items.find((x) => x.id === id);
    if (!o) return;
    try {
      await api('/api/showcase/' + id, { ...payloadOf(o), featured: !o.featured }, 'PUT');
      await load({ silent: true });
      toast(o.featured ? 'Removed from featured' : 'Marked as featured', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not update' }); }
  }

  async function remove(id) {
    const o = state.items.find((x) => x.id === id);
    if (!o || !confirm(`Delete "${o.name}" from the showcase?\n\nThis cannot be undone.`)) return;
    try {
      await api('/api/showcase/' + id, null, 'DELETE');
      await load({ silent: true });
      toast('Ornament deleted', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not delete' }); }
  }

  function payloadOf(o) {
    return {
      name: o.name, sku: o.sku, category: o.category, collection: o.collection, occasion: o.occasion,
      gender: o.gender, metal: o.metal, purity: o.purity, weight_g: o.weight_g, stone_type: o.stone_type,
      stone_weight_ct: o.stone_weight_ct, certification: o.certification, price_inr: o.price_inr,
      making_charges_pct: o.making_charges_pct, stock: o.stock, description: o.description, care: o.care,
      tags: o.tags, status: o.status, featured: o.featured, sort_order: o.sort_order,
      hero_image_id: o.hero_image_id, image_ids: (o.images || []).map((i) => i.id),
    };
  }

  /* ------------------------------------------------------------ the modal */
  const modal = $('#rcModal');
  const card = $('#rcModalCard');
  function closeModal() {
    modal.hidden = true;
    document.body.style.overflow = '';
    document.removeEventListener('keydown', escClose);
  }
  function escClose(e) { if (e.key === 'Escape') closeModal(); }

  const opts = (list, cur, blank) =>
    (blank ? `<option value="">${blank}</option>` : '') +
    list.map((v) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(v)}</option>`).join('');

  async function openForm(existing) {
    const isEdit = !!existing;
    const o = existing || {};
    let imageIds = (o.images || []).map((i) => i.id);
    let heroId = o.hero_image_id || imageIds[0] || null;
    const library = await (window.SJPhotos ? window.SJPhotos.ensure() : Promise.resolve([]));

    card.className = 'modal-card wide extra-wide';
    card.innerHTML = `
      <div class="modal-head">
        <div>
          <h3 id="rcModalTitle">${isEdit ? 'Edit ornament' : 'Add ornament'}</h3>
          <p class="sub">${isEdit ? `Updating <strong>${esc(o.name)}</strong>` : 'Everything a customer needs to fall in love with the piece.'}</p>
        </div>
        <button class="modal-close" data-close aria-label="Close"><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
      </div>
      <form class="modal-body" id="scForm">
        <section class="f-section">
          <div class="f-section-head"><h4>1. The piece</h4><p>What it is and where it belongs in your catalogue.</p></div>
          <div class="form-grid">
            <div class="full"><label class="f-label" for="sName">Name *</label>
              <input id="sName" class="f-input" value="${esc(o.name || '')}" placeholder="e.g. Lotus Diamond Pendant" autocomplete="off"></div>
            <div><label class="f-label" for="sSku">SKU / design code</label>
              <input id="sSku" class="f-input" value="${esc(o.sku || '')}" placeholder="SJ-PD-0142" autocomplete="off"></div>
            <div><label class="f-label" for="sCat">Category</label>
              <select id="sCat" class="f-select">${opts(CATEGORIES, o.category, 'Select…')}</select></div>
            <div><label class="f-label" for="sColl">Collection</label>
              <input id="sColl" class="f-input" value="${esc(o.collection || '')}" placeholder="e.g. Nakshatra Bridal" autocomplete="off"></div>
            <div><label class="f-label" for="sOcc">Occasion</label>
              <select id="sOcc" class="f-select">${opts(OCCASIONS, o.occasion, 'Any occasion')}</select></div>
            <div><label class="f-label" for="sGender">Worn by</label>
              <select id="sGender" class="f-select">${opts(GENDERS, o.gender, 'Unspecified')}</select></div>
            <div><label class="f-label" for="sTags">Tags</label>
              <input id="sTags" class="f-input" value="${esc((o.tags || []).join(', '))}" placeholder="lightweight, daily wear" autocomplete="off"></div>
          </div>
        </section>

        <section class="f-section">
          <div class="f-section-head"><h4>2. Metal &amp; stones</h4><p>The specifications printed on the tag and certificate.</p></div>
          <div class="form-grid">
            <div><label class="f-label" for="sMetal">Metal</label>
              <select id="sMetal" class="f-select">${opts(METALS, o.metal, 'Select…')}</select></div>
            <div><label class="f-label" for="sPurity">Purity</label>
              <select id="sPurity" class="f-select">${opts(PURITIES, o.purity, 'Select…')}</select></div>
            <div><label class="f-label" for="sWeight">Gross weight (g)</label>
              <input id="sWeight" class="f-input" type="number" min="0" step="0.001" placeholder="0.000" value="${esc(o.weight_g ?? '')}"></div>
            <div><label class="f-label" for="sStone">Stone type</label>
              <select id="sStone" class="f-select">${opts(STONES, o.stone_type, 'Select…')}</select></div>
            <div><label class="f-label" for="sStoneCt">Stone weight (ct)</label>
              <input id="sStoneCt" class="f-input" type="number" min="0" step="0.001" placeholder="0.000" value="${esc(o.stone_weight_ct ?? '')}"></div>
            <div><label class="f-label" for="sCert">Certification</label>
              <input id="sCert" class="f-input" value="${esc(o.certification || '')}" placeholder="IGI / GIA / BIS hallmark no." autocomplete="off"></div>
          </div>
        </section>

        <section class="f-section">
          <div class="f-section-head"><h4>3. Price &amp; stock</h4><p>Leave the price blank to show "price on request".</p></div>
          <div class="form-grid">
            <div><label class="f-label" for="sPrice">Price (₹)</label>
              <input id="sPrice" class="f-input" type="number" min="0" step="1" placeholder="e.g. 84500" value="${esc(o.price_inr ?? '')}"></div>
            <div><label class="f-label" for="sMaking">Making charges (%)</label>
              <input id="sMaking" class="f-input" type="number" min="0" step="0.1" placeholder="e.g. 12" value="${esc(o.making_charges_pct ?? '')}"></div>
            <div><label class="f-label" for="sStock">Pieces in stock</label>
              <input id="sStock" class="f-input" type="number" min="0" step="1" value="${esc(o.stock ?? 1)}"></div>
            <div><label class="f-label" for="sStatus">Status</label>
              <select id="sStatus" class="f-select">
                ${STATUSES.map(([v, l]) => `<option value="${v}" ${(o.status || 'active') === v ? 'selected' : ''}>${l}</option>`).join('')}
              </select></div>
            <div><label class="f-label" for="sSort">Sort order</label>
              <input id="sSort" class="f-input" type="number" step="1" value="${esc(o.sort_order ?? 0)}"></div>
            <div><label class="f-label" for="sFeat">Featured</label>
              <label class="sc-check"><input id="sFeat" type="checkbox" ${o.featured ? 'checked' : ''}> Show near the top of the collection</label></div>
          </div>
        </section>

        <section class="f-section">
          <div class="f-section-head"><h4>4. Story &amp; care</h4><p>What the customer reads on the product page.</p></div>
          <div class="form-grid">
            <div class="full"><label class="f-label" for="sDesc">Description</label>
              <textarea id="sDesc" class="f-area" rows="3" placeholder="A hand-set lotus motif in 18K white gold…">${esc(o.description || '')}</textarea></div>
            <div class="full"><label class="f-label" for="sCare">Care instructions</label>
              <textarea id="sCare" class="f-area" rows="2" placeholder="Store separately, avoid perfume contact…">${esc(o.care || '')}</textarea></div>
          </div>
        </section>

        <section class="f-section">
          <div class="f-section-head"><h4>5. Photos</h4><p>Pick from the photo library. Click the star on a photo to make it the cover.</p></div>
          <div class="sc-picker" id="scPicker"></div>
          ${library.length ? '' : '<p class="f-hint">No photos in the library yet — upload some from the <strong>Upload photos</strong> page first.</p>'}
        </section>
      </form>
      <div class="modal-foot">
        <button class="btn-mini ghost" data-close type="button">Cancel</button>
        <button class="btn-mini gold" id="sSave" type="button">${isEdit ? 'Save changes' : 'Add to showcase'}</button>
      </div>`;

    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', escClose);
    $$('[data-close]', modal).forEach((b) => b.addEventListener('click', closeModal));

    function renderPicker() {
      $('#scPicker').innerHTML = library.map((u) => {
        const on = imageIds.includes(u.id);
        return `<button type="button" class="sc-pick${on ? ' on' : ''}${heroId === u.id ? ' hero' : ''}" data-id="${u.id}" title="${esc(u.caption || u.filename)}">
          <img src="${esc(u.url)}" alt="" loading="lazy">
          ${on ? `<span class="sc-pick-hero" data-hero="${u.id}" title="Make cover photo">★</span>` : ''}
        </button>`;
      }).join('');
      $$('#scPicker .sc-pick').forEach((b) => {
        b.addEventListener('click', (e) => {
          const id = Number(b.dataset.id);
          if (e.target.dataset.hero) { heroId = id; renderPicker(); return; }
          if (imageIds.includes(id)) {
            imageIds = imageIds.filter((x) => x !== id);
            if (heroId === id) heroId = imageIds[0] || null;
          } else {
            imageIds.push(id);
            if (!heroId) heroId = id;
          }
          renderPicker();
        });
      });
    }
    renderPicker();

    $('#sSave').addEventListener('click', async () => {
      const name = $('#sName').value.trim();
      if (!name) { shake($('#sName')); $('#sName').focus(); return; }
      const body = {
        name,
        sku: $('#sSku').value, category: $('#sCat').value, collection: $('#sColl').value,
        occasion: $('#sOcc').value, gender: $('#sGender').value, tags: $('#sTags').value,
        metal: $('#sMetal').value, purity: $('#sPurity').value, weight_g: $('#sWeight').value,
        stone_type: $('#sStone').value, stone_weight_ct: $('#sStoneCt').value, certification: $('#sCert').value,
        price_inr: $('#sPrice').value, making_charges_pct: $('#sMaking').value, stock: $('#sStock').value,
        status: $('#sStatus').value, sort_order: $('#sSort').value, featured: $('#sFeat').checked,
        description: $('#sDesc').value, care: $('#sCare').value,
        image_ids: imageIds, hero_image_id: heroId,
      };
      const btn = $('#sSave'); setLoading(btn, true);
      try {
        if (isEdit) await api('/api/showcase/' + o.id, body, 'PUT');
        else await api('/api/showcase', body);
        toast(`${name} ${isEdit ? 'updated' : 'added'}`, 'success', { title: 'Showcase updated' });
        closeModal();
        await load({ silent: true });
      } catch (err) { toast(err.message, 'error', { title: 'Could not save' }); }
      finally { setLoading(btn, false); }
    });

    setTimeout(() => $('#sName').focus(), 60);
  }

  /* ---------------------------------------------------------------- wiring */
  function init() {
    if (!$('#scGrid')) return;
    $('#scNew').addEventListener('click', () => openForm(null));
    $('#scRefresh').addEventListener('click', () => load());
    $$('#scStatusChips .rc-chip').forEach((c) => c.addEventListener('click', () => {
      $$('#scStatusChips .rc-chip').forEach((x) => x.setAttribute('aria-selected', String(x === c)));
      state.status = c.dataset.status;
      load();
    }));
    $('#scSearch').addEventListener('input', (e) => {
      clearTimeout(state.timer);
      const v = e.target.value;
      state.timer = setTimeout(() => { state.q = v; load(); }, 200);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.SJShowcase = { activate() { if (!state.loaded) load(); }, reload: load };
})();
