/* Lab reception: documents list, New/Edit document modal, View sheet, Close/Reopen, PDFs. */
import { useCallback, useEffect, useState, useId } from 'react';
import { Link } from 'react-router-dom';
import { api, apiUrl, qs } from '../../lib/api.js';
import { initials, num, todayIso, wt3 } from '../../lib/format.js';
import { priceMap } from '../../lib/prices.js';
import Combo from '../../components/Combo.jsx';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading, Pager, StatusPill } from '../../components/Common.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';
import { useCustomerModals } from './Clients.jsx';

const TYPES = ['JD', 'GS', 'LD', 'RD'];
const FALLBACK = {
  item: ['Ring', 'Nosepin', 'One Pair of Earrings', 'One Pair of Bangles', 'Two Pair of Bangles', 'Bracelet', 'Pendant', 'Pendant with Chain',
    'Necklace', 'Necklace with Pendant', 'Mangalsutra', 'Mangalsutra with Chain', 'Vaddanam', 'Attachments', 'Loose Diamond', 'Natural Rough Diamond'],
  metal: ['Yellow Gold', 'White Gold', 'Rose Gold', 'Gold', 'Platinum', 'Silver', 'Two Tone Gold'],
  item_type: ['Jewellery', 'Natural Diamond', 'Lab Grown Diamond', 'Gemstone', 'Rudraksh'],
};
let lookupsCache = null;
export async function itemSuggestions() {
  if (lookupsCache) return lookupsCache;
  try {
    const res = await api('/api/admin/lookups');
    const v = (k) => (res.kinds[k] || []).map((r) => r.value);
    lookupsCache = { item: v('item_description'), metal: v('metal'), item_type: v('item_type') };
  } catch (e) { lookupsCache = FALLBACK; }
  return lookupsCache;
}

// Weights: digits + one dot, up to 3 decimals while typing; padded to at least 2 decimals.
const cleanWt = (v) => {
  const t = String(v).replace(/[^\d.]/g, '');
  const i = t.indexOf('.');
  return i < 0 ? t : t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '').slice(0, 3);
};
const padWt = (v) => {
  let t = cleanWt(v);
  if (t === '' || t === '.') return '';
  if (t.startsWith('.')) t = '0' + t;
  const [a, b = ''] = t.split('.');
  return a + '.' + b.padEnd(2, '0');
};

const blankLine = (prices = {}) => ({ key: Math.random(), report_type: 'JD', description: '', weight_g: '', ct_wt: '', pcs: '', metal: '', style: '', amount: prices.JD || '' });

function DocumentForm({ existing, init, close, onSaved, reopen }) {
  const uid = useId();
  const toast = useToast();
  const { refreshLabCounts } = useDash();
  const { newCustomer, editCustomer } = useCustomerModals();
  const isEdit = !!existing;
  const doc = existing ? existing.document : null;
  const [lk, setLk] = useState(lookupsCache || FALLBACK);
  const [s, setS] = useState(() => init || {
    picked: doc ? { id: doc.customer_id, name: doc.customer_name, phone: doc.customer_phone } : null,
    phone: doc ? doc.customer_phone || '' : '',
    name: doc ? doc.customer_name_snapshot || '' : '',
    contact: doc ? doc.contact_person || '' : '',
    submitted: doc ? doc.submitted_by || '' : '',
    detail: doc ? doc.reception_detail || '' : 'Reception',
    itemType: doc ? doc.item_type || '' : '',
    delivery: doc && doc.delivery_date ? String(doc.delivery_date).slice(0, 10) : todayIso(),
    comments: doc ? doc.comments || '' : '',
    lines: isEdit && existing.lines.length
      ? existing.lines.map((l) => ({ key: l.id, id: l.id, report_type: l.report_type || 'JD', description: l.description || '', weight_g: wt3(l.weight_g), ct_wt: padWt(num(l.ct_wt)), pcs: l.pcs != null ? String(l.pcs) : '', metal: l.metal || '', style: l.style || '', amount: l.amount != null ? String(Number(l.amount)) : '' }))
      : [blankLine()],
  });
  const [hits, setHits] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (v) => setS((p) => ({ ...p, [k]: v }));
  const inp = (k) => (e) => set(k)(e.target.value);

  const [prices, setPrices] = useState({});
  useEffect(() => { itemSuggestions().then(setLk); }, []);
  useEffect(() => {
    priceMap().then((m) => {
      setPrices(m);
      // New, untouched lines start at the price-list amount for their report type.
      setS((p) => ({ ...p, lines: p.lines.map((l) => (!l.id && l.amount === '' && !l.amountTouched ? { ...l, amount: m[l.report_type] || '' } : l)) }));
    });
  }, []);
  useEffect(() => {
    if (isEdit || s.picked || !s.phone.trim()) { setHits(null); return undefined; }
    const t = setTimeout(async () => {
      try { setHits((await api('/api/customers/lookup?q=' + encodeURIComponent(s.phone.trim()))).items); } catch (e) { setHits([]); }
    }, 220);
    return () => clearTimeout(t);
  }, [s.phone, s.picked, isEdit]);

  const choose = (c) => { setS((p) => ({ ...p, picked: c, phone: c.phone, name: c.name || '', contact: c.contact_person || '' })); setHits(null); };
  const setLine = (i, k, v) => setS((p) => ({ ...p, lines: p.lines.map((l, j) => (j === i ? { ...l, [k]: v } : l)) }));
  const delLine = (i) => setS((p) => ({ ...p, lines: p.lines.length === 1 ? [blankLine(prices)] : p.lines.filter((_, j) => j !== i) }));

  function plus() {
    const snapshot = s;
    if (s.picked) { editCustomer(s.picked.id, () => reopen(snapshot)); return; }
    newCustomer(s.phone.trim(), (c) => reopen({ ...snapshot, picked: c, phone: c.phone, name: c.name || '', contact: c.contact_person || '' }));
  }

  async function save() {
    if (!s.picked && !isEdit) { toast('Choose a customer first.', 'error'); return; }
    const lines = s.lines.map(({ key, ...l }) => Object.fromEntries(Object.entries({ ...l, weight_g: wt3(l.weight_g), ct_wt: padWt(l.ct_wt) }).map(([k, v]) => [k, typeof v === 'string' ? v.trim() : v])))
      .filter((l) => l.description);
    if (!lines.length) { toast('Add at least one line with a description.', 'error'); return; }
    const payload = {
      customer_id: s.picked ? s.picked.id : 0, customer_name: s.name, customer_name_snapshot: s.name, contact_person: s.contact,
      submitted_by: s.submitted, reception_detail: s.detail, item_type: s.itemType, comments: s.comments, delivery_date: s.delivery, lines,
    };
    setBusy(true);
    try {
      if (isEdit) {
        await api('/api/documents/' + doc.id, payload, 'PATCH');
        toast(`Document #${doc.number} updated.`, 'success');
      } else {
        const res = await api('/api/documents', payload);
        toast(res.message, 'success', { title: 'Saved' });
      }
      close();
      refreshLabCounts();
      if (onSaved) onSaved();
    } catch (e) { setBusy(false); toast(e.message, 'error'); }
  }

  return (
    <ModalFrame title={isEdit ? `Edit document #${doc.number}` : 'New document'} onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button>
        <button className="btn-mini gold" disabled={(!s.picked && !isEdit) || busy} onClick={save}>{isEdit ? 'Save changes' : 'Save document'}</button></>}>
      <div className="form-grid">
        <div className="cust-picker full">
          <label className="f-label" htmlFor={`${uid}-phone`}>Phone</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input id={`${uid}-phone`} className="f-input" aria-label="Customer name or phone" placeholder="Name or phone" autoComplete="off" autoFocus={!isEdit}
              value={s.phone} disabled={isEdit} onChange={(e) => setS((p) => ({ ...p, phone: e.target.value, picked: null }))} />
            <button className="btn-mini" type="button" title={s.picked ? 'Edit this customer' : 'Add customer'} onClick={plus}>{s.picked ? '✎' : '+'}</button>
          </div>
          {hits && (
            <div className="cust-list">
              {hits.length ? hits.map((c) => (
                <button type="button" key={c.id} onClick={() => choose(c)}>
                  <span className="ava">{initials(c.name)}</span><span><strong>{c.name}</strong><small>{c.phone}</small></span>
                </button>
              )) : <div className="empty">No customer matches. <span className="make">Use + to add one.</span></div>}
            </div>
          )}
          <p className="f-hint">{s.picked ? `Customer: ${s.picked.name}${s.picked.phone ? ` (${s.picked.phone})` : ''}` : 'Choose a customer to continue.'}</p>
        </div>
        <div><label className="f-label" htmlFor={`${uid}-1`}>Customer name</label><input id={`${uid}-1`} className="f-input" value={s.name} onChange={inp('name')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-2`}>Contact person</label><input id={`${uid}-2`} className="f-input" value={s.contact} onChange={inp('contact')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-3`}>Submitted by</label><input id={`${uid}-3`} className="f-input" value={s.submitted} onChange={inp('submitted')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-4`}>Reception detail</label><input id={`${uid}-4`} className="f-input" value={s.detail} onChange={inp('detail')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-5`}>Item type</label><Combo id={`${uid}-5`} values={lk.item_type} value={s.itemType} onChange={set('itemType')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-6`}>Delivery date</label><input id={`${uid}-6`} className="f-input" type="date" value={s.delivery} onChange={inp('delivery')} /></div>
        <div className="full"><label className="f-label" htmlFor={`${uid}-7`}>Grading request / comments</label><textarea id={`${uid}-7`} className="f-area" value={s.comments} onChange={inp('comments')} /></div>
      </div>
      <div className="items-head"><h4>Items</h4><span className="f-hint">A certificate is started for every line with a description.</span></div>
      <div className="item-cols-label lab-line-head"><span>Report</span><span>Description</span><span>Weight</span><span>Ct wt</span><span>Pcs</span><span>Metal</span><span>Style</span><span>Amount (Rs.)</span><span /></div>
      <div>
        {s.lines.map((l, i) => (
          <div className="item-row lab-line" key={l.key}>
            <select className="f-input" aria-label="Report type" value={l.report_type} onChange={(e) => { const v = e.target.value; setS((p) => ({ ...p, lines: p.lines.map((x, j) => (j === i ? { ...x, report_type: v, ...(x.amountTouched || x.id ? {} : { amount: prices[v] || '' }) } : x)) })); }}>
              {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <Combo values={lk.item} value={l.description} onChange={(v) => setLine(i, 'description', v)} placeholder="Description" aria-label="Item description" />
            <label className="ll"><span className="ll-t">Weight (g)</span><input className="f-input" aria-label="Weight in grams" inputMode="decimal" placeholder="000.000" value={l.weight_g} onChange={(e) => setLine(i, 'weight_g', cleanWt(e.target.value))} onBlur={() => setLine(i, 'weight_g', wt3(l.weight_g))} /></label>
            <label className="ll"><span className="ll-t">Ct wt</span><input className="f-input" aria-label="Carat weight" inputMode="decimal" placeholder="000.000" value={l.ct_wt} onChange={(e) => setLine(i, 'ct_wt', cleanWt(e.target.value))} onBlur={() => setLine(i, 'ct_wt', padWt(l.ct_wt))} /></label>
            <label className="ll"><span className="ll-t">Pcs</span><input className="f-input" aria-label="Pieces" inputMode="numeric" placeholder="Pcs" value={l.pcs} onChange={(e) => setLine(i, 'pcs', e.target.value)} /></label>
            <Combo values={lk.metal} value={l.metal} onChange={(v) => setLine(i, 'metal', v)} placeholder="Metal" aria-label="Metal" />
            <label className="ll"><span className="ll-t">Style</span><input className="f-input" aria-label="Style number" placeholder="Style" value={l.style} onChange={(e) => setLine(i, 'style', e.target.value)} /></label>
            <label className="ll"><span className="ll-t">Amount (Rs.)</span><input className="f-input" aria-label="Amount in rupees" inputMode="decimal" placeholder="0.00" value={l.amount} onChange={(e) => setS((p) => ({ ...p, lines: p.lines.map((x, j) => (j === i ? { ...x, amount: e.target.value.replace(/[^0-9.]/g, ''), amountTouched: true } : x)) }))} /></label>
            <button className="del" type="button" aria-label="Remove line" onClick={() => delLine(i)}><svg viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12" /></svg></button>
          </div>
        ))}
      </div>
      <button className="add-item" type="button" onClick={() => setS((p) => ({ ...p, lines: [...p.lines, blankLine(prices)] }))}>
        <svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" /></svg>Add line</button>
    </ModalFrame>
  );
}

function ViewDocument({ id, close, onEdit, onChanged }) {
  const toast = useToast();
  const { refreshLabCounts } = useDash();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => { api('/api/documents/' + id).then(setData, setError); }, [id]);
  if (error) return <ModalFrame title="Document" onClose={close}><Empty title="Could not load" note={error.message} /></ModalFrame>;
  if (!data) return <ModalFrame title="Document" onClose={close}><Loading /></ModalFrame>;
  const d = data.document;
  async function toggle() {
    try {
      await api(`/api/documents/${d.id}/${d.status === 'active' ? 'close' : 'reopen'}`, {});
      toast(d.status === 'active' ? 'Document closed.' : 'Document reopened.', 'success');
      close(); refreshLabCounts(); if (onChanged) onChanged();
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title={`Document #${d.number}`} onClose={close}>
      <div className="detail-grid">
        <div className="detail-section"><h4>Items</h4>
          <table className="items-table"><thead><tr><th>#</th><th>Item</th><th>Certificate</th><th>Weight</th><th>Ct wt</th><th>Pcs</th></tr></thead>
            <tbody>{data.lines.map((l) => (
              <tr key={l.id || l.serial}>
                <td className="mono">{String(l.serial).padStart(2, '0')}</td>
                <td className="it-name">{l.description}<small>{[l.metal, l.style ? 'Style ' + l.style : ''].filter(Boolean).join(' · ')}</small></td>
                <td>{l.cert_no ? <><Link className="linkish" to={'/dashboard/certs/finish/' + l.cert_id} onClick={close}>{l.cert_no}</Link>
                  <span className="long-code"><StatusPill status={l.certificate_status} /></span></> : '—'}</td>
                <td>{l.weight_g != null ? wt3(l.weight_g) + ' g' : '—'}</td>
                <td>{l.ct_wt != null ? num(l.ct_wt) : '—'}</td>
                <td>{l.pcs != null ? String(l.pcs) : '—'}</td>
              </tr>
            ))}</tbody></table>
        </div>
        <div className="detail-section"><h4>Details</h4>
          <div className="cust-card">
            <div className="nm"><span className="ava">{initials(d.customer_name)}</span>
              <span><strong>{d.customer_name_snapshot || d.customer_name}</strong><small>{d.phone_snapshot || d.customer_phone}</small></span></div>
            <dl>
              <dt>Contact</dt><dd>{d.contact_person || '—'}</dd>
              <dt>Submitted by</dt><dd>{d.submitted_by || '—'}</dd>
              <dt>Received</dt><dd>{d.received_at_display}</dd>
              <dt>Reception</dt><dd>{d.reception_detail || '—'}</dd>
              <dt>Delivery</dt><dd>{d.delivery_date_display}</dd>
              <dt>Item type</dt><dd>{d.item_type || '—'}</dd>
              <dt>Status</dt><dd>{d.status === 'active' ? <span className="pill pill-green">Active</span> : <span className="pill">Closed</span>}</dd>
            </dl>
          </div>
          {d.comments && <p className="f-hint" style={{ marginTop: 12 }}><strong>Comments:</strong> {d.comments}</p>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 20, flexWrap: 'wrap' }}>
        <a className="btn-mini" href={apiUrl(`/api/documents/${d.id}/receipt.pdf`)} target="_blank" rel="noopener noreferrer">Document</a>
        <a className="btn-mini" href={apiUrl(`/api/documents/${d.id}/jobsheet.pdf`)} target="_blank" rel="noopener noreferrer">Job sheet</a>
        <a className="btn-mini" href={apiUrl(`/api/documents/${d.id}/certificates.pdf`)} target="_blank" rel="noopener noreferrer">Print certificates</a>
        <span style={{ flex: 1 }} />
        <button className="btn-mini" onClick={() => onEdit(data)}>Edit</button>
        <button className="btn-mini" onClick={toggle}>{d.status === 'active' ? 'Close' : 'Reopen'}</button>
      </div>
    </ModalFrame>
  );
}

export function useDocumentModals() {
  const modal = useModal();
  function openForm(existing, onSaved, init) {
    modal.open(({ close }) => (
      <DocumentForm existing={existing} init={init} close={close} onSaved={onSaved} reopen={(snap) => openForm(existing, onSaved, snap)} />
    ), { size: 'extra-wide' });
  }
  function openView(id, onChanged) {
    modal.open(({ close }) => <ViewDocument id={id} close={close} onChanged={onChanged} onEdit={(full) => openForm(full, onChanged)} />, { size: 'wide' });
  }
  return { openForm, openView };
}

export default function Intake() {
  const modal = useModal();
  const toast = useToast();
  const { refreshLabCounts } = useDash();
  const { newCustomer } = useCustomerModals();
  const { openForm, openView } = useDocumentModals();
  const [status, setStatus] = useState('active');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => { const t = setTimeout(() => { setQ(qInput); setPage(1); }, 260); return () => clearTimeout(t); }, [qInput]);
  const load = useCallback(async () => {
    try { setData(await api('/api/documents' + qs({ status, q, page, page_size: 50 }))); setError(null); } catch (e) { setError(e); }
  }, [status, q, page]);
  useEffect(() => { load(); }, [load]);

  async function edit(id) {
    try { openForm(await api('/api/documents/' + id), load); } catch (e) { toast(e.message, 'error'); }
  }
  async function closeDoc(id) {
    if (!(await modal.confirm('Close document?', 'It moves to the inactive list.', 'Close'))) return;
    try {
      await api(`/api/documents/${id}/close`, {});
      toast('Document closed.', 'success');
      refreshLabCounts(); load();
    } catch (e) { toast(e.message, 'error'); }
  }

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return (
    <>
      <div className="page-head"><h2>Reception</h2>
        <span className="count">{data ? `${data.total} ${status === 'active' ? 'active' : 'closed'} document${data.total === 1 ? '' : 's'}` : '…'}</span>
        <span className="spacer" />
        <div className="page-actions">
          <button className="btn-mini gold" onClick={() => openForm(null, load)}>New document</button>
          <button className="btn-mini" onClick={() => newCustomer('', null)}>New customer</button>
          <button className="btn-mini" onClick={() => { setStatus(status === 'active' ? 'closed' : 'active'); setPage(1); }}>
            {status === 'active' ? 'View inactive documents' : 'View active documents'}</button>
          <button className="btn-mini" onClick={load}>Refresh</button>
        </div>
      </div>
      <div className="filters">
        <input className="f-input grow" aria-label="Find a document" placeholder="Find by number, name or phone" value={qInput} onChange={(e) => setQInput(e.target.value)} />
      </div>
      <div className="card" style={{ paddingTop: 14 }}>
        {error ? <Empty title="Could not load documents" note={error.message} />
          : !data ? <Loading />
          : !data.items.length ? <Empty title="Nothing here yet" note={status === 'active' ? 'Take in goods with New document.' : 'No closed documents.'} />
          : (
            <>
              <div className="table-scroll"><table className="table">
                <thead><tr><th>Document</th><th>Customer</th><th>Items</th><th>Received</th><th>Delivery</th><th className="actions">Actions</th></tr></thead>
                <tbody>{data.items.map((d) => (
                  <tr key={d.id}>
                    <td><span className="mono-code">{d.number}</span></td>
                    <td><strong>{d.customer_name_snapshot || d.customer_name}</strong><span className="sub">{d.phone_snapshot || d.customer_phone}</span></td>
                    <td className="mono">{d.items}</td>
                    <td className="mono">{d.received_at_display}</td>
                    <td className="mono">{d.delivery_date_display}</td>
                    <td className="actions">
                      <button className="linkish" onClick={() => openView(d.id, load)}>View</button> · <button className="linkish" onClick={() => edit(d.id)}>Edit</button>
                      {d.status === 'active' && <> · <button className="linkish" onClick={() => closeDoc(d.id)}>Close</button></>}
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
              <Pager page={data.page} pages={pages} onPage={setPage} />
            </>
          )}
      </div>
    </>
  );
}
