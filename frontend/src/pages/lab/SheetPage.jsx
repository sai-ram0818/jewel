/* The print page: /print-sheets/<list>, full screen, opened by "Print front sheets".
   Shows the A4 sheets with every card in its place, drawn by the code that prints them. Admins can move
   all cards, or one, before printing: the whole card or a single part of it. */
import { useEffect, useId, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, apiBlob, apiUrl, qs } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';
import { Loading } from '../../components/Common.jsx';

const PARTS = [['card', 'Whole card'], ['qr', 'QR code'], ['report_no', 'Report number'], ['description', 'Description'],
  ['details', 'Details (shape, weight, color, clarity)'], ['photo', 'Photo'], ['comments', 'Comments']];
const STEPS = [0.1, 0.5, 1];
const A4 = [210, 297], CARD = [85.6, 54], CARD_LIMITS = [[-10, 10], [-10, 10]];
const ZERO = [0, 0];
const r2 = (v) => Math.round(v * 100) / 100;
const where = (v, minus, plus) => (v ? `${v < 0 ? minus : plus} ${Math.abs(v)} mm` : null);

/* Adjustments: { offset_x_mm, offset_y_mm, adjust: {part: [right, down]}, cards: {code: {offset, adjust}} }.
   `code` null means all cards; a card's own moves are added on top of those. */
const pick = (st, codes) => ({
  offset_x_mm: Number(st.offset_x_mm) || 0, offset_y_mm: Number(st.offset_y_mm) || 0, adjust: st.adjust || {},
  cards: Object.fromEntries(codes.map((c) => [c, (st.cards || {})[c] || { offset: ZERO, adjust: {} }])),
});
function getMove(a, code, part) {
  if (code === null) return part === 'card' ? [a.offset_x_mm, a.offset_y_mm] : a.adjust[part] || ZERO;
  const own = a.cards[code];
  return (part === 'card' ? own.offset : own.adjust[part]) || ZERO;
}
function setMove(a, code, part, xy) {
  if (code === null) return part === 'card' ? { ...a, offset_x_mm: xy[0], offset_y_mm: xy[1] } : { ...a, adjust: { ...a.adjust, [part]: xy } };
  const own = a.cards[code];
  return { ...a, cards: { ...a.cards, [code]: part === 'card' ? { ...own, offset: xy } : { ...own, adjust: { ...own.adjust, [part]: xy } } } };
}
const flat = (a, codes) => JSON.stringify([null, ...codes].map((c) => PARTS.map(([p]) => getMove(a, c, p))));

/** Print a PDF from the page itself: load it in a hidden frame and open the browser's print window. */
async function printPdf(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error('Could not prepare the sheets. Please try again.');
  const src = URL.createObjectURL(await res.blob());
  document.getElementById('print-frame')?.remove();
  const frame = document.createElement('iframe');
  frame.id = 'print-frame';
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
  await new Promise((resolve, reject) => {
    const failed = () => reject(new Error('This browser could not open the print window. Use “Open PDF” and print from there.'));
    frame.onload = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); resolve(); } catch (e) { failed(); } };
    frame.onerror = failed;
    frame.src = src;
    document.body.appendChild(frame);
  });
}

function SheetImage({ body, alt, onReady }) {
  const [src, setSrc] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    const t = setTimeout(async () => {
      try {
        const url = URL.createObjectURL(await apiBlob('/api/print/sheet-preview', JSON.parse(body)));
        if (live) { setSrc(url); setError(''); onReady(); } else URL.revokeObjectURL(url);
      } catch (e) { if (live) setError('Could not draw the sheet. ' + (e.message || '')); }
    }, 120);
    return () => { live = false; clearTimeout(t); };
  }, [body, onReady]);
  useEffect(() => () => { if (src) URL.revokeObjectURL(src); }, [src]);
  return <>{error && <div className="warn-box">{error}</div>}{src ? <img src={src} alt={alt} /> : !error && <Loading />}</>;
}

export default function SheetPage() {
  const { list } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const uid = useId();
  const [me, setMe] = useState(null);
  const [info, setInfo] = useState(null);
  const [saved, setSaved] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState(1);
  const [code, setCode] = useState(null); // null = all cards
  const [part, setPart] = useState('card');
  const [step, setStep] = useState(0.5);
  const [busy, setBusy] = useState('');
  const [drawn, setDrawn] = useState(false);
  const [ready] = useState(() => () => setDrawn(true));

  useEffect(() => { document.title = 'Print · IGI'; document.body.className = 'dash'; return () => { document.body.className = ''; }; }, []);
  useEffect(() => {
    Promise.all([api('/api/me'), api('/api/print/resolve' + qs({ list })), api('/api/print/settings')]).then(([m, i, s]) => {
      setMe(m.user); setInfo(i); setSaved(s);
      setDraft(pick(s, [...new Set(i.items.filter((it) => it.code).map((it) => it.code))]));
    }, (e) => { if (e.status === 401) nav('/', { replace: true, state: { from: window.location.pathname } }); else setError(e.message); });
  }, [list, nav]);

  const codes = useMemo(() => (info ? [...new Set(info.items.filter((it) => it.code).map((it) => it.code))] : []), [info]);
  const dirty = !!draft && flat(draft, codes) !== flat(pick(saved, codes), codes);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const back = '/dashboard/print/' + list;
  if (error) return <div className="app sheet-page"><div className="warn-box">{error}</div><Link className="btn-mini" to={back}>Back</Link></div>;
  if (!draft) return <div className="app sheet-page"><Loading /></div>;

  const isAdmin = me.role === 'admin';
  const [x, y] = getMove(draft, code, part);
  const move = (dx, dy) => setDraft((d) => {
    const [cx, cy] = getMove(d, code, part);
    let lim = part === 'card' ? CARD_LIMITS : saved.adjust_limits[part];
    // One card's part moves on top of the move for all cards: together they stay within the limit.
    if (code !== null && part !== 'card') { const all = getMove(d, null, part); lim = lim.map(([lo, hi], i) => [lo - all[i], hi - all[i]]); }
    const hold = (v, cur, [lo, hi]) => r2(Math.max(Math.min(lo, cur), Math.min(Math.max(hi, cur), v)));
    return setMove(d, code, part, [hold(cx + dx * step, cx, lim[0]), hold(cy + dy * step, cy, lim[1])]);
  });
  const keys = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
  const arrow = (label, sign, dx, dy, area) => (
    <button className="btn-mini" type="button" aria-label={`Move ${label}`} title={`Move ${label}`} style={{ gridArea: area }} disabled={!!busy} onClick={() => move(dx, dy)}>{sign}</button>
  );

  async function save() {
    setBusy('save');
    try {
      const out = await api('/api/print/adjustments', draft, 'PUT');
      setSaved((s) => ({ ...s, ...out })); setDraft(pick(out, codes));
      toast('Positions saved.', 'success');
    } catch (e) { toast(e.message, 'error'); }
    setBusy('');
  }
  const pdf = apiUrl('/api/print/sheet.pdf' + qs({ list, side: 'front' }));
  async function print() {
    setBusy('print');
    try {
      await printPdf(pdf);
      api('/api/print/log', { list, side: 'front', method: 'pdf', copies: 1 }).catch(() => {}); // the log never blocks printing
    } catch (e) { toast(e.message, 'error'); }
    setBusy('');
  }

  const per = info.per_sheet;
  const slots = info.items.slice((sheet - 1) * per, sheet * per);
  const slotStyle = (i) => {
    const left = saved.left_mm + (i % saved.cols) * (CARD[0] + saved.gap_x_mm), top = saved.top_mm + Math.floor(i / saved.cols) * (CARD[1] + saved.gap_y_mm);
    return { left: `${(left / A4[0]) * 100}%`, top: `${(top / A4[1]) * 100}%`, width: `${(CARD[0] / A4[0]) * 100}%`, height: `${(CARD[1] / A4[1]) * 100}%` };
  };
  const body = JSON.stringify({ list, sheet, ...(isAdmin ? { draft, code, part } : {}) });
  const locked = dirty || !!busy;

  return (
    <div className="app sheet-page">
      <header className="sheet-bar">
        <button className="btn-mini" type="button" disabled={dirty} onClick={() => nav(back)}>‹ Back</button>
        <h2>Print</h2>
        <span className="f-hint">{info.cards} card{info.cards === 1 ? '' : 's'} on {info.sheets} sheet{info.sheets === 1 ? '' : 's'}</span>
        <span style={{ flex: 1 }} />
        {info.sheets > 1 && <>
          <button className="btn-mini" type="button" disabled={sheet <= 1} onClick={() => setSheet(sheet - 1)}>‹ Prev</button>
          <span>Sheet {sheet} / {info.sheets}</span>
          <button className="btn-mini" type="button" disabled={sheet >= info.sheets} onClick={() => setSheet(sheet + 1)}>Next ›</button></>}
        {locked ? <button className="btn-mini" type="button" disabled>Open PDF</button>
          : <a className="btn-mini" href={pdf} target="_blank" rel="noopener noreferrer">Open PDF</a>}
        <button className="btn-mini gold" type="button" disabled={locked} onClick={print}>{busy === 'print' ? 'Preparing…' : 'Print'}</button>
      </header>
      <div className={isAdmin ? 'sheet-body' : 'sheet-body solo'}>
        <div className="sheet-paper">
          <SheetImage body={body} alt={`Sheet ${sheet} as it will print`} onReady={ready} />
          {isAdmin && drawn && slots.map((it, i) => it.code && !it.back && (
            <button key={i} type="button" className="sheet-slot" style={slotStyle(i)} aria-pressed={code === it.code}
              aria-label={`Move only card ${it.code}`} title={`Move only card ${it.code}`} onClick={() => setCode(it.code)} />
          ))}
        </div>
        {isAdmin && (
          <aside className="card sheet-panel">
            <h3 style={{ marginTop: 0 }}>Position</h3>
            <label className="f-label" htmlFor={`${uid}-w`}>Which cards</label>
            <select id={`${uid}-w`} className="f-input" value={code === null ? '' : code} onChange={(e) => {
              const c = e.target.value ? Number(e.target.value) : null;
              setCode(c);
              if (c !== null) setSheet(Math.floor(info.items.findIndex((it) => it.code === c) / per) + 1);
            }}>
              <option value="">All cards</option>
              {codes.map((c) => <option key={c} value={c}>Only {c}</option>)}
            </select>
            <p className="f-hint">{code === null ? 'Or click a card on the sheet to move only that one.' : 'Added on top of the position for all cards.'}</p>
            <label className="f-label" htmlFor={`${uid}-p`}>What to move</label>
            <select id={`${uid}-p`} className="f-input" value={part} onChange={(e) => setPart(e.target.value)}>
              {PARTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <div className="nudge-pad" role="group" aria-label="Move" onKeyDown={(e) => { if (keys[e.key] && !busy) { e.preventDefault(); move(...keys[e.key]); } }}>
              {arrow('up', '▲', 0, -1, 'u')}{arrow('left', '◀', -1, 0, 'l')}{arrow('right', '▶', 1, 0, 'r')}{arrow('down', '▼', 0, 1, 'd')}
            </div>
            <div className="nudge-row" role="group" aria-label="Step">
              {STEPS.map((v) => <button key={v} type="button" className="chip sm" aria-pressed={step === v} aria-selected={String(step === v)} onClick={() => setStep(v)}>{v} mm</button>)}
            </div>
            <p className="nudge-now" aria-live="polite">{[where(x, 'Left', 'Right'), where(y, 'Up', 'Down')].filter(Boolean).join(', ') || 'Default position'}</p>
            <div className="nudge-row">
              <button className="btn-mini gold" type="button" disabled={!dirty || !!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
              <button className="btn-mini" type="button" disabled={!dirty || !!busy} onClick={() => setDraft(pick(saved, codes))}>Undo</button>
              <button className="btn-mini" type="button" disabled={(!x && !y) || !!busy} onClick={() => setDraft((d) => setMove(d, code, part, ZERO))}>Default position</button>
            </div>
            <p className="f-hint">{dirty ? 'Save or undo your changes, then print.' : 'Positions are remembered for the next print. Dashed lines are not printed.'}</p>
          </aside>
        )}
      </div>
      <p className="f-hint sheet-note">In the print window choose paper <b>A4</b>, scale <b>100%</b>, borderless <b>on</b>. “Fit to printable area” would shrink the cards.</p>
    </div>
  );
}
