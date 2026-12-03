/* Upload photos: shared image library for the store. */
(function () {
  'use strict';
  const { api, toast, esc } = window.SJ;
  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];

  const state = { uploads: [], q: '', loaded: false };

  const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

  async function load() {
    try {
      const r = await api('/api/uploads');
      state.uploads = r.uploads;
      state.loaded = true;
      render();
    } catch (err) { toast(err.message, 'error', { title: 'Could not load photos' }); }
  }

  function visible() {
    const q = state.q.trim().toLowerCase();
    if (!q) return state.uploads;
    return state.uploads.filter((u) => (u.caption || '').toLowerCase().includes(q) || u.filename.toLowerCase().includes(q));
  }

  function render() {
    const list = visible();
    $('#phCount').textContent = state.uploads.length
      ? `${list.length} of ${state.uploads.length} photo${state.uploads.length === 1 ? '' : 's'}`
      : '';
    const nav = $('#navPhotos');
    if (nav) nav.textContent = state.uploads.length || '';

    if (!list.length) {
      $('#phGrid').innerHTML = `<div class="rc-empty" style="grid-column:1/-1">
        <svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.8"/><path d="m21 15-5-5L5 21"/></svg>
        <strong>${state.q ? 'No photos match that search' : 'No photos yet'}</strong>
        <p>${state.q ? 'Try a different caption or file name.' : 'Upload your first product shot to start the library.'}</p>
      </div>`;
      return;
    }

    $('#phGrid').innerHTML = list.map((u) => `
      <figure class="ph-tile" data-id="${u.id}">
        <a class="ph-img" href="${esc(u.url)}" target="_blank" rel="noopener">
          <img src="${esc(u.url)}" alt="${esc(u.caption || u.filename)}" loading="lazy">
        </a>
        <figcaption>
          <input class="ph-cap" value="${esc(u.caption || '')}" placeholder="Add a caption…" aria-label="Caption">
          <small>${esc(fmtSize(u.size))} · ${esc(fmtWhen(u.uploaded_at))}${u.uploaded_by_name ? ' · ' + esc(u.uploaded_by_name) : ''}</small>
        </figcaption>
        <button type="button" class="ph-del" aria-label="Delete photo" title="Delete">
          <svg viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6M5 6l1 14a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-14"/></svg>
        </button>
      </figure>`).join('');

    $$('#phGrid .ph-tile').forEach((tile) => {
      const id = Number(tile.dataset.id);
      $('.ph-del', tile).addEventListener('click', () => remove(id));
      const cap = $('.ph-cap', tile);
      cap.addEventListener('change', () => saveCaption(id, cap.value));
    });
  }

  async function saveCaption(id, caption) {
    const u = state.uploads.find((x) => x.id === id);
    if (!u || (u.caption || '') === caption.trim()) return;
    try {
      await api('/api/uploads/' + id, { caption }, 'PUT');
      u.caption = caption.trim() || null;
      toast('Caption saved', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not save caption' }); }
  }

  async function remove(id) {
    const u = state.uploads.find((x) => x.id === id);
    if (!u) return;
    if (!confirm(`Delete this photo permanently?\n\n${u.caption || u.filename}`)) return;
    try {
      await api('/api/uploads/' + id, null, 'DELETE');
      state.uploads = state.uploads.filter((x) => x.id !== id);
      render();
      toast('Photo deleted', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not delete' }); }
  }

  const readFile = (file) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => reject(new Error('Could not read ' + file.name));
    fr.readAsDataURL(file);
  });

  async function upload(files) {
    const pics = [...files].filter((f) => f.type.startsWith('image/'));
    if (!pics.length) { toast('Please choose image files.', 'error'); return; }
    let ok = 0;
    for (const f of pics) {
      try {
        const dataUrl = await readFile(f);
        const r = await api('/api/uploads', { dataUrl, caption: f.name.replace(/\.[^.]+$/, '') });
        state.uploads.unshift(r.upload);
        ok++;
        render();
      } catch (err) { toast(`${f.name}: ${err.message}`, 'error', { title: 'Upload failed' }); }
    }
    if (ok) toast(`${ok} photo${ok === 1 ? '' : 's'} uploaded`, 'success', { title: 'Library updated' });
  }

  /* ---------------------------------------------------------------- wiring */
  function init() {
    const drop = $('#phDrop');
    const file = $('#phFile');
    if (!drop) return;

    $('#phUploadBtn').addEventListener('click', () => file.click());
    drop.addEventListener('click', () => file.click());
    file.addEventListener('change', () => { if (file.files.length) upload(file.files); file.value = ''; });
    $('#phRefresh').addEventListener('click', load);

    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); drop.classList.add('over');
    }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => {
      e.preventDefault(); drop.classList.remove('over');
    }));
    drop.addEventListener('drop', (e) => { if (e.dataTransfer.files.length) upload(e.dataTransfer.files); });

    let t = null;
    $('#phSearch').addEventListener('input', (e) => {
      clearTimeout(t);
      const v = e.target.value;
      t = setTimeout(() => { state.q = v; render(); }, 140);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.SJPhotos = {
    activate() { if (!state.loaded) load(); },
    reload: load,
    list: () => state.uploads,
    ensure: async () => { if (!state.loaded) await load(); return state.uploads; },
  };
})();
