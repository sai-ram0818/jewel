/* Upload photos: shared image library for the store. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, apiUrl } from '../../lib/api.js';
import Icon from '../../components/Icon.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { useModal } from '../../components/Modal.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';

const fmtSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

const readFile = (file) => new Promise((resolve, reject) => {
  const fr = new FileReader();
  fr.onload = () => resolve(fr.result);
  fr.onerror = () => reject(new Error('Could not read ' + file.name));
  fr.readAsDataURL(file);
});

function Tile({ u, onRemove, onCaption }) {
  const [cap, setCap] = useState(u.caption || '');
  return (
    <figure className="ph-tile">
      <a className="ph-img" href={apiUrl(u.url)} target="_blank" rel="noopener noreferrer">
        <img src={apiUrl(u.url)} alt={u.caption || u.filename} loading="lazy" />
      </a>
      <figcaption>
        <input className="ph-cap" value={cap} placeholder="Add a caption…" aria-label="Caption"
          onChange={(e) => setCap(e.target.value)} onBlur={() => onCaption(u.id, cap)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        <small>{fmtSize(u.size)} · {fmtWhen(u.uploaded_at)}{u.uploaded_by_name ? ' · ' + u.uploaded_by_name : ''}</small>
      </figcaption>
      <button type="button" className="ph-del" aria-label="Delete photo" title="Delete" onClick={() => onRemove(u)}>
        <Icon name="trash" />
      </button>
    </figure>
  );
}

export default function Photos() {
  const toast = useToast();
  const modal = useModal();
  const { setCount } = useDash();
  const [uploads, setUploads] = useState([]);
  const [q, setQ] = useState('');
  const [qInput, setQInput] = useState('');
  const [over, setOver] = useState(false);
  const fileRef = useRef(null);

  const load = useCallback(async () => {
    try { setUploads((await api('/api/uploads')).uploads); } catch (err) { toast(err.message, 'error', { title: 'Could not load photos' }); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setCount('photos', uploads.length); }, [uploads.length, setCount]);
  useEffect(() => { const t = setTimeout(() => setQ(qInput), 140); return () => clearTimeout(t); }, [qInput]);

  const term = q.trim().toLowerCase();
  const list = term ? uploads.filter((u) => (u.caption || '').toLowerCase().includes(term) || u.filename.toLowerCase().includes(term)) : uploads;

  async function saveCaption(id, caption) {
    const u = uploads.find((x) => x.id === id);
    if (!u || (u.caption || '') === caption.trim()) return;
    try {
      await api('/api/uploads/' + id, { caption }, 'PUT');
      setUploads((l) => l.map((x) => (x.id === id ? { ...x, caption: caption.trim() || null } : x)));
      toast('Caption saved', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not save caption' }); }
  }

  async function remove(u) {
    const ok = await modal.confirm('Delete this photo permanently?', u.caption || u.filename, 'Delete', true);
    if (!ok) return;
    try {
      await api('/api/uploads/' + u.id, null, 'DELETE');
      setUploads((l) => l.filter((x) => x.id !== u.id));
      toast('Photo deleted', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not delete' }); }
  }

  async function upload(files) {
    const pics = [...files].filter((f) => f.type.startsWith('image/'));
    if (!pics.length) { toast('Please choose image files.', 'error'); return; }
    let ok = 0;
    for (const f of pics) {
      try {
        const dataUrl = await readFile(f);
        const r = await api('/api/uploads', { dataUrl, caption: f.name.replace(/\.[^.]+$/, '') });
        setUploads((l) => [r.upload, ...l]);
        ok += 1;
      } catch (err) { toast(`${f.name}: ${err.message}`, 'error', { title: 'Upload failed' }); }
    }
    if (ok) toast(`${ok} photo${ok === 1 ? '' : 's'} uploaded`, 'success', { title: 'Library updated' });
  }

  const dragOn = (e) => { e.preventDefault(); setOver(true); };
  const dragOff = (e) => { e.preventDefault(); setOver(false); };

  return (
    <>
      <header className="rc-hero ph-hero">
        <div className="rc-hero-text">
          <p className="rc-eyebrow">Photo library</p>
          <h2>Upload and keep every store photograph in one place</h2>
          <p className="rc-hero-sub">Drop in product shots, counter photos or certificates. Anything here can be attached to a showcase piece.</p>
        </div>
        <div className="rc-hero-actions">
          <button className="btn-mini gold large" type="button" onClick={() => fileRef.current.click()}><Icon name="upload" />Upload photos</button>
          <button className="btn-mini large" type="button" onClick={load}><Icon name="refresh" />Refresh</button>
        </div>
      </header>
      <input type="file" ref={fileRef} accept="image/*" multiple hidden
        onChange={(e) => { if (e.target.files.length) upload(e.target.files); e.target.value = ''; }} />
      <div className="card ph-card">
        <div className="rc-filters">
          <div className="search rc-search">
            <Icon name="search" />
            <input type="search" placeholder="Search by caption or file name…" aria-label="Search photos" value={qInput} onChange={(e) => setQInput(e.target.value)} />
          </div>
          <span className="muted">{uploads.length ? `${list.length} of ${uploads.length} photo${uploads.length === 1 ? '' : 's'}` : ''}</span>
        </div>
        <div className={`ph-drop${over ? ' over' : ''}`} onClick={() => fileRef.current.click()}
          onDragEnter={dragOn} onDragOver={dragOn} onDragLeave={dragOff}
          onDrop={(e) => { dragOff(e); if (e.dataTransfer.files.length) upload(e.dataTransfer.files); }}>
          <Icon name="photo" />
          <strong>Drag photos here</strong>
          <p>or click to browse · JPG, PNG, WEBP, GIF or AVIF up to 10 MB</p>
        </div>
        <div className="ph-grid">
          {list.length ? list.map((u) => <Tile key={u.id} u={u} onRemove={remove} onCaption={saveCaption} />) : (
            <div className="rc-empty" style={{ gridColumn: '1/-1' }}>
              <Icon name="photo" />
              <strong>{q ? 'No photos match that search' : 'No photos yet'}</strong>
              <p>{q ? 'Try a different caption or file name.' : 'Upload your first product shot to start the library.'}</p>
            </div>
          )}
        </div>
      </div>
    </>
  );
}
