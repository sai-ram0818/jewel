/* Print page: /dashboard/print/<list>  e.g. 4073-4074, 4073*2, 0, 4073b, 4073..4080.
   Preview = the very PDF the server prints (same layout code). "Print front sheets" opens the full-screen
   print page (SheetPage.jsx), where admins can adjust positions first; backs open the PDF in a viewer; QuickPrint sends it straight to the printer through QZ Tray. */
import { useCallback, useEffect, useMemo, useState, useId } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, apiUrl, qs } from '../../lib/api.js';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Loading } from '../../components/Common.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';

const PRINTER_KEY = 'print.printer';
const loadPrinter = () => { try { return { printer: '', paper: 'A4', borderless: true, paperType: '', color: true, copies: 1, ...JSON.parse(localStorage.getItem(PRINTER_KEY) || '{}') }; } catch (e) { return { printer: '', paper: 'A4', borderless: true, paperType: '', color: true, copies: 1 }; } };

const sheetUrl = (list, side, extra = {}) => apiUrl('/api/print/sheet.pdf' + qs({ list, side, ...extra }));

/* ---- QZ Tray (loaded only when QuickPrint is used) ---- */
async function qzConnect() {
  const qz = (await import('qz-tray')).default;
  qz.security.setCertificatePromise((resolve, reject) => {
    fetch(apiUrl('/api/print/qz/certificate'), { credentials: 'include' }).then((r) => (r.ok ? r.text() : Promise.reject(new Error('certificate')))).then(resolve, reject);
  });
  qz.security.setSignatureAlgorithm('SHA512');
  qz.security.setSignaturePromise((toSign) => (resolve, reject) => {
    fetch(apiUrl('/api/print/qz/sign'), { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ request: toSign }) })
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error('sign')))).then(resolve, reject);
  });
  if (!qz.websocket.isActive()) await qz.websocket.connect({ retries: 1, delay: 1 });
  return qz;
}
const qzMessage = 'QuickPrint needs QZ Tray running on this computer. Start QZ Tray, or use the normal Print button instead.';

function PdfViewer({ url, title, close }) {
  return (
    <ModalFrame title={title} onClose={close} size="wide"
      foot={<><a className="btn-mini" href={url} target="_blank" rel="noopener noreferrer">Open in new tab</a>
        <a className="btn-mini" href={url + '&download=1'}>Download</a>
        <button className="btn-mini gold" onClick={close}>Close</button></>}>
      <p className="f-hint" style={{ margin: '0 0 8px' }}>Print from the viewer’s printer button. Paper <b>A4</b>, scale <b>100%</b>, borderless <b>on</b>. “Fit to printable area” would shrink the cards.</p>
      <iframe title={title} src={url} style={{ width: '100%', height: '68vh', border: '1px solid var(--border)', borderRadius: 8 }} />
    </ModalFrame>
  );
}

const NUM = [
  ['cols', 'Columns', 1], ['rows', 'Rows', 1], ['offset_x_mm', 'X offset (mm)', 0.1], ['offset_y_mm', 'Y offset (mm)', 0.1],
  ['back_offset_x_mm', 'Back X offset (mm)', 0.1], ['back_offset_y_mm', 'Back Y offset (mm)', 0.1],
];
const ADMIN_ONLY = ['offset_x_mm', 'offset_y_mm'];

/* "Print configuration (credit card sized)": the familiar four numbers, in screen pixels (96 per inch,
   so the 54 mm card height is 204). Stored as millimetres: margins as-is, and the two spaces are the
   card-to-card distance, i.e. card size + the gap the printer layout uses. */
const PX = 96 / 25.4, CARD_W = 85.6, CARD_H = 54;
const r3 = (v) => Math.round(v * 1000) / 1000;
const toPx = (s) => ({ top: Math.round(s.top_mm * PX), left: Math.round(s.left_mm * PX),
  v: Math.round((CARD_H + s.gap_y_mm) * PX), h: Math.round((CARD_W + s.gap_x_mm) * PX) });
const fromPx = (k, v) => (k === 'top' ? { top_mm: r3(v / PX) } : k === 'left' ? { left_mm: r3(v / PX) }
  : k === 'v' ? { gap_y_mm: r3(v / PX - CARD_H) } : { gap_x_mm: r3(v / PX - CARD_W) });

/* Margin Top / Left, Space Vertical / Horizontal and CC Print Method. `onChange` gets the changed settings. */
function ConfigFields({ st, onChange }) {
  const uid = useId();
  const [box, setBox] = useState(() => toPx(st));
  const field = (k, label) => (
    <div><label className="f-label" htmlFor={`${uid}-${k}`}>{label}</label>
      <input id={`${uid}-${k}`} className="f-input" type="number" step="1" value={box[k]} onChange={(e) => {
        const raw = e.target.value;
        setBox({ ...box, [k]: raw });
        if (raw !== '' && Number.isFinite(Number(raw))) onChange(fromPx(k, Number(raw)));
      }} /></div>
  );
  return (
    <>
      {field('top', 'Margin Top')}{field('left', 'Margin Left')}{field('v', 'Space Vertical')}{field('h', 'Space Horizontal')}
      <div className="full"><label className="f-label" htmlFor={`${uid}-m`}>CC Print Method</label>
        <select id={`${uid}-m`} className="f-input" value={st.preprinted_stock ? 'bond' : 'logo'} onChange={(e) => onChange({ preprinted_stock: e.target.value === 'bond' })}>
          <option value="bond">Bond Paper (QR and details, logo area left blank)</option><option value="logo">Blank card (print the logo too)</option></select></div>
    </>
  );
}

/** "Print configuration" on the Certificate lab dashboard. Saves only what was changed here. */
export function PrintConfig() {
  const toast = useToast();
  const modal = useModal();
  const [st, setSt] = useState(null);
  const [changes, setChanges] = useState({});
  const [error, setError] = useState('');
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState(false);
  const show = (s) => { setSt(s); setChanges({}); setRev((r) => r + 1); };
  useEffect(() => { api('/api/print/settings').then(show, (e) => setError(e.message)); }, []);
  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try { show(await api('/api/print/settings', changes, 'PUT')); toast('Print configuration saved.', 'success'); } catch (err) { toast(err.message, 'error'); }
    setBusy(false);
  }
  return (
    <form className="card tool-box" onSubmit={save}>
      <h4>Print configuration (credit card sized)</h4>
      {error ? <p className="f-hint">{error}</p> : !st ? <Loading /> : (
        <>
          <div className="tool-config"><ConfigFields key={rev} st={{ ...st, ...changes }} onChange={(c) => setChanges((x) => ({ ...x, ...c }))} /></div>
          <div className="tool-line">
            <button className="btn-mini gold" type="submit" disabled={busy || !Object.keys(changes).length}>{busy ? 'Saving…' : 'Save'}</button>
            <button className="btn-mini" type="button" onClick={() => modal.open(({ close }) => <SettingsModal close={close} onSaved={show} />, { size: 'wide' })}>More printer settings</button>
            <span className="f-hint">Pixels, 96 per inch: the card is 324 × 204.</span>
          </div>
        </>
      )}
    </form>
  );
}

export function SettingsModal({ close, onSaved }) {
  const uid = useId();
  const toast = useToast();
  const isAdmin = useLab().me?.role === 'admin';
  const [st, setSt] = useState(null);
  const [pr, setPr] = useState(loadPrinter);
  const [printers, setPrinters] = useState(null);
  const [qzErr, setQzErr] = useState('');
  useEffect(() => { api('/api/print/settings').then(setSt); }, []);
  async function findPrinters() {
    setQzErr('');
    try { const qz = await qzConnect(); setPrinters(await qz.printers.find()); } catch (e) { setQzErr(qzMessage); }
  }
  async function save() {
    try {
      const out = await api('/api/print/settings', st, 'PUT');
      localStorage.setItem(PRINTER_KEY, JSON.stringify(pr));
      toast('Print settings saved.', 'success'); onSaved(out); close();
    } catch (e) { toast(e.message, 'error'); }
  }
  if (!st) return <ModalFrame title="Printer settings" onClose={close}><Loading /></ModalFrame>;
  const n = (k) => (e) => setSt({ ...st, [k]: e.target.value });
  const p = (k, v) => setPr({ ...pr, [k]: v });
  return (
    <ModalFrame title="Printer settings" onClose={close} size="wide"
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" onClick={save}>Save</button></>}>
      <div className="items-head"><h4>Print configuration (credit card sized)</h4><span className="f-hint">Pixels, 96 per inch: the card is 324 × 204.</span></div>
      <div className="form-grid">
        <ConfigFields st={st} onChange={(c) => setSt((cur) => ({ ...cur, ...c }))} />
        <div className="full"><button className="btn-mini gold" type="button" onClick={save}>Save</button></div>
      </div>
      <div className="items-head" style={{ marginTop: 18 }}><h4>Sheet layout</h4><span className="f-hint">Saved for everyone. {isAdmin ? 'Use the test sheet to tune the offsets.' : 'Only an admin can change the X and Y offsets.'}</span></div>
      <div className="form-grid">
        {NUM.map(([k, label, step]) => (
          <div key={k}><label className="f-label" htmlFor={`${uid}-${k}`}>{label}</label><input id={`${uid}-${k}`} className="f-input" type="number" step={step} value={st[k]} disabled={!isAdmin && ADMIN_ONLY.includes(k)} onChange={n(k)} /></div>
        ))}
        <div><label className="f-label" htmlFor={`${uid}-2`}>Back flip edge</label>
          <select id={`${uid}-2`} className="f-input" value={st.flip} onChange={n('flip')}><option value="long">Long edge</option><option value="short">Short edge</option></select></div>
        <div className="full"><label className="f-label" htmlFor={`${uid}-4`}>Text on the back of the card</label>
          <textarea id={`${uid}-4`} className="f-area" placeholder="Leave empty for the default rules" value={st.back_text} onChange={n('back_text')} /></div>
      </div>
      <div className="items-head" style={{ marginTop: 18 }}><h4>QuickPrint (this computer)</h4><span className="f-hint">Needs QZ Tray installed and running.</span></div>
      <div className="form-grid">
        <div className="full"><label className="f-label" htmlFor={`${uid}-printer`}>Printer</label>
          <div style={{ display: 'flex', gap: 8 }}>
            {printers
              ? <select id={`${uid}-printer`} className="f-input" value={pr.printer} onChange={(e) => p('printer', e.target.value)}><option value="">Choose…</option>{printers.map((x) => <option key={x}>{x}</option>)}</select>
              : <input id={`${uid}-printer`} className="f-input" value={pr.printer} placeholder="Printer name" onChange={(e) => p('printer', e.target.value)} />}
            <button className="btn-mini" type="button" onClick={findPrinters}>Find printers</button>
          </div>
          {qzErr && <p className="f-hint" style={{ color: 'var(--danger)' }}>{qzErr}</p>}
        </div>
        <div><label className="f-label" htmlFor={`${uid}-5`}>Paper</label><input id={`${uid}-5`} className="f-input" value={pr.paper} onChange={(e) => p('paper', e.target.value)} /></div>
        <div><label className="f-label" htmlFor={`${uid}-6`}>Paper type</label><input id={`${uid}-6`} className="f-input" placeholder="e.g. Matte" value={pr.paperType} onChange={(e) => p('paperType', e.target.value)} /></div>
        <div><label className="f-label" htmlFor={`${uid}-7`}>Copies</label><input id={`${uid}-7`} className="f-input" type="number" min="1" value={pr.copies} onChange={(e) => p('copies', Math.max(1, Number(e.target.value) || 1))} /></div>
        <div><label className="f-label" htmlFor={`${uid}-8`}>Colour</label>
          <select id={`${uid}-8`} className="f-input" value={pr.color ? '1' : '0'} onChange={(e) => p('color', e.target.value === '1')}><option value="1">Colour</option><option value="0">Greyscale</option></select></div>
        <div><label className="f-label" htmlFor={`${uid}-9`}>Borderless</label>
          <select id={`${uid}-9`} className="f-input" value={pr.borderless ? '1' : '0'} onChange={(e) => p('borderless', e.target.value === '1')}><option value="1">On</option><option value="0">Off</option></select></div>
      </div>
      <p className="f-hint">Paper type and borderless are driver options that QZ Tray may not be able to set. If the printed sheets do not follow them, set them once as the defaults in the Windows printer preferences for this printer.</p>
    </ModalFrame>
  );
}

export default function PrintPage() {
  const { list: listParam } = useParams();
  const nav = useNavigate();
  const modal = useModal();
  const toast = useToast();
  const [list, setList] = useState(listParam);
  const [text, setText] = useState(listParam);
  const [info, setInfo] = useState(null);
  const [error, setError] = useState('');
  const [side, setSide] = useState('front');
  const [sheet, setSheet] = useState(1);
  const [zoom, setZoom] = useState('fit');
  const [rev, setRev] = useState(0);
  const [busy, setBusy] = useState('');

  const load = useCallback(async (l) => {
    try {
      const res = await api('/api/print/resolve' + qs({ list: l }));
      setInfo(res); setError(''); setList(res.list); setText(res.list); setSheet(1);
      if (res.skipped.length) toast(`Skipped (not finished): ${res.skipped.join(', ')}.`, 'info');
      if (res.list !== l) nav('/dashboard/print/' + res.list, { replace: true });
    } catch (e) { setError(e.message); }
  }, [nav, toast]);
  useEffect(() => { load(listParam); }, [listParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const sheets = info ? info.sheets : 0;
  const parts = useMemo(() => (info ? info.items.map((it, i) => ({ ...it, i })) : []), [info]);
  const update = (l) => { if (l.trim()) nav('/dashboard/print/' + l.trim().replace(/\s+/g, ''), { replace: true }); };
  const dropAt = (i) => update(parts.filter((x) => x.i !== i).map((x) => (x.code ? `${x.code}${x.back ? 'b' : ''}` : '0')).join('-') || '');
  const preview = `${sheetUrl(list, side, { v: rev })}#page=${sheet}&toolbar=0&navpanes=0&zoom=${zoom === 'fit' ? 'page-fit' : '160'}`;

  async function log(sd, method, copies = 1, printer) {
    try { await api('/api/print/log', { list, side: sd, method, copies, printer }); } catch (e) { /* the log never blocks printing */ }
  }
  function normal(sd) {
    log(sd, 'pdf');
    modal.open(({ close }) => <PdfViewer url={sheetUrl(list, sd)} title="Back sheets" close={close} />, { size: 'wide' });
  }
  async function quick(sd) {
    const pr = loadPrinter();
    if (!pr.printer) { toast('Choose a printer in the settings (gear) first.', 'error'); settings(); return; }
    setBusy(sd);
    try {
      const qz = await qzConnect().catch(() => { throw new Error(qzMessage); });
      const blob = await (await fetch(sheetUrl(list, sd), { credentials: 'include' })).blob();
      const b64 = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
      const cfg = qz.configs.create(pr.printer, {
        size: { width: 210, height: 297 }, units: 'mm', margins: 0, scaleContent: false, rasterize: false,
        copies: pr.copies, colorType: pr.color ? 'color' : 'grayscale', orientation: 'portrait',
        ...(pr.paperType ? { jobName: `Cards ${side}` } : {}),
      });
      await qz.print(cfg, [{ type: 'pixel', format: 'pdf', flavor: 'base64', data: b64 }]);
      await log(sd, 'quickprint', pr.copies, pr.printer);
      toast('Sent to the printer.', 'success');
    } catch (e) { toast(e.message || qzMessage, 'error'); }
    setBusy('');
  }
  const settings = () => modal.open(({ close }) => <SettingsModal close={close} onSaved={() => { setRev((r) => r + 1); load(list); }} />, { size: 'wide' });

  return (
    <>
      <div className="finish-head">
        <div><h2>Print cards</h2>
          <p className="codes">{info ? `${info.cards} certificate${info.cards === 1 ? '' : 's'}, ${info.sheets} front sheet${info.sheets === 1 ? '' : 's'}, ${info.sheets} back sheet${info.sheets === 1 ? '' : 's'}` : error || 'Loading…'}</p></div>
        <span style={{ flex: 1 }} />
        <div className="page-actions"><Link className="btn-mini" to="/dashboard/certs">Back to list</Link></div>
      </div>
      {error && <div className="warn-box">{error}</div>}
      <div className="finish-grid">
        <div className="card">
          <div className="filters" style={{ marginBottom: 10 }}>
            {['front', 'back'].map((s2) => <button key={s2} className="chip sm" aria-selected={String(side === s2)} onClick={() => { setSide(s2); setSheet(1); }}>{s2 === 'front' ? 'Front' : 'Back'} · {sheets} sheet{sheets === 1 ? '' : 's'}</button>)}
            <span style={{ flex: 1 }} />
            <button className="btn-mini" disabled={sheet <= 1} onClick={() => setSheet(sheet - 1)}>‹ Prev</button>
            <span style={{ fontSize: 13 }}>Sheet {sheet} / {Math.max(sheets, 1)}</span>
            <button className="btn-mini" disabled={sheet >= sheets} onClick={() => setSheet(sheet + 1)}>Next ›</button>
            <button className="btn-mini" aria-pressed={zoom === 'fit'} onClick={() => setZoom('fit')}>Fit</button>
            <button className="btn-mini" aria-pressed={zoom === 'large'} onClick={() => setZoom('large')}>Large</button>
          </div>
          {info ? <iframe key={`${list}-${side}-${sheet}-${zoom}-${rev}`} title="Sheet preview" src={preview} style={{ width: '100%', height: '74vh', border: '1px solid var(--border)', borderRadius: 8, background: '#fff' }} /> : <Loading />}
        </div>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>What you are printing</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {parts.map((x) => (
              <span key={x.i} className="chip sm" title={x.description || 'Empty position'}>
                {x.code ? `${x.code}${x.back ? ' (back)' : ''}` : 'empty'}
                <button className="del" type="button" aria-label="Remove" style={{ marginLeft: 6, border: 0, background: 'none', cursor: 'pointer' }} onClick={() => dropAt(x.i)}>×</button>
              </span>
            ))}
          </div>
          <textarea className="f-area" aria-label="Print list" value={text} onChange={(e) => setText(e.target.value)} />
          <div style={{ display: 'flex', gap: 8, margin: '8px 0' }}><button className="btn-mini gold" onClick={() => update(text)}>Update</button></div>
          <p className="f-hint">Join items with “-”: <b>4073-4074</b> is two certificates, <b>4073*2</b> prints 4073 twice, <b>0</b> leaves a position empty (<b>0-0-4073</b> prints in the third spot), <b>4073b</b> is the back of 4073, <b>4073..4080</b> is a range. Up to 200 cards per job.</p>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
            <button className="btn-mini gold" disabled={!info} onClick={() => nav('/print-sheets/' + list)}>Print front sheets</button>
            <button className="btn-mini" disabled={!info} onClick={() => normal('back')}>Print back sheets</button>
            <button className="btn-mini" disabled={!info || busy} onClick={() => quick('front')}>{busy === 'front' ? 'Sending…' : 'QuickPrint'}</button>
            <button className="btn-mini" disabled={!info || busy} onClick={() => quick('back')}>{busy === 'back' ? 'Sending…' : 'QuickPrint backs'}</button>
            <button className="btn-mini" aria-label="Printer settings" title="Printer settings" onClick={settings}>⚙</button>
            <a className="btn-mini" href={info ? sheetUrl(list, side) : '#'} target="_blank" rel="noopener noreferrer">View as PDF</a>
            <a className="btn-mini" href={sheetUrl(list, 'front', { test: 1 })} target="_blank" rel="noopener noreferrer">Test sheet</a>
          </div>
          <p className="f-hint" style={{ marginTop: 10 }}>Printing: paper A4, scale 100%, borderless on. Print jobs are recorded as “sent to printer”.</p>
        </div>
      </div>
    </>
  );
}
