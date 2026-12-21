/* Finish certificate page with the Description Builder and photo tools. */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, apiForm, apiUrl } from '../../lib/api.js';
import { num, wt3 } from '../../lib/format.js';
import Combo from '../../components/Combo.jsx';
import ReportCard, { cardData } from '../../components/ReportCard.jsx';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading, StatusPill } from '../../components/Common.jsx';
import { useDash, useLab } from '../../layouts/DashboardLayout.jsx';

const STONES = ['Natural Diamonds', 'Lab Grown Diamonds', 'Moissanite', 'Cubic Zirconia'];
const POLISH = ['', 'Partly Rhodium Plated', 'Rhodium Plated'];
const METALS = ['Yellow Gold', 'White Gold', 'Rose Gold', 'Gold', 'Platinum', 'Silver', 'Two Tone Gold'];

function Opts({ values }) {
  return values.map((v) => <option key={v} value={v}>{v === '' ? '— none —' : v}</option>);
}

function InboxPicker({ certId, close, onPicked }) {
  const toast = useToast();
  const [items, setItems] = useState(null);
  useEffect(() => { api('/api/photos/inbox').then((r) => setItems(r.items), () => setItems([])); }, []);
  async function pick(p) {
    try {
      const out = await api(`/api/certificates/${certId}/photo/from-inbox`, { photo_id: p.id });
      close(); onPicked(out.photo); toast('Photo saved.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title="Photos in the inbox" onClose={close}>
      {!items ? <Loading /> : !items.length ? <Empty title="The inbox is empty" note="Upload photos from the sidebar first." /> : (
        <div className="inbox-grid">{items.map((p) => (
          <button className="inbox-item" type="button" key={p.id} onClick={() => pick(p)}>
            <img src={apiUrl(p.thumb || p.url)} alt="" /><span className="cap">{p.original_name || '#' + p.id}</span>
          </button>
        ))}</div>
      )}
    </ModalFrame>
  );
}

function CropModal({ photo, close, onDone }) {
  const toast = useToast();
  const [img, setImg] = useState(null);
  const [rotate, setRotate] = useState(0);
  const [box, setBox] = useState(null); // crop box in pixels of the (rotated) image
  const [busy, setBusy] = useState(false);
  const canvasRef = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = apiUrl(photo.url) + (photo.url.includes('?') ? '&' : '?') + 'crop=' + Date.now();
  }, [photo.url]);

  const swap = rotate === 90 || rotate === 270;
  const rw = img ? (swap ? img.naturalHeight : img.naturalWidth) : 0;
  const rh = img ? (swap ? img.naturalWidth : img.naturalHeight) : 0;
  const maxW = Math.min(560, window.innerWidth - 90), maxH = Math.round(window.innerHeight * 0.5);
  const scale = rw ? Math.min(maxW / rw, maxH / rh, 1) : 1;
  const dw = Math.round(rw * scale), dh = Math.round(rh * scale);

  // reset the box to the whole image whenever the image or its rotation changes
  useEffect(() => { if (rw) setBox({ x: 0, y: 0, w: rw, h: rh }); }, [rw, rh]);

  useEffect(() => {
    const c = canvasRef.current;
    if (!img || !c) return;
    c.width = dw; c.height = dh;
    const g = c.getContext('2d');
    g.save();
    g.translate(dw / 2, dh / 2);
    g.rotate((rotate * Math.PI) / 180);
    const iw = img.naturalWidth * scale, ih = img.naturalHeight * scale;
    g.drawImage(img, -iw / 2, -ih / 2, iw, ih);
    g.restore();
  }, [img, rotate, dw, dh, scale]);

  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const MIN = 20;

  function down(e, mode) {
    e.preventDefault(); e.stopPropagation();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { mode, sx: e.clientX, sy: e.clientY, b: { ...box } };
  }
  function move(e) {
    const d = drag.current; if (!d) return;
    const dx = (e.clientX - d.sx) / scale, dy = (e.clientY - d.sy) / scale;
    let { x, y, w, h } = d.b;
    if (d.mode === 'move') {
      x = clamp(x + dx, 0, rw - w); y = clamp(y + dy, 0, rh - h);
    } else {
      let x2 = x + w, y2 = y + h;
      if (d.mode.includes('w')) x = clamp(x + dx, 0, x2 - MIN);
      if (d.mode.includes('e')) x2 = clamp(x2 + dx, x + MIN, rw);
      if (d.mode.includes('n')) y = clamp(y + dy, 0, y2 - MIN);
      if (d.mode.includes('s')) y2 = clamp(y2 + dy, y + MIN, rh);
      w = x2 - x; h = y2 - y;
    }
    setBox({ x, y, w, h });
  }
  const up = () => { drag.current = null; };

  const num = (k) => (e) => {
    const n = Number(e.target.value) || 0;
    const b = { ...box, [k]: n };
    b.x = clamp(b.x, 0, rw - MIN); b.y = clamp(b.y, 0, rh - MIN);
    b.w = clamp(b.w, MIN, rw - b.x); b.h = clamp(b.h, MIN, rh - b.y);
    setBox(b);
  };

  async function go() {
    setBusy(true);
    const full = box.x === 0 && box.y === 0 && Math.round(box.w) === rw && Math.round(box.h) === rh;
    try {
      const out = await api(`/api/photos/${photo.id}/crop`, {
        x: full ? 0 : Math.round(box.x), y: full ? 0 : Math.round(box.y),
        w: full ? 0 : Math.round(box.w), h: full ? 0 : Math.round(box.h), rotate,
      });
      close(); onDone(out.photo); toast('Photo updated.', 'success');
    } catch (e) { setBusy(false); toast(e.message, 'error'); }
  }

  const H = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
  const pos = { nw: [0, 0], n: [.5, 0], ne: [1, 0], e: [1, .5], se: [1, 1], s: [.5, 1], sw: [0, 1], w: [0, .5] };
  const cur = { nw: 'nwse', se: 'nwse', ne: 'nesw', sw: 'nesw', n: 'ns', s: 'ns', e: 'ew', w: 'ew' };
  const bx = box ? { l: box.x * scale, t: box.y * scale, w: box.w * scale, h: box.h * scale } : null;

  return (
    <ModalFrame title="Crop / rotate" onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" disabled={busy || !box} onClick={go}>Apply</button></>}>
      {!img ? <Loading /> : (
        <>
          <p className="f-hint" style={{ marginTop: 0 }}>Drag the box to move it, drag its edges or corners to resize.</p>
          <div style={{ display: 'flex', justifyContent: 'center', margin: '12px 0' }}>
            <div style={{ position: 'relative', width: dw, height: dh, touchAction: 'none', userSelect: 'none' }}
              onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
              <canvas ref={canvasRef} style={{ display: 'block', width: dw, height: dh }} />
              {bx && (
                <>
                  <div style={{ position: 'absolute', left: bx.l, top: bx.t, width: bx.w, height: bx.h, border: '2px solid #fff',
                    boxShadow: '0 0 0 9999px rgba(0,0,0,.55)', cursor: 'move', boxSizing: 'border-box' }}
                    onPointerDown={(e) => down(e, 'move')} />
                  {H.map((m) => (
                    <div key={m} onPointerDown={(e) => down(e, m)}
                      style={{ position: 'absolute', width: 14, height: 14, background: '#fff', border: '1px solid #333', borderRadius: 2,
                        left: bx.l + bx.w * pos[m][0] - 7, top: bx.t + bx.h * pos[m][1] - 7, cursor: cur[m] + '-resize' }} />
                  ))}
                </>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', marginBottom: 12 }}>
            <button className="btn-mini" type="button" onClick={() => setRotate((rotate + 270) % 360)}>⟲ Rotate left</button>
            <button className="btn-mini" type="button" onClick={() => setRotate((rotate + 90) % 360)}>Rotate right ⟳</button>
            <button className="btn-mini" type="button" onClick={() => setBox({ x: 0, y: 0, w: rw, h: rh })}>Reset crop</button>
          </div>
          {box && (
            <div className="form-grid">
              <div><label className="f-label">Left (x)</label><input className="f-input" type="number" value={Math.round(box.x)} onChange={num('x')} /></div>
              <div><label className="f-label">Top (y)</label><input className="f-input" type="number" value={Math.round(box.y)} onChange={num('y')} /></div>
              <div><label className="f-label">Width</label><input className="f-input" type="number" value={Math.round(box.w)} onChange={num('w')} /></div>
              <div><label className="f-label">Height</label><input className="f-input" type="number" value={Math.round(box.h)} onChange={num('h')} /></div>
            </div>
          )}
        </>
      )}
    </ModalFrame>
  );
}

function FinishForm({ data }) {
  const toast = useToast();
  const modal = useModal();
  const nav = useNavigate();
  const { me } = useLab();
  const { refreshLabCounts } = useDash();
  const c = data.certificate;
  const notes = data.receipt_notes || {};
  const sug = data.suggestions || {};
  const b0 = data.builder_state || {};
  const [photo, setPhotoState] = useState(data.photo);
  const [photoV, setPhotoV] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [f, setF] = useState({
    description: c.description || '', shape_cut: c.shape_cut || '', total_est_weight: c.total_est_weight || '',
    color: c.color || '', clarity: c.clarity || '', comments: c.comments || '', report_format: c.report_format || 'CC', qr_url: c.qr_url || '',
    amount: c.amount != null ? String(Number(c.amount)) : '',
  });
  const [b, setB] = useState({
    metal: b0.metal || '', item: b0.item || '', polish: b0.polish || '', weight_g: wt3(b0.weight_g), pcs: b0.pcs != null ? String(b0.pcs) : '',
    stone: b0.stone || '', gem_count: b0.gem_count != null ? String(b0.gem_count) : '', colored_count: b0.colored_count != null ? String(b0.colored_count) : '', ct_wt: num(b0.ct_wt),
  });
  // Values typed when the certificate was created are shown as plain text, not asked for again; "Change" reopens the box.
  const had = useRef({ amount: c.amount != null && c.amount !== '', weight: b0.weight_g != null && b0.weight_g !== '' }).current;
  const [reopen, setReopen] = useState({ amount: false, weight: false });
  const [wandMissing, setWandMissing] = useState(null);
  const [busy, setBusy] = useState('');
  const [warnings, setWarnings] = useState(null);
  const [finishError, setFinishError] = useState('');
  const feedbackRef = useRef(null);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);
  const setPhoto = (p) => { setPhotoState(p); setPhotoV(Date.now()); };
  const sf = (k) => (v) => setF((s) => ({ ...s, [k]: v }));
  const inF = (k) => (e) => sf(k)(e.target.value);
  const inB = (k) => (e) => setB((s) => ({ ...s, [k]: e.target.value }));
  const fields = () => ({ ...f, builder_state: { ...b, weight_g: wt3(b.weight_g) } });

  const noteRows = [['Report type', notes.report_type], ['Report number', notes.report_number], ['Report serial', notes.report_serial], ['Pcs', notes.pcs],
    ['Ct wt', notes.ctwt], ['Metal', notes.metal], ['Weight', notes.weight], ['Description', notes.description], ['Style', notes.style]]
    .filter((r) => r[1] !== undefined && r[1] !== null && r[1] !== '');

  function useTemplate(text) {
    const style = (notes.style || '').trim();
    sf('comments')(style && /Style #$/.test(text) ? text + ' ' + style : text);
  }

  async function wand() {
    setBusy('wand');
    setWandMissing(null);
    try {
      const out = await api('/api/description/build', { certificate_id: c.id, inputs: { ...b, weight_g: wt3(b.weight_g) }, current: { shape_cut: f.shape_cut, comments: f.comments, total_est_weight: f.total_est_weight } });
      setF((s) => ({ ...s, description: out.description, shape_cut: out.shape_cut || s.shape_cut, total_est_weight: out.total_est_weight || s.total_est_weight, comments: out.comments }));
      setB((x) => ({ ...x, weight_g: wt3(x.weight_g) }));
      toast('Description built.', 'success');
    } catch (e) {
      const miss = e.data && e.data.details && e.data.details.missing;
      if (miss && miss.length) setWandMissing(miss); else toast(e.message, 'error');
    }
    setBusy('');
  }
  async function draft() {
    setBusy('draft');
    try { await api('/api/certificates/' + c.id, fields(), 'PATCH'); toast('Draft saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
    setBusy('');
  }
  const showFeedback = () => setTimeout(() => feedbackRef.current && feedbackRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' }), 60);
  async function finish(force) {
    setFinishError('');
    if (String(f.description || '').trim().length < 10) {
      setWarnings(null);
      setFinishError('The description needs at least 10 characters. Type it, or use the description builder below and press its wand button.');
      showFeedback();
      return;
    }
    setBusy('finish');
    try {
      const res = await api(`/api/certificates/${c.id}/finish`, force ? { ...fields(), force: true } : fields());
      if (res.needs_confirmation) { setWarnings(res.warnings); showFeedback(); }
      else if (res.ok) { setWarnings(null); setResult(res); refreshLabCounts(); window.scrollTo({ top: 0, behavior: 'smooth' }); }
      else { setFinishError('The certificate could not be finished. Please try again.'); showFeedback(); }
    } catch (e) {
      const msg = e && e.message ? e.message : 'Something went wrong.';
      setFinishError(/failed to fetch|networkerror|load failed/i.test(msg) ? 'Could not reach the server. Check the internet connection and try again.' : msg);
      toast(msg, 'error');
      showFeedback();
    }
    setBusy('');
  }
  async function whatsapp() {
    try { const r = await api(`/api/certificates/${c.id}/share/whatsapp`, {}); window.open(r.url, '_blank'); } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    if (!(await modal.confirm('Delete certificate?', `${c.cert_no} will disappear from lists and its public page.`, 'Delete', true))) return;
    try { await api('/api/certificates/' + c.id, null, 'DELETE'); toast('Certificate deleted.', 'success'); refreshLabCounts(); nav('/dashboard/certs'); } catch (e) { toast(e.message, 'error'); }
  }
  async function upload(file) {
    const form = new FormData();
    form.append('photo', file);
    setUploading(true);
    try { const out = await apiForm(`/api/certificates/${c.id}/photo`, form); setPhoto(out.photo); toast('Photo saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
    setUploading(false);
  }
  async function enhance() {
    setBusy('enhance');
    try { const out = await api(`/api/photos/${photo.id}/enhance`, { whiten: true }); setPhoto(out.photo); toast('Photo enhanced.', 'success'); } catch (e) { toast(e.message, 'error'); }
    setBusy('');
  }

  const isFinished = !!result || c.status === 'finished';
  const certHref = '/view/' + encodeURIComponent(c.cert_no) + (isFinished ? '' : '?preview=1');
  const cardHref = '/card/' + encodeURIComponent(c.cert_no) + '?print=1' + (isFinished ? '' : '&preview=1');
  const reportPdf = apiUrl(`/api/certificates/${c.id}/report.pdf`);
  // The card as it will print, straight from what is typed above (unsaved edits included).
  const live = cardData({ ...c, ...f, photo_url: photo && photo.url + (photoV ? '?v=' + photoV : ''), lab: { member_badge: data.member_badge } });
  return (
    <>
      <div className="finish-head">
        <div><h2>{data.heading || 'Finish'}</h2>
          <p className="codes"><b>{c.cert_no}</b> {c.long_code}{c.item_code ? <> · <b>{c.item_code}</b></> : null} · <a href={certHref} target="_blank" rel="noopener noreferrer">view</a> · {c.customer.name}</p></div>
        <span style={{ flex: 1 }} />
        <div className="page-actions"><StatusPill status={c.status} /><Link className="btn-mini" to="/dashboard/certs">Back to list</Link></div>
      </div>

      {result && (
        <div className="finish-result">
          <h3>Certificate Finished!</h3>
          <p className="short">Report no. {result.cert_no} · Short code <b>{result.serial_no}</b></p>
          <div className="acts-groups">
            <div className="acts" role="group" aria-label="Certificate">
              <a className="btn-mini gold" href={certHref} target="_blank" rel="noopener noreferrer">View certificate</a>
              <a className="btn-mini" href={apiUrl(`/api/certificates/${c.id}/card.pdf?download=1`)}>Download PDF</a>
              <a className="btn-mini" href={apiUrl(`/api/certificates/${c.id}/card.jpg`)}>Download JPEG</a>
              <Link className="btn-mini" to={'/dashboard/print/' + result.serial_no}>Print</Link>
            </div>
            <div className="acts" role="group" aria-label="Next">
              <button className="btn-mini" onClick={() => nav('/dashboard/certs?new=1')}>New certificate</button>
              <button className="btn-mini" onClick={() => setResult(null)}>Edit again</button>
            </div>
            <div className="acts" role="group" aria-label="More">
              <a className="btn-mini" href={reportPdf + '?download=1'} target="_blank" rel="noopener noreferrer">Full report PDF</a>
              <button className="btn-mini" onClick={whatsapp}>Send on WhatsApp</button>
            </div>
          </div>
        </div>
      )}

      <div className="finish-grid">
        <div>
          <div className="card">
            <div className="photo-box">
              {uploading ? <span className="ph"><span className="spin" /></span>
                : photo ? <img src={apiUrl(photo.url) + (photoV ? '?v=' + photoV : '')} alt="" /> : <span className="ph">Image missing</span>}
            </div>
            <div className="photo-actions">
              <button className="btn-mini" onClick={() => fileRef.current.click()}>Replace image</button>
              <button className="btn-mini" onClick={() => modal.open(({ close }) => <InboxPicker certId={c.id} close={close} onPicked={(p) => { setPhoto(p); refreshLabCounts(); }} />, { size: 'wide' })}>From inbox</button>
              <button className="btn-mini" disabled={!photo} onClick={() => modal.open(({ close }) => <CropModal photo={photo} close={close} onDone={setPhoto} />)}>Crop / rotate</button>
              <button className="btn-mini" disabled={!photo || busy === 'enhance'} onClick={enhance}>Enhance</button>
            </div>
            <input type="file" ref={fileRef} accept="image/*" hidden onChange={(e) => { if (e.target.files[0]) upload(e.target.files[0]); e.target.value = ''; }} />
          </div>
          <div className="card" style={{ marginTop: 16 }}>
            <div className="card-head"><h3>Notes from Receipt</h3></div>
            {noteRows.length
              ? <dl className="notes-list">{noteRows.map((r) => <FragmentPair key={r[0]} k={r[0]} v={String(r[1])} />)}</dl>
              : <p className="f-hint" style={{ margin: 0 }}>Created without a reception document.</p>}
          </div>
        </div>

        <div>
          <div className="card">
            <div className="card-head"><h3>Certificate</h3><span className="pill pill-gold">Short code {c.serial_no}</span></div>
            <label className="f-label">Description</label>
            <textarea className="f-area" rows="3" value={f.description} onChange={inF('description')} />
            <div className="form-grid" style={{ marginTop: 14 }}>
              <div><label className="f-label">Shape / Cut</label><Combo values={sug.shape_cut || []} value={f.shape_cut} onChange={sf('shape_cut')} /></div>
              <div><label className="f-label">Total estimated weight</label><input className="f-input" placeholder="e.g. 5.7" value={f.total_est_weight} onChange={inF('total_est_weight')} /></div>
              <div><label className="f-label">Colour</label><Combo values={sug.color || []} value={f.color} onChange={sf('color')} /></div>
              <div><label className="f-label">Clarity</label><Combo values={sug.clarity || []} value={f.clarity} onChange={sf('clarity')} /></div>
              <div className="full"><label className="f-label">Comments</label>
                <textarea className="f-area" rows="2" value={f.comments} onChange={inF('comments')} />
                <p className="f-hint">Click one to fill the comments</p>
                <div className="tmpl-list">{(data.comment_templates || []).map((t) => (
                  <button type="button" key={t.id || t.text} onClick={() => useTemplate(t.text)}>{t.text}</button>
                ))}</div>
              </div>
              <div className="full"><label className="f-label">QR code link (optional)</label>
                <input className="f-input" placeholder="https://… (blank = this certificate's e-copy page)" value={f.qr_url} onChange={inF('qr_url')} />
                <p className="f-hint">The QR code on the printed card and PDFs opens this link. Save the draft to see it update.</p>
              </div>
              <div><label className="f-label">Amount (Rs.)</label>
                {had.amount && !reopen.amount
                  ? <p className="entered">Rs. {f.amount} <button type="button" className="linkish" onClick={() => setReopen((r) => ({ ...r, amount: true }))}>Change</button></p>
                  : <input className="f-input" inputMode="decimal" placeholder="0.00" value={f.amount} onChange={(e) => sf('amount')(e.target.value.replace(/[^0-9.]/g, ''))} />}</div>
              <div><label className="f-label">Report format</label><Combo values={sug.report_format || ['CC', 'A4']} value={f.report_format} onChange={sf('report_format')} /></div>
            </div>
            <div ref={feedbackRef}>
              {finishError && <div className="warn-box" role="alert" style={{ marginTop: 14 }}><strong>Could not finish.</strong> {finishError}</div>}
              {warnings && (
                <div className="warn-box" role="alert" style={{ marginTop: 14 }}>Some fields are empty:<ul>{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
                  <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                    <button className="btn-mini" onClick={() => setWarnings(null)}>Go back and fill them</button>
                    <button className="btn-mini gold" disabled={busy === 'finish'} onClick={() => finish(true)}>Finish anyway</button>
                  </div>
                </div>
              )}
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap' }}>
              <button className="btn-mini" disabled={busy === 'draft'} onClick={draft}>Save draft</button>
              <span style={{ flex: 1 }} />
              {me.role === 'admin' && <button className="btn-mini danger" onClick={remove}>Delete</button>}
              <button className="btn-mini gold" disabled={busy === 'finish'} onClick={() => finish(false)}>{busy === 'finish' ? 'Finishing…' : 'Finish certificate'}</button>
            </div>
          </div>

          <div className="card builder"><div className="card-head"><h3>Description builder</h3></div>
            <div className="builder-grid">
              <div><label className="f-label">Metal</label><select className="f-select" value={b.metal} onChange={inB('metal')}><Opts values={['', ...METALS]} /></select></div>
              <div><label className="f-label">Item</label><Combo values={sug.item_description || []} value={b.item} onChange={(v) => setB((s) => ({ ...s, item: v }))} /></div>
              <div><label className="f-label">Polish (if)</label><select className="f-select" value={b.polish} onChange={inB('polish')}><Opts values={POLISH} /></select></div>
              <div><label className="f-label">Gross weight (g)</label>
                {had.weight && !reopen.weight
                  ? <p className="entered">{b.weight_g} g <button type="button" className="linkish" onClick={() => setReopen((r) => ({ ...r, weight: true }))}>Change</button></p>
                  : <input className="f-input" inputMode="decimal" value={b.weight_g} onChange={inB('weight_g')} onBlur={() => setB((s) => ({ ...s, weight_g: wt3(s.weight_g) }))} />}</div>
              <div><label className="f-label">Stone pieces count</label><input className="f-input" inputMode="numeric" value={b.pcs} onChange={inB('pcs')} /></div>
              <div><label className="f-label">Stone *</label><select className="f-select" value={b.stone} onChange={inB('stone')}><Opts values={['', ...STONES]} /></select></div>
              <div><label className="f-label">Gemstones count</label><input className="f-input" inputMode="numeric" value={b.gem_count} onChange={inB('gem_count')} /></div>
              <div><label className="f-label">Coloured stones count</label><input className="f-input" inputMode="numeric" value={b.colored_count} onChange={inB('colored_count')} /></div>
              <div><label className="f-label">Carat weight</label><input className="f-input" inputMode="decimal" value={b.ct_wt} onChange={inB('ct_wt')} /></div>
            </div>
            {wandMissing && (
              <div className="warn-box" role="alert" style={{ marginTop: 14 }}>
                <strong>The magic wand cannot build the description yet.</strong> Please fill in:
                <ul>{wandMissing.map((m) => <li key={m}>{m}</li>)}</ul>
                Then press the wand again.
              </div>
            )}
            <button className="btn-mini wand" style={{ marginTop: 14 }} disabled={busy === 'wand'} onClick={wand}>✦ Magic wand</button>
          </div>
        </div>
      </div>

      <div className="card card-preview">
        <div className="card-head">
          <h3>Certificate card</h3>
          <span className={`pill ${isFinished ? 'pill-green' : 'pill-gold'}`}>{isFinished ? 'Issued' : 'Preview, updates as you type'}</span>
          <span style={{ flex: 1 }} />
          <div className="page-actions">
            <a className="btn-mini" href={cardHref} target="_blank" rel="noopener noreferrer"
              title={isFinished ? 'Print the physical card' : 'Prints the last saved draft'}>Print card</a>
            <a className="btn-mini" href={certHref} target="_blank" rel="noopener noreferrer">E-copy</a>
            <a className="btn-mini" href={reportPdf} target="_blank" rel="noopener noreferrer">Full report PDF</a>
          </div>
        </div>
        <div className="card-preview-stage"><ReportCard data={live} qr={false} /></div>
        <p className="f-hint">The customer gets three things with the same report number: this card (printed), its e-copy online, and the full report PDF with the invoice.</p>
      </div>
    </>
  );
}

function FragmentPair({ k, v }) { return <><dt>{k}</dt><dd>{v}</dd></>; }

export default function Finish() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { setData(null); setError(null); api(`/api/certificates/${id}/edit`).then(setData, setError); }, [id]);
  if (error) return <Empty title="Could not open this certificate" note={error.message}><Link className="btn-mini" to="/dashboard/certs">Back to list</Link></Empty>;
  if (!data) return <Loading />;
  return <FinishForm key={id} data={data} />;
}
