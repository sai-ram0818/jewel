/* Certificates list (filters in the URL), columns, bulk actions, + New certificate. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, apiBlob, downloadBlob, qs } from '../../lib/api.js';
import { num, TYPE_LABEL } from '../../lib/format.js';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading, Pager, StatusPill } from '../../components/Common.jsx';
import { useDash, useLab } from '../../layouts/DashboardLayout.jsx';
import { priceMap } from '../../lib/prices.js';
import CertificateWindow from './CertificateWindow.jsx';
import VerifyTab from './VerifyTab.jsx';

const PAGE_SIZE = 8;
const TYPES = ['GS', 'LD', 'JD', 'RD'];
const COLUMNS = [
  { key: 'cert_no', label: 'Certificate number', on: true, always: true },
  { key: 'serial_no', label: 'Short code', on: true },
  { key: 'customer', label: 'Customer', on: true },
  { key: 'description', label: 'Description', on: true },
  { key: 'weight_g', label: 'Weight', on: true },
  { key: 'date', label: 'Date', on: true },
  { key: 'status', label: 'Status', on: true },
];
const TEXT_KEYS = ['q', 'numbers', 'customer', 'issued_from', 'issued_to', 'report_format', 'color', 'clarity', 'document_number'];
const MORE = [['issued_from', 'Issued from', 'date'], ['issued_to', 'Issued to', 'date'], ['report_format', 'Report format'], ['color', 'Colour'], ['clarity', 'Clarity'], ['document_number', 'Document number']];

function loadCols() {
  const map = Object.fromEntries(COLUMNS.map((c) => [c.key, c.on]));
  try {
    const raw = JSON.parse(localStorage.getItem('cert-cols') || 'null');
    if (raw) COLUMNS.forEach((c) => { if (raw[c.key] !== undefined) map[c.key] = !!raw[c.key] || !!c.always; });
  } catch (e) { /* defaults */ }
  return map;
}

function filtersFrom(sp) {
  const f = { status: sp.get('status') || 'all', type: (sp.get('type') || '').split(',').filter(Boolean), page: Number(sp.get('page') || 1) };
  TEXT_KEYS.forEach((k) => { f[k] = sp.get(k) || ''; });
  return f;
}

function cell(c, key, open) {
  switch (key) {
    case 'serial_no': return <td className="mono">{c.serial_no}</td>;
    case 'cert_no': return <td><button type="button" className="row-link" onClick={() => open(c.id)} title="Open this certificate"><span className="mono-code">{c.cert_no}</span></button></td>;
    case 'item_code': return <td className="mono">{c.item_code || '—'}</td>;
    case 'alpax_code': return <td className="mono">{c.alpax_code}</td>;
    case 'customer': return <td><Link className="row-link" to={'/dashboard/certs?customer=' + c.customer.id}>{c.customer.name}</Link></td>;
    case 'description': return <td><div className="desc-cell">{c.description || '—'}</div></td>;
    case 'weight_g': return <td className="mono">{c.weight_g !== null && c.weight_g !== undefined ? num(c.weight_g) + ' g' : '—'}</td>;
    case 'report_format': return <td>{c.report_format || '—'}</td>;
    case 'status': return <td><StatusPill status={c.status} /></td>;
    case 'date': return <td className="mono">{c.date_display}</td>;
    default: return <td />;
  }
}

/* Customer dropdown: opens on click with the latest customers, narrows as you type, and shows an arrow. */
const DIAMOND_COLOURS = [...'DEFGHIJKLMNOPQRSTUVWXYZ'].flatMap((c, i, a) => (i < a.length - 1 && i < 10 ? [c, `${c}-${a[i + 1]}`] : [c]));
const GEM_COLOURS = ['Colorless', 'White', 'Black', 'Brown', 'Red', 'Pink', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Violet', 'Grey', 'Multi'];

/* Every certificate code, in the order the lab uses them. Codes an admin adds later are appended from the server. */
const ALL_CODES = ['ART', 'DIA', 'GEM', 'RDR', 'AMY', 'BlueZap', 'CAT', 'CRISO', 'CHAL', 'CIT', 'Colorless App', 'CZ', 'EME', 'Glass', 'GOMD', 'IOLite', 'Mac', 'Mojo', 'Mono', 'Moon', 'Opal', 'Pearl', 'Periodot', 'QZ',
  'R1', 'R10', 'R11', 'R12', 'R13', 'R14', 'R15', 'R16', 'R17', 'R18', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9',
  'Red Coral', 'RG', 'RGG', 'RGS', 'Ruby', 'Ruby Glassfill', 'SAPP', 'Final', 'Topaz', 'Tourmaline', 'Turk', 'White Coral', 'Yellow Sap', 'ZIR'];
const MAIN_TYPE = { ART: 'JD', DIA: 'LD', GEM: 'GS', RDR: 'RD' };
const typeFor = (c) => MAIN_TYPE[c] || (/^R\d+$/.test(c) ? 'RD' : 'GS');
function codeOptions(codes) {
  const known = new Map(ALL_CODES.map((c) => [c, typeFor(c)]));
  if (codes) [...codes.main, ...codes.saved].forEach((x) => { if (!known.has(x.code)) known.set(x.code, x.report_type || typeFor(x.code)); });
  return [...known].map(([code, report_type]) => ({ code, report_type }));
}

function CustomerPicker({ picked, onPick }) {
  const [q, setQ] = useState('');
  const [items, setItems] = useState(null);
  const [open, setOpen] = useState(false);
  const boxRef = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(async () => {
      try { setItems((await api('/api/customers?page_size=40&q=' + encodeURIComponent(q.trim()))).items); } catch (e) { setItems([]); }
    }, q ? 200 : 0);
    return () => clearTimeout(t);
  }, [q, open]);
  useEffect(() => {
    const off = (e) => { if (boxRef.current && !boxRef.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, []);
  return (
    <div className="combo" ref={boxRef}>
      <input className="f-input" aria-label="Customer" role="combobox" aria-expanded={String(open)} placeholder="Choose a customer, or type a name or phone"
        autoComplete="off" autoFocus value={picked && !open ? `${picked.name} · ${picked.phone}` : q}
        onFocus={() => { setOpen(true); if (picked) setQ(''); }} onClick={() => setOpen(true)}
        onChange={(e) => { setQ(e.target.value); onPick(null); setOpen(true); }} />
      <span className="combo-arrow" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6 9 6 6 6-6" /></svg></span>
      {open && (
        <div className="combo-pop cust-pop" role="listbox">
          {!items ? <div className="empty">Loading customers…</div>
            : !items.length ? <div className="empty">No customer found. Add one from Customers first.</div>
            : items.map((c) => (
              <button type="button" role="option" key={c.id} onMouseDown={(e) => { e.preventDefault(); onPick(c); setQ(''); setOpen(false); }}>
                <span><strong>{c.name}</strong><small style={{ display: 'block' }}>{c.phone}</small></span>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}

function NewCertificate({ close }) {
  const toast = useToast();
  const nav = useNavigate();
  const { refreshLabCounts } = useDash();
  const [picked, setPicked] = useState(null);
  const [type, setType] = useState('JD');
  const [weight, setWeight] = useState('');
  const [desc, setDesc] = useState('');
  const [busy, setBusy] = useState(false);
  const [codes, setCodes] = useState(null);
  const [amount, setAmount] = useState('');
  const [touched, setTouched] = useState(false);
  const [prices, setPrices] = useState({});
  const [base, setBase] = useState('');
  const [colour, setColour] = useState('');
  const [attrs, setAttrs] = useState([]);

  useEffect(() => { priceMap().then(setPrices); }, []);
  // The amount starts at the price-list price for the report type, until it is typed over.
  useEffect(() => { if (!touched) setAmount(prices[type] || ''); }, [type, prices, touched]);
  useEffect(() => { api('/api/certificate-codes').then(setCodes, () => setCodes({ main: [], saved: [], attributes: [] })); }, []);
  const picks = (k) => (e) => setAttrs((a) => (e.target.checked ? [...a, k] : a.filter((x) => x !== k)));
  function chooseBase(code) {
    setBase(code);
    const m = codeOptions(codes).find((x) => x.code === code);
    if (m) setType(m.report_type);   // main codes fix the type; the others suggest one you can change
  }
  // Same rule as the server: BASE@COLOUR@attrs, empty parts dropped from the right.
  const preview = (() => {
    if (!base || !codes) return '';
    const ab = codes.attributes.filter((a) => attrs.includes(a.key)).map((a) => a.abbr).join(',');
    const col = colour.replace(/\s+/g, '');
    return ab ? `${base}@${col}@${ab}` : col ? `${base}@${col}` : base;
  })();

  async function save() {
    if (!picked || !base) return;
    setBusy(true);
    try {
      const res = await api('/api/certificates', { customer_id: picked.id, report_type: type, weight_g: weight, amount, description: desc, base_code: base, colour, attributes: attrs });
      close();
      toast(`Certificate ${res.cert_no} created.`, 'success');
      refreshLabCounts();
      nav('/dashboard/certs/finish/' + res.id);
    } catch (err) { setBusy(false); toast(err.message, 'error'); }
  }

  return (
    <ModalFrame title="New certificate" sub="Creates a standalone certificate, with no reception document." onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button>
        <button className="btn-mini gold" disabled={!picked || !base || busy} onClick={save}>Create certificate</button></>}>
      <div className="form-grid">
        <div className="full"><label className="f-label">Customer</label>
          <CustomerPicker picked={picked} onPick={setPicked} />
          {!picked && <p className="f-hint">Required. Open the list and choose one.</p>}
        </div>
        <div><label className="f-label" htmlFor="nc-code">Code</label>
          <select id="nc-code" className="f-select" value={base} onChange={(e) => chooseBase(e.target.value)}>
            <option value="">Choose a code</option>
            {codeOptions(codes).map((m) => <option key={m.code} value={m.code}>{m.code}</option>)}
          </select></div>
        <div><label className="f-label">Report type</label>
          <select className="f-select" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="JD">Jewellery (JD)</option><option value="GS">Gemstone (GS)</option>
            <option value="LD">Loose Diamond (LD)</option><option value="RD">Rudraksh (RD)</option>
          </select></div>
        <div><label className="f-label">Colour <span className="f-hint">(optional)</span></label>
          <select className="f-select" value={colour} onChange={(e) => setColour(e.target.value)}>
            <option value="">No colour</option>
            <optgroup label="Diamond grades">{DIAMOND_COLOURS.map((c) => <option key={c} value={c}>{c}</option>)}</optgroup>
            <optgroup label="Gem colours">{GEM_COLOURS.map((c) => <option key={c} value={c}>{c}</option>)}</optgroup>
          </select></div>
        <div className="full"><label className="f-label">Attributes <span className="f-hint">(optional)</span></label>
          <div className="chips" role="group" aria-label="Attributes">
            {codes && codes.attributes.map((a) => (
              <label key={a.key} className="f-hint" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginRight: 14 }}>
                <input type="checkbox" checked={attrs.includes(a.key)} onChange={picks(a.key)} />{a.label}
              </label>
            ))}
          </div>
        </div>
        <div className="full"><label className="f-label">Certificate code</label>
          <div className="mono-code" aria-live="polite">{preview || 'Choose a code'}</div></div>
        <div><label className="f-label">Weight (g)</label><input className="f-input" inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} /></div>
        <div><label className="f-label">Amount (Rs.)</label><input className="f-input" inputMode="decimal" placeholder="0.00" value={amount} onChange={(e) => { setAmount(e.target.value.replace(/[^0-9.]/g, '')); setTouched(true); }} />
          <p className="f-hint">Starts at the price list. Type over it to charge something else.</p></div>
        <div className="full"><label className="f-label">Item description <span className="f-hint">(optional)</span></label>
          <input className="f-input" placeholder="e.g. Necklace" value={desc} onChange={(e) => setDesc(e.target.value)} /></div>
      </div>
    </ModalFrame>
  );
}

function ColumnsModal({ cols, setCols, close }) {
  function toggle(key, on) {
    const next = { ...cols, [key]: on };
    setCols(next);
    try { localStorage.setItem('cert-cols', JSON.stringify(next)); } catch (e) { /* ignore */ }
  }
  return (
    <ModalFrame title="Columns" onClose={close} foot={<button className="btn-mini gold" onClick={close}>Done</button>}>
      <div style={{ display: 'grid', gap: 10 }}>
        {COLUMNS.map((c) => (
          <label key={c.key} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 14 }}>
            <ColCheck c={c} cols={cols} toggle={toggle} />{c.label}
          </label>
        ))}
      </div>
    </ModalFrame>
  );
}
function ColCheck({ c, cols, toggle }) {
  const [on, setOn] = useState(!!cols[c.key]);
  return <input type="checkbox" checked={on} disabled={c.always} onChange={(e) => { setOn(e.target.checked); toggle(c.key, e.target.checked); }} />;
}

function CertificateList() {
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const f = filtersFrom(sp);
  const modal = useModal();
  const toast = useToast();
  const { me } = useLab();
  const { refreshLabCounts } = useDash();
  const [draft, setDraft] = useState({ q: f.q, numbers: f.numbers, issued_from: f.issued_from, issued_to: f.issued_to, report_format: f.report_format, color: f.color, clarity: f.clarity, document_number: f.document_number });
  const [more, setMore] = useState(!!(f.issued_from || f.issued_to || f.report_format || f.color || f.clarity || f.document_number));
  const [cols, setCols] = useState(loadCols);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [selected, setSelected] = useState(() => new Set());
  const seen = useRef(new Map()); // id -> row, so a selection survives paging
  const colsRef = useRef(cols);
  colsRef.current = cols;

  const update = useCallback((patch, keepPage) => {
    setSp((prev) => {
      const cur = filtersFrom(prev);
      const next = { ...cur, ...patch };
      if (!keepPage) next.page = 1;
      const out = {};
      Object.keys(next).forEach((k) => {
        if (k === 'page' && next.page === 1) return;
        if (k === 'status' && next.status === 'all') return;
        out[k] = next[k];
      });
      return new URLSearchParams(qs(out).slice(1));
    }, { replace: true });
  }, [setSp]);

  // Debounce text filters into the URL.
  useEffect(() => {
    const t = setTimeout(() => {
      const changed = Object.keys(draft).some((k) => draft[k] !== f[k]);
      if (changed) update(draft);
    }, 280);
    return () => clearTimeout(t);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  const key = sp.toString();
  const load = useCallback(async () => {
    const cur = filtersFrom(new URLSearchParams(key));
    try {
      const { page, ...rest } = cur;
      delete rest.new;
      setData(await api('/api/certificates' + qs({ ...rest, page, page_size: PAGE_SIZE })));
      setError(null);
    } catch (err) { setError(err); setData(null); }
  }, [key]);
  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (sp.get('new') === '1') {
      modal.open(({ close }) => <NewCertificate close={close} />);
      setSp((prev) => { const n = new URLSearchParams(prev); n.delete('new'); return n; }, { replace: true });
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openNew = () => modal.open(({ close }) => <NewCertificate close={close} />);
  const openCert = (id) => modal.open(({ close }) => <CertificateWindow id={id} close={close} onChanged={load} />, { size: 'wide' });
  const openCols = () => modal.open(({ close }) => <ColumnsModal cols={colsRef.current} setCols={setCols} close={close} />);

  function clearAll() {
    setDraft({ q: '', numbers: '', issued_from: '', issued_to: '', report_format: '', color: '', clarity: '', document_number: '' });
    setSp(new URLSearchParams(), { replace: true });
  }

  // Tick every finished certificate matching the current filters, on all pages (server caps at 200 = one print job).
  async function selectAllPages() {
    try {
      const { page, ...rest } = filtersFrom(sp);
      const res = await api('/api/certificates' + qs({ ...rest, ids_only: 1 }));
      res.items.forEach((c) => { if (!seen.current.has(c.id)) seen.current.set(c.id, { ...c, status: 'finished' }); });
      setSelected((s) => { const n = new Set(s); res.items.forEach((c) => n.add(c.id)); return n; });
      toast(res.total > res.items.length
        ? `Selected the first ${res.items.length} of ${res.total} finished certificates (200 per print job).`
        : `Selected ${res.items.length} finished certificate(s).`, 'success');
    } catch (err) { toast('Could not select all certificates: ' + err.message, 'error'); }
  }

  async function bulk(action) {
    const ids = [...selected];
    if (action === 'delete') {
      if (!(await modal.confirm('Delete certificates?', `${ids.length} certificate(s) will be removed from lists and public pages.`, 'Delete', true))) return;
      try {
        await api('/api/certificates/bulk', { ids, action });
        toast(`Deleted ${ids.length} certificate(s).`, 'success');
        setSelected(new Set());
        load(); refreshLabCounts();
      } catch (err) { toast(err.message, 'error'); }
      return;
    }
    if (action === 'jpegs') {
      try { downloadBlob(await apiBlob('/api/certificates/jpegs.zip', { ids }), 'certificate-cards.zip'); }
      catch (err) { toast('Could not build the JPEG ZIP. Only finished certificates can be exported.', 'error'); }
      return;
    }
    if (action === 'print') {
      const rows = ids.map((id) => seen.current.get(id)).filter(Boolean);
      const ready = rows.filter((c) => c.status === 'finished');
      const skipped = rows.filter((c) => c.status !== 'finished').map((c) => c.serial_no);
      if (!ready.length) { toast(`Not finished yet, so not printable: ${skipped.join(', ')}.`, 'error'); return; }
      if (skipped.length) toast(`Skipped (not finished): ${skipped.join(', ')}.`, 'info');
      nav('/dashboard/print/' + ready.map((c) => c.serial_no).sort((a, b) => a - b).join('-'));
      return;
    }
    try {
      const blob = await apiBlob('/api/certificates/bulk', { ids, action });
      window.open(URL.createObjectURL(blob), '_blank');
    } catch (err) { toast('Could not build the PDF.', 'error'); }
  }

  if (data) data.items.forEach((c) => seen.current.set(c.id, c));
  const visible = COLUMNS.filter((c) => cols[c.key]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  const allOn = data && data.items.length && data.items.every((c) => selected.has(c.id));
  const pick = (id, on) => setSelected((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });

  return (
    <>
      <div className="page-head"><h2>Certificates</h2><span className="count">{data ? data.total + ' found' : error ? '' : '…'}</span>
        <span className="spacer" />
        <div className="page-actions">
          <button className="btn-mini" onClick={() => setMore((m) => !m)}>More filters</button>
          <button className="btn-mini gold" onClick={openNew}>+ New certificate</button>
        </div>
      </div>
      <div className="filters">
        <input className="f-input grow" aria-label="Search certificates" placeholder="Search id, customer, phone, description, colour, comments"
          value={draft.q} onChange={(e) => setDraft({ ...draft, q: e.target.value })} />
        <input className="f-input" aria-label="Filter by certificate number" placeholder="Numbers e.g. 12,20-30,>5" style={{ minWidth: 200 }}
          value={draft.numbers} onChange={(e) => setDraft({ ...draft, numbers: e.target.value })} />
        <div className="chips">
          {['all', 'finished', 'not_finished'].map((s) => (
            <button key={s} className="chip sm" aria-selected={String(f.status === s)} onClick={() => update({ status: s })}>
              {s === 'all' ? 'All' : s === 'finished' ? 'Finished' : 'Not finished'}</button>
          ))}
        </div>
        <div className="chips">
          {TYPES.map((t) => {
            const on = f.type.includes(t);
            return <button key={t} className="chip sm" aria-selected={String(on)}
              onClick={() => update({ type: on ? f.type.filter((x) => x !== t) : [...f.type, t] })}>{TYPE_LABEL[t]}</button>;
          })}
        </div>
      </div>
      <div className={`more-filters${more ? ' open' : ''}`}>
        <label className="f-label" style={{ width: '100%', margin: 0 }}>Issued between</label>
        {MORE.map(([k, label, type]) => (
          <input key={k} className="f-input" type={type || 'text'} aria-label={label} placeholder={label}
            value={draft[k]} onChange={(e) => setDraft({ ...draft, [k]: e.target.value })} />
        ))}
        <button className="btn-mini" onClick={clearAll}>Clear filters</button>
      </div>
      {selected.size > 0 && (
        <div className="bulk-bar">{selected.size} selected<span className="spacer" />
          <button className="btn-mini gold" onClick={() => bulk('print')}>Print</button>
          <button className="btn-mini" onClick={() => bulk('jpegs')}>Download JPEGs</button>
          {me.role === 'admin' && <button className="btn-mini danger" onClick={() => bulk('delete')}>Delete</button>}
        </div>
      )}
      {allOn && data.total > data.items.length && (
        <div className="bulk-bar">All {data.items.length} on this page are selected.<span className="spacer" />
          <button className="btn-mini" onClick={selectAllPages}>Select all finished certificates in this list ({data.total} found)</button>
        </div>
      )}
      <div className="card" style={{ paddingTop: 14 }}>
        {error ? <Empty title="Could not load certificates" note={error.message} />
          : !data ? <Loading />
          : !data.items.length ? <Empty title="No certificates match" note="Try clearing a filter or searching for something else." />
          : (
            <>
              <div className="table-scroll"><table className="table">
                <thead><tr>
                  <th style={{ width: 34 }}><input type="checkbox" aria-label="Select all rows" checked={!!allOn}
                    onChange={(e) => setSelected((s) => { const n = new Set(s); data.items.forEach((c) => (e.target.checked ? n.add(c.id) : n.delete(c.id))); return n; })} /></th>
                  {visible.map((c) => <th key={c.key}>{c.label}</th>)}
                  <th className="actions">Actions</th>
                </tr></thead>
                <tbody>{data.items.map((c) => (
                  <tr key={c.id}>
                    <td><input type="checkbox" aria-label="Select certificate" checked={selected.has(c.id)} onChange={(e) => pick(c.id, e.target.checked)} /></td>
                    {visible.map((col) => <FragmentCell key={col.key}>{cell(c, col.key, openCert)}</FragmentCell>)}
                    <td className="actions">
                      {c.status === 'finished' && <><a className="linkish" href={'/view/' + encodeURIComponent(c.cert_no)} target="_blank" rel="noopener noreferrer">View</a> · </>}
                      <Link className="linkish" to={'/dashboard/certs/finish/' + c.id}>Edit</Link>
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
              <Pager page={data.page} pages={pages} label={`Page ${data.page} of ${pages} · ${data.total} certificates`}
                onPage={(p) => { update({ page: p }, true); window.scrollTo(0, 0); }} />
            </>
          )}
      </div>
    </>
  );
}

function FragmentCell({ children }) { return children; }

export default function Certificates() {
  const [sp, setSp] = useSearchParams();
  const verify = sp.get('tab') === 'verify';
  return (
    <>
      <div className="tabs">
        <button aria-selected={String(!verify)} onClick={() => setSp({}, { replace: true })}>All certificates</button>
        <button aria-selected={String(verify)} onClick={() => setSp({ tab: 'verify' }, { replace: true })}>Verify</button>
      </div>
      {verify ? <VerifyTab /> : <CertificateList />}
    </>
  );
}
