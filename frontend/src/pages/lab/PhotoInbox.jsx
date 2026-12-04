import { useCallback, useEffect, useRef, useState } from 'react';
import { api, apiForm, apiUrl } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading } from '../../components/Common.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';

export default function PhotoInbox() {
  const toast = useToast();
  const { refreshLabCounts } = useDash();
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState('');
  const [over, setOver] = useState(false);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try { setRes(await api('/api/photos/inbox')); } catch (e) { toast(e.message, 'error'); setRes({ total: 0, items: [] }); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  async function upload(files) {
    if (!files || !files.length) return;
    const form = new FormData();
    [...files].forEach((f) => form.append('photos', f));
    setBusy(`Uploading ${files.length} photo(s)…`);
    try { const out = await apiForm('/api/photos/inbox', form); toast(`${out.total} photo(s) uploaded.`, 'success'); } catch (e) { toast(e.message, 'error'); }
    setBusy('');
    refreshLabCounts();
    load();
  }
  async function del(id) {
    try { await api('/api/photos/' + id, null, 'DELETE'); refreshLabCounts(); load(); } catch (e) { toast(e.message, 'error'); }
  }
  const dragOn = (e) => { e.preventDefault(); setOver(true); };
  const dragOff = (e) => { e.preventDefault(); setOver(false); };

  return (
    <>
      <div className="page-head"><h2>Photo inbox</h2><span className="count">{res ? res.total + ' unassigned' : '…'}</span></div>
      <div className={`dropzone${over ? ' over' : ''}`} onDragEnter={dragOn} onDragOver={dragOn} onDragLeave={dragOff}
        onDrop={(e) => { dragOff(e); upload(e.dataTransfer.files); }}>
        <strong>Drop photos here</strong><p style={{ margin: '6px 0 12px' }}>or</p>
        <button className="btn-mini gold" onClick={() => fileRef.current.click()}>Choose files</button>
        <p className="f-hint" style={{ marginTop: 10 }}>A file named after a certificate number attaches itself automatically.</p>
        <input type="file" ref={fileRef} accept="image/*" multiple hidden onChange={(e) => { upload(e.target.files); e.target.value = ''; }} />
      </div>
      <div className="card">
        {busy ? <Loading label={busy} /> : !res ? <Loading /> : !res.items.length
          ? <Empty title="The inbox is empty" note="Drop photos above to stage them for certificates." />
          : (
            <div className="inbox-grid">{res.items.map((p) => (
              <div className="inbox-item" key={p.id}>
                <img src={apiUrl(p.thumb || p.url)} alt="" />
                <div className="cap"><span>{(p.original_name || '').slice(0, 18) || '#' + p.id}</span>
                  <button className="linkish" onClick={() => del(p.id)}>Delete</button></div>
              </div>
            ))}</div>
          )}
      </div>
    </>
  );
}
