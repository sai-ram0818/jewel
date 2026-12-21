import { useCallback, useEffect, useRef, useState } from 'react';
import { api, apiForm, apiUrl } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading } from '../../components/Common.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';

const UNFILED = 'Unfiled';

export default function PhotoInbox() {
  const toast = useToast();
  const { refreshLabCounts } = useDash();
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState('');
  const [over, setOver] = useState(false);
  const [view, setView] = useState(null);     // folder being shown: null = all, '' = Unfiled
  const [target, setTarget] = useState('');   // folder new uploads go to
  const [picked, setPicked] = useState([]);
  const [moveTo, setMoveTo] = useState('');
  const [prefix, setPrefix] = useState('');
  const [start, setStart] = useState('1');
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try { setRes(await api('/api/photos/inbox' + (view === null ? '' : '?folder=' + encodeURIComponent(view)))); setPicked([]); }
    catch (e) { toast(e.message, 'error'); setRes({ total: 0, items: [], folders: [] }); }
  }, [toast, view]);
  useEffect(() => { load(); }, [load]);

  async function upload(files) {
    if (!files || !files.length) return;
    const form = new FormData();
    form.append('folder', target);
    [...files].forEach((f) => form.append('photos', f));
    setBusy(`Uploading ${files.length} photo(s)…`);
    try { const out = await apiForm('/api/photos/inbox', form); toast(`${out.total} photo(s) uploaded${target ? ' to ' + target : ''}.`, 'success'); } catch (e) { toast(e.message, 'error'); }
    setBusy('');
    refreshLabCounts();
    load();
  }
  async function del(id) {
    try { await api('/api/photos/' + id, null, 'DELETE'); refreshLabCounts(); load(); } catch (e) { toast(e.message, 'error'); }
  }
  async function move() {
    try { const r = await api('/api/photos/move', { ids: picked, folder: moveTo }); toast(`Moved ${r.moved} photo(s) to ${r.folder || UNFILED}.`, 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }
  async function rename() {
    if (view === null) { toast('Open one folder first, then rename its photos.', 'error'); return; }
    try {
      const r = await api('/api/photos/rename-in-order', { folder: view, prefix, start });
      toast(`Renamed ${r.renamed} photo(s): ${r.first} to ${r.last}.`, 'success'); load();
    } catch (e) { toast(e.message, 'error'); }
  }
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const dragOn = (e) => { e.preventDefault(); setOver(true); };
  const dragOff = (e) => { e.preventDefault(); setOver(false); };
  const folders = res && res.folders ? res.folders : [];
  const names = folders.map((f) => f.name).filter(Boolean);

  return (
    <>
      <div className="page-head"><h2>Photo inbox</h2><span className="count">{res ? res.total + ' shown' : '…'}</span></div>
      <div className="card" style={{ marginBottom: 12 }}>
        <label className="f-label" htmlFor="pi-target">Upload to (folder)</label>
        <input id="pi-target" className="f-input" list="pi-folders" placeholder="Unfiled, or type a new folder name" value={target} onChange={(e) => setTarget(e.target.value)} maxLength={60} />
        <datalist id="pi-folders">{names.map((n) => <option key={n} value={n} />)}</datalist>
      </div>
      <div className={`dropzone${over ? ' over' : ''}`} onDragEnter={dragOn} onDragOver={dragOn} onDragLeave={dragOff}
        onDrop={(e) => { dragOff(e); upload(e.dataTransfer.files); }}>
        <strong>Drop photos here</strong><p style={{ margin: '6px 0 12px' }}>or</p>
        <button className="btn-mini gold" onClick={() => fileRef.current.click()}>Choose pictures</button>
        <p className="f-hint" style={{ marginTop: 10 }}>A file named after a certificate number attaches itself automatically.</p>
        <input type="file" ref={fileRef} accept="image/*" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </div>
      <div className="card">
        <div className="chips" role="group" aria-label="Folders" style={{ marginBottom: 12 }}>
          <button className="chip sm" aria-selected={String(view === null)} onClick={() => setView(null)}>All</button>
          {folders.map((f) => (
            <button key={f.name || '_'} className="chip sm" aria-selected={String(view === f.name)} onClick={() => setView(f.name)}>{f.name || UNFILED} · {f.count}</button>
          ))}
        </div>
        {res && res.items.length > 0 && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 12 }}>
            <div><label className="f-label">Move {picked.length || 'selected'} to</label>
              <input className="f-input" list="pi-folders" placeholder="Folder (empty = Unfiled)" value={moveTo} onChange={(e) => setMoveTo(e.target.value)} /></div>
            <button className="btn-mini" disabled={!picked.length} onClick={move}>Move</button>
            <span style={{ flex: 1 }} />
            <div><label className="f-label">Rename in order</label>
              <input className="f-input" placeholder="Name, e.g. Ring-" value={prefix} onChange={(e) => setPrefix(e.target.value)} /></div>
            <div style={{ width: 90 }}><label className="f-label">Start at</label>
              <input className="f-input" inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} /></div>
            <button className="btn-mini" disabled={!prefix.trim() || view === null} onClick={rename} title={view === null ? 'Open one folder first' : ''}>Rename</button>
          </div>
        )}
        {busy ? <Loading label={busy} /> : !res ? <Loading /> : !res.items.length
          ? <Empty title="The inbox is empty" note="Drop photos above to stage them for certificates." />
          : (
            <div className="inbox-grid">{res.items.map((p) => (
              <div className="inbox-item" key={p.id} style={{ position: 'relative' }}>
                <label style={{ position: 'absolute', margin: 6 }}><input type="checkbox" aria-label="Select photo" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} /></label>
                <img src={apiUrl(p.thumb || p.url)} alt="" />
                <div className="cap"><span title={p.folder || UNFILED}>{(p.original_name || '').slice(0, 18) || '#' + p.id}</span>
                  <button className="linkish" onClick={() => del(p.id)}>Delete</button></div>
              </div>
            ))}</div>
          )}
      </div>
    </>
  );
}
