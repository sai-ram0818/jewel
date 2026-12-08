/* Store reception: list, create customer, create/edit document, detail, archive/restore, print. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { fmtDateTimeLong, fmtPhone, inr, initials, numFmt } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { LoadingButton } from '../../components/Common.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';
import { RcKpi, useNewStoreCustomer } from './shared.jsx';

const TYPE_LABEL = { receipt: 'Receipt', invoice: 'Invoice', estimate: 'Estimate', repair: 'Repair job', order: 'Custom order' };
const RECEPTION_MODES = [['reception', 'Reception'], ['recheck', 'Recheck'], ['screening', 'Screening']];
const ITEM_TYPES = [['jewelry', 'Jewelry'], ['lab_grown', 'Lab-grown Jewelry'], ['natural_diamond', 'Natural Diamond'], ['uncut_diamond', 'Uncut Diamond']];
const REPORT_TYPES = [
  ['JD', 'JD — Jewellery (Diamond)'],
  ['LG', 'LG — Lab-Grown Diamond (Jewellery)'],
  ['LD', 'LD — Loose Diamond'],
  ['LL', 'LL — Loose Lab-Grown Diamond'],
  ['UD', 'UD — Uncut Diamond'],
  ['GS', 'GS — Gemstone'],
];
const METALS = ['Gold', 'Yellow Gold', 'White Gold'];
const DESCRIPTIONS = [
  'Ring', 'Nose Pin', 'One Pair of Earrings', 'One Pair of Bangles', 'Two Pairs of Bangles',
  'Bracelet', 'Pendant', 'Pendant with Chain', 'Necklace', 'Necklace with Pendant',
  'Mangal Sutra', 'Mangal Sutra with Chain', 'Vardhanam', 'Attachments',
  'Loose Diamond', 'Natural Rough Diamond',
];
const TYPE_CHIPS = [['', 'All'], ['receipt', 'Receipt'], ['invoice', 'Invoice'], ['estimate', 'Estimate'], ['repair', 'Repair'], ['order', 'Order']];

function ago(iso) {
  if (!iso) return '-';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  return Math.round(s / 86400) + ' d ago';
}
const fmtDeliv = (iso) => (iso ? new Date(iso + 'T00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : null);
const daysUntil = (iso) => {
  if (!iso) return null;
  const a = new Date(); a.setHours(0, 0, 0, 0);
  return Math.round((new Date(iso + 'T00:00') - a) / 86400000);
};
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let adminsCache = null;
async function getAdmins() {
  if (adminsCache) return adminsCache;
  try { const r = await api('/api/reception/admins'); adminsCache = r.admins; return r.admins; } catch (e) { return []; }
}

function DelivCell({ d }) {
  const txt = fmtDeliv(d.delivery_date);
  if (!txt) return <span className="deliv none">Not set</span>;
  const dd = daysUntil(d.delivery_date);
  let cls = ''; let note = '';
  if (d.status === 'delivered' || d.status === 'archived') note = d.delivered_at ? 'Delivered' : (d.archived_at ? 'Closed' : '');
  else if (dd < 0) { cls = 'overdue'; note = `Overdue by ${Math.abs(dd)}d`; }
  else if (dd === 0) { cls = 'today'; note = 'Today'; }
  else if (dd === 1) note = 'Tomorrow';
  else if (dd <= 7) note = `In ${dd} days`;
  return <span className={`deliv ${cls}`}>{txt}{note && <small>{note}</small>}</span>;
}

/* ------------------------------------------------------------ print */
function printDoc(d) {
  const c = d.customer;
  const rows = d.items.map((it) => `<tr>
    <td>${esc(it.name)}${it.category || it.purity ? `<br><small style="color:#666">${esc([it.category, it.purity].filter(Boolean).join(' · '))}</small>` : ''}</td>
    <td>${it.weight_g || ''}</td><td>${it.qty}</td>
    <td class="right">${inr.format(it.amount * it.qty)}</td></tr>`).join('');
  let area = document.getElementById('printArea');
  if (!area) { area = document.createElement('div'); area.id = 'printArea'; document.body.appendChild(area); }
  area.innerHTML = `<h1 style="font-family:Georgia,serif">Sairam Jewelers</h1>
    <p style="color:#666;margin:4px 0 24px">Crafted in gold. Trusted for generations.</p>
    <div style="display:flex;justify-content:space-between;margin-bottom:16px">
      <div><strong>${esc(TYPE_LABEL[d.doc_type] || d.doc_type)}</strong><br>${esc(d.doc_no)}</div>
      <div style="text-align:right">${esc(fmtDateTimeLong(d.created_at))}</div>
    </div>
    <div style="padding:12px;border:1px solid #ccc;margin-bottom:16px">
      <strong>${esc(c.name)}</strong><br>${esc([fmtPhone(c.phone), c.email].filter(Boolean).join(' · '))}
    </div>
    <table><thead><tr><th>Item</th><th>Wt (g)</th><th>Qty</th><th class="right">Amount</th></tr></thead>
      <tbody>${rows}</tbody>
      <tfoot><tr><th colspan="3" class="right">Total</th><th class="right">${inr.format(d.total_amount)}</th></tr></tfoot>
    </table>
    ${d.notes ? `<p style="margin-top:16px"><strong>Notes:</strong> ${esc(d.notes)}</p>` : ''}
    <p style="margin-top:32px;color:#666;font-size:12px">Please retain this receipt until collection. All weights and amounts are indicative at the time of receipt.</p>`;
  window.print();
}

/* --------------------------------------------------- customer picker */
function CustomerPicker({ picked, setPicked, mode, setMode, quick, setQuick }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState(null);
  const timer = useRef(null);

  const search = useCallback(async (term) => {
    try {
      const r = await api('/api/reception/customers?q=' + encodeURIComponent(term));
      setResults(r.customers);
    } catch (e) { setResults('error'); }
  }, []);

  useEffect(() => { if (!picked && mode === 'search') search(''); }, [picked, mode, search]);

  if (picked) {
    return (
      <div className="cust-picker">
        <div className="picked">
          <div className="ava" style={{ width: 38, height: 38, borderRadius: '50%', background: 'linear-gradient(135deg,#5BCBB2,var(--emerald))', color: '#fff', display: 'grid', placeItems: 'center', fontWeight: 700 }}>{initials(picked.name)}</div>
          <div><strong>{picked.name}</strong><small>{[fmtPhone(picked.phone), picked.email].filter(Boolean).join(' · ') || 'No contact on file'}</small></div>
          <button type="button" className="swap" onClick={() => { setPicked(null); setMode('search'); }}>Change</button>
        </div>
      </div>
    );
  }
  return (
    <div className="cust-picker">
      <div className="cust-switch" role="tablist">
        <button type="button" className="cs-tab" aria-selected={String(mode !== 'quick')} onClick={() => setMode('search')}>Find existing</button>
        <button type="button" className="cs-tab" aria-selected={String(mode === 'quick')} onClick={() => setMode('quick')}>Quick entry · walk-in</button>
      </div>
      <div className="cust-body">
        {mode === 'quick' ? (
          <div className="form-grid">
            <div><label className="f-label" htmlFor="qName">Customer name</label>
              <input id="qName" className="f-input" placeholder="e.g. Ananya Rao" autoComplete="off" value={quick.name} onChange={(e) => setQuick({ ...quick, name: e.target.value })} /></div>
            <div><label className="f-label" htmlFor="qPhone">Phone</label>
              <input id="qPhone" className="f-input" type="tel" placeholder="98765 43210" autoComplete="off" value={quick.phone} onChange={(e) => setQuick({ ...quick, phone: e.target.value })} /></div>
            <div className="full"><p className="f-hint">Fill in name, phone, or both. If the phone number is already on record, we&apos;ll reuse that customer.</p></div>
          </div>
        ) : (
          <div className="cust-picker">
            <input className="f-input" type="search" autoComplete="off" placeholder="Search by name, phone or email…" value={q}
              onFocus={() => search(q.trim())}
              onChange={(e) => { setQ(e.target.value); clearTimeout(timer.current); const v = e.target.value.trim(); timer.current = setTimeout(() => search(v), 180); }} />
            <div className="cust-list" hidden={results === null}>
              {results === 'error' ? <div className="empty">Could not search.</div>
                : results && results.length ? results.map((c) => (
                  <button type="button" key={c.id} onClick={() => setPicked(c)}>
                    <span className="ava">{initials(c.name)}</span>
                    <span><strong>{c.name}</strong><small>{[fmtPhone(c.phone), c.email].filter(Boolean).join(' · ') || 'No contact'}</small></span>
                  </button>
                )) : <div className="empty">No matches yet.</div>}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* --------------------------------------------------- new / edit form */
const newItem = () => ({ name: '', report: '', weight_g: '', ct_weight: '', qty: 1, metal: 'Gold', style: '' });

function DocForm({ existing, admins, me, close, onSaved }) {
  const toast = useToast();
  const isEdit = !!existing;
  const [picked, setPicked] = useState(existing ? existing.customer : null);
  const [mode, setMode] = useState('search');
  const [quick, setQuick] = useState({ name: '', phone: '' });
  const todayStr = () => new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({
    submitted_by: (existing && existing.submitted_by) || (me && me.name) || '',
    reception_mode: (existing && existing.reception_mode) || 'reception',
    item_type: (existing && existing.item_type) || 'jewelry',
    delivery_date: (existing && existing.delivery_date) || '',
    doc_date: (existing && existing.created_at) ? existing.created_at.slice(0, 10) : todayStr(),
    notes: (existing && existing.notes) || '',
    doc_type: (existing && existing.doc_type) || 'receipt',
  });
  const [items, setItems] = useState(existing ? existing.items.map((it) => ({
    name: it.name || '', report: it.report || '', weight_g: it.weight_g || '', ct_weight: it.ct_weight ?? '',
    qty: it.qty || 1, metal: it.metal || 'Gold', style: it.style || '',
    cert_id: it.cert_id || null, cert_no: it.cert_no || null,
  })) : [newItem()]);
  const [loading, setLoading] = useState(false);

  const total = items.reduce((s, it) => s + (Number(it.weight_g) || 0) * (Number(it.qty) || 1), 0);
  const setItem = (i, k, v) => {
    if (k === 'weight_g' && Number(v) > 99.999) v = '99.999';
    setItems(items.map((it, j) => (j === i ? { ...it, [k]: v } : it)));
  };

  async function save() {
    setLoading(true);
    try {
      let cust = picked;
      if (!cust && mode === 'quick') {
        const name = quick.name.trim(); const phone = quick.phone.trim();
        if (!name && !phone) throw new Error('Enter a customer name or phone number.');
        cust = (await api('/api/reception/customers', { name, phone })).customer;
      }
      if (!cust) throw new Error('Pick or create a customer first.');
      const payload = {
        ...f,
        doc_type: f.doc_type || 'receipt',
        customer_id: cust.id,
        delivery_date: f.delivery_date || null,
        doc_date: f.doc_date || null,
        items: items.filter((it) => (it.name || '').trim()),
      };
      if (!payload.items.length) throw new Error('Add at least one item (pick a description).');
      const r = isEdit
        ? await api('/api/reception/documents/' + existing.id, payload, 'PUT')
        : await api('/api/reception/documents', payload);
      toast(`${r.document.doc_no} ${isEdit ? 'updated' : 'created'}`, 'success', { title: isEdit ? 'Changes saved' : 'Document saved' });
      onSaved(r.document);
    } catch (err) { toast(err.message, 'error', { title: 'Could not save' }); } finally { setLoading(false); }
  }

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  return (
    <ModalFrame title={isEdit ? 'Edit document' : 'New document'}
      sub={isEdit ? <>Editing <strong>{existing.doc_no}</strong>. Every change is saved to the timeline.</> : 'Grading & reception form'}
      foot={<>
        <button className="btn-mini ghost" type="button" onClick={close}>Cancel</button>
        <LoadingButton className="btn-mini gold" type="button" loading={loading} onClick={save}>{isEdit ? 'Save changes' : 'Create document'}</LoadingButton>
      </>}>
      <section className="f-section">
        <div className="f-section-head"><h4>1. Customer</h4><p>Pick an existing customer, or capture a quick walk-in with name and/or phone.</p></div>
        <CustomerPicker picked={picked} setPicked={setPicked} mode={mode} setMode={setMode} quick={quick} setQuick={setQuick} />
      </section>

      <section className="f-section">
        <div className="f-section-head"><h4>2. Reception details</h4><p>Who received it, what kind of request this is, and when it is due back.</p></div>
        <div className="form-grid">
          <div><label className="f-label" htmlFor="dSubmitted">Submitted by</label>
            <input id="dSubmitted" className="f-input" list="adminsDl" autoComplete="off" value={f.submitted_by} onChange={set('submitted_by')} placeholder="Contact person at the counter" />
            <datalist id="adminsDl">{admins.map((a) => <option key={a.id} value={a.name} />)}</datalist>
          </div>
          <div><label className="f-label" htmlFor="dMode">Reception type</label>
            <select id="dMode" className="f-select" value={f.reception_mode} onChange={set('reception_mode')}>
              {RECEPTION_MODES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div><label className="f-label" htmlFor="dItemType">Item type</label>
            <select id="dItemType" className="f-select" value={f.item_type} onChange={set('item_type')}>
              {ITEM_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select></div>
          <div><label className="f-label" htmlFor="dDocDate">Document date</label>
            <input id="dDocDate" className="f-input" type="date" value={f.doc_date} onChange={set('doc_date')} />
            <p className="f-hint">Defaults to today. Change it only to backdate this document.</p></div>
          <div><label className="f-label" htmlFor="dDeliv">Expected delivery date</label>
            <input id="dDeliv" className="f-input" type="date" value={f.delivery_date} onChange={set('delivery_date')} /></div>
          <div className="full"><label className="f-label" htmlFor="dNotes">Grading request / Comments</label>
            <textarea id="dNotes" className="f-area" rows="2" placeholder="Prong check, re-polishing, specific grading request, etc." value={f.notes} onChange={set('notes')} /></div>
        </div>
      </section>

      <section className="f-section">
        <div className="f-section-head" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <div><h4>3. Items</h4><p>Each line gets its own serial, report and metal info.</p></div>
          <div className="f-section-aside" style={{ fontSize: 13, color: 'var(--muted)' }}>Total weight: <strong style={{ color: 'var(--text)', fontVariantNumeric: 'tabular-nums' }}>{(Math.round(total * 1000) / 1000).toFixed(3)} g</strong></div>
        </div>
        <div className="items-wrap">
          <div className="items-grid-head">
            <span>#</span><span>Report</span><span>Description</span><span>Weight (g)</span><span>CT wt</span><span>Pieces</span><span>Metal</span><span>Style</span><span>Certificate</span><span />
          </div>
          <div>
            {items.map((it, i) => (
              <div className="items-grid-row" key={i}>
                <span className="serial">{i + 1}</span>
                <select className="f-select" value={it.report} onChange={(e) => setItem(i, 'report', e.target.value)}>
                  <option value="">Select…</option>
                  {REPORT_TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  {it.report && !REPORT_TYPES.some(([v]) => v === it.report) && <option value={it.report}>{it.report}</option>}
                </select>
                <select className="f-select" value={it.name} onChange={(e) => setItem(i, 'name', e.target.value)}>
                  <option value="">Select…</option>
                  {DESCRIPTIONS.map((d) => <option key={d} value={d}>{d}</option>)}
                  {it.name && !DESCRIPTIONS.includes(it.name) && <option value={it.name}>{it.name}</option>}
                </select>
                <input className="f-input num" type="number" inputMode="decimal" min="0" max="99.999" step="0.001" placeholder="0.000" value={it.weight_g} onChange={(e) => setItem(i, 'weight_g', e.target.value)} />
                <input className="f-input num" type="number" inputMode="decimal" min="0" step="0.001" placeholder="0.000" value={it.ct_weight} onChange={(e) => setItem(i, 'ct_weight', e.target.value)} />
                <input className="f-input num" type="number" min="1" step="1" value={it.qty} onChange={(e) => setItem(i, 'qty', e.target.value)} />
                <select className="f-select" value={it.metal} onChange={(e) => setItem(i, 'metal', e.target.value)}>
                  {METALS.map((m) => <option key={m} value={m}>{m}</option>)}
                  {it.metal && !METALS.includes(it.metal) && <option value={it.metal}>{it.metal}</option>}
                </select>
                <input className="f-input" placeholder="e.g. Halo solitaire" value={it.style} onChange={(e) => setItem(i, 'style', e.target.value)} />
                <span className="cert">
                  {it.cert_no
                    ? <Link to={'/dashboard/certs/finish/' + it.cert_id} onClick={close} title="Open this certificate">{it.cert_no}</Link>
                    : <span className="none" title="The certificate number is created when the document is saved">On save</span>}
                </span>
                <button type="button" className="del" aria-label="Remove line" disabled={items.length === 1}
                  onClick={() => items.length > 1 && setItems(items.filter((_, j) => j !== i))}><Icon name="trash" /></button>
              </div>
            ))}
          </div>
          <button type="button" className="add-item" onClick={() => setItems([...items, newItem()])}><Icon name="plus" />Add a line</button>
        </div>
      </section>
    </ModalFrame>
  );
}

/* ------------------------------------------------------- detail view */
function evLabel(kind) {
  return ({ created: 'Document created', status: 'Status updated', delivered: 'Delivered', archived: 'Archived', restored: 'Restored' })[kind] || kind;
}

function Detail({ id, close, reload, openEdit }) {
  const toast = useToast();
  const modal = useModal();
  const [state, setState] = useState(null);
  const [error, setError] = useState(null);

  const fetchIt = useCallback(async () => {
    try { setState(await api('/api/reception/documents/' + id)); } catch (err) { setError(err.message); }
  }, [id]);
  useEffect(() => { fetchIt(); }, [fetchIt]);

  if (error) {
    return <ModalFrame title="Document not found"><div className="rc-empty"><strong>{error}</strong></div></ModalFrame>;
  }
  if (!state) return <div className="modal-body"><div className="sk-card" style={{ height: 360 }} /></div>;

  const d = state.document;
  const events = state.events;
  const c = d.customer;
  const typeLabel = TYPE_LABEL[d.doc_type] || d.doc_type;
  const next = d.status === 'pending' ? { to: 'ready', label: 'Mark as ready' }
    : d.status === 'ready' ? { to: 'delivered', label: 'Mark delivered' }
      : d.status === 'delivered' ? { to: 'ready', label: 'Undo delivery' } : null;

  /* prompts replace the detail in the single modal slot, then it is reopened */
  const reopen = () => modal.open(({ close: c2 }) => <Detail id={id} close={c2} reload={reload} openEdit={openEdit} />, { size: 'wide' });

  async function changeStatus(to) {
    let deliveredTo = null;
    if (to === 'delivered') {
      deliveredTo = await modal.prompt('Mark delivered', 'Name of the person collecting this?', c.name, { required: true, okLabel: 'Mark delivered' });
      if (!deliveredTo) { reopen(); return; }
    }
    try {
      await api(`/api/reception/documents/${d.id}/status`, { status: to, delivered_to: deliveredTo });
      toast(`Marked as ${to}`, 'success');
      reload();
    } catch (err) { toast(err.message, 'error', { title: 'Could not update' }); }
    if (to === 'delivered') reopen(); else fetchIt();
  }
  async function archive() {
    const reason = await modal.prompt(`Close ${d.doc_no}`, 'Reason for archiving? (optional)', '', { okLabel: 'Close document' });
    if (reason === null) { reopen(); return; }
    try {
      await api(`/api/reception/documents/${d.id}/archive`, { reason });
      toast(`${d.doc_no} archived`, 'success');
      reload();
    } catch (err) { toast(err.message, 'error'); reopen(); }
  }
  async function restore() {
    try {
      await api(`/api/reception/documents/${d.id}/restore`, {});
      toast(`${d.doc_no} restored`, 'success');
      close(); reload();
    } catch (err) { toast(err.message, 'error'); }
  }

  return (
    <>
      <div className="detail-head">
        <div className="ic"><Icon name="docLines" /></div>
        <div className="meta">
          <div className="doc-no">{d.doc_no}</div>
          <h3>{typeLabel} · {c.name}</h3>
          <div className="pills">
            <span className={`badge ${d.status}`}>{d.status}</span>
            <span className="type-pill">{typeLabel}</span>
            <span className="pill">Created {ago(d.created_at)}</span>
            {d.delivered_at && <span className="pill pill-green"><span className="dot" />Delivered {ago(d.delivered_at)}</span>}
          </div>
        </div>
        <button className="modal-close close" type="button" aria-label="Close" onClick={close}><Icon name="close" /></button>
      </div>
      <div className="detail-body">
        <div className="detail-grid">
          <div className="detail-section">
            <h4>Items ({d.items.length})</h4>
            <table className="items-table">
              <thead><tr><th>Item</th><th>Wt</th><th>Qty</th><th>Rate</th><th>Amount</th></tr></thead>
              <tbody>{d.items.map((it) => (
                <tr key={it.id}>
                  <td className="it-name">{it.name}<small>{[it.category, it.purity, it.hallmark_no && 'HUID ' + it.hallmark_no].filter(Boolean).join(' · ')}</small></td>
                  <td>{it.weight_g ? (Math.round(it.weight_g * 100) / 100) + ' g' : '-'}</td>
                  <td>{numFmt.format(it.qty || 1)}</td>
                  <td>{inr.format(it.amount || 0)}</td>
                  <td>{inr.format((it.amount || 0) * (it.qty || 1))}</td>
                </tr>
              ))}</tbody>
              <tfoot><tr><td colSpan="2">Total</td><td>{numFmt.format(d.pieces)}</td><td /><td>{inr.format(d.total_amount || 0)}</td></tr></tfoot>
            </table>
            <div className="totals">
              <div><span className="muted">Total weight</span><span>{Math.round(d.total_weight_g * 1000) / 1000} g</span></div>
              <div><span className="muted">Pieces</span><span>{numFmt.format(d.pieces)}</span></div>
              <div className="big"><span>Total amount</span><span>{inr.format(d.total_amount || 0)}</span></div>
            </div>
            {d.notes && <div className="detail-section" style={{ marginTop: 20 }}><h4>Notes</h4><p style={{ margin: 0, color: 'var(--muted)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{d.notes}</p></div>}
          </div>
          <div className="detail-section">
            <h4>Customer</h4>
            <div className="cust-card">
              <div className="nm"><span className="ava">{initials(c.name)}</span><div><strong>{c.name}</strong><small>Reception customer #{c.id}</small></div></div>
              <dl>
                {c.phone && <><dt>Phone</dt><dd>{fmtPhone(c.phone)}</dd></>}
                {c.email && <><dt>Email</dt><dd>{c.email}</dd></>}
                {!c.phone && !c.email && <><dt>Contact</dt><dd style={{ color: 'var(--faint)' }}>Not on file</dd></>}
              </dl>
            </div>
            <div className="detail-section" style={{ marginTop: 20 }}><h4>Delivery</h4>
              <div className="cust-card"><dl>
                {d.delivery_date && <><dt>Expected</dt><dd>{fmtDeliv(d.delivery_date)}</dd></>}
                {d.delivered_at && <><dt>Collected by</dt><dd>{d.delivered_to || '-'}</dd><dt>When</dt><dd>{fmtDateTimeLong(d.delivered_at)}</dd></>}
                {!d.delivery_date && !d.delivered_at && <><dt>Status</dt><dd style={{ color: 'var(--faint)' }}>No date set yet</dd></>}
              </dl></div>
            </div>
            <div className="detail-section" style={{ marginTop: 20 }}><h4>Timeline</h4>
              <ul className="timeline">
                {events.length ? events.map((e, i) => (
                  <li key={i}>
                    <span className={`dot ${e.kind}`}><Icon name="check" /></span>
                    <strong>{evLabel(e.kind)}</strong>
                    {e.detail ? <small>{e.detail}{e.admin_name ? ' · by ' + e.admin_name : ''}</small> : (e.admin_name ? <small>by {e.admin_name}</small> : null)}
                    <time>{fmtDateTimeLong(e.created_at)}</time>
                  </li>
                )) : <li><small>No events yet.</small></li>}
              </ul>
            </div>
          </div>
        </div>
      </div>
      <div className="modal-foot">
        <button className="btn-mini" type="button" onClick={() => printDoc(d)}><Icon name="print" />Print receipt</button>
        {d.status === 'archived'
          ? <button className="btn-mini" type="button" onClick={restore}><Icon name="refresh" />Restore</button>
          : <>
            <button className="btn-mini" type="button" disabled={d.status === 'delivered'} title={d.status === 'delivered' ? 'Undo delivery first to edit' : undefined}
              onClick={() => openEdit(d.id)}><Icon name="edit" />Edit</button>
            <button className="btn-mini danger" type="button" onClick={archive}><Icon name="close" />Close</button>
          </>}
        {next && <button className="btn-mini gold" type="button" onClick={() => changeStatus(next.to)}>{next.label}</button>}
      </div>
    </>
  );
}

/* ------------------------------------------------------------- page */
export default function Reception() {
  const toast = useToast();
  const modal = useModal();
  const { store, setCount } = useDash();
  const newCustomer = useNewStoreCustomer();
  const [scope, setScope] = useState('active');
  const [type, setType] = useState('');
  const [q, setQ] = useState('');
  const [qInput, setQInput] = useState('');
  const [data, setData] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const searchRef = useRef(null);
  const loadRef = useRef(null);

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ scope, type: type || '', q: q || '' }).toString();
      const r = await api('/api/reception?' + qs);
      setData(r);
      setCount('reception', r.stats.pending);
      return r;
    } catch (err) { toast(err.message, 'error', { title: 'Could not load reception' }); return null; }
  }, [scope, type, q, toast, setCount]);
  loadRef.current = load;

  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => setQ(qInput.trim()), 220); return () => clearTimeout(t); }, [qInput]);

  /* "/" focuses search */
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '/' || e.target.matches('input, textarea, select, [contenteditable]')) return;
      e.preventDefault();
      if (searchRef.current) { searchRef.current.focus(); searchRef.current.select(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const reload = () => loadRef.current && loadRef.current();

  function openDetail(id) {
    modal.open(({ close }) => <Detail id={id} close={close} reload={reload} openEdit={openEdit} />, { size: 'wide' });
  }
  async function openDocForm(id) {
    let existing = null;
    if (id) {
      try { existing = (await api('/api/reception/documents/' + id)).document; } catch (err) { toast(err.message, 'error'); return; }
    }
    const admins = await getAdmins();
    modal.open(({ close }) => (
      <DocForm existing={existing} admins={admins} me={store && store.me} close={close}
        onSaved={async (doc) => { close(); await reload(); openDetail(doc.id); }} />
    ), { size: 'wide extra-wide' });
  }
  function openEdit(id) { openDocForm(id); }

  async function closeDoc(d) {
    const ok = await modal.confirm(`Close document ${d.doc_no}?`, "It will move to Inactive and won't appear in the main list. You can restore it anytime.", 'Close document');
    if (!ok) return;
    try { await api(`/api/reception/documents/${d.id}/archive`, { reason: 'Closed by reception' }); toast(`${d.doc_no} closed`, 'success'); reload(); } catch (err) { toast(err.message, 'error'); }
  }
  async function restoreDoc(d) {
    try { await api(`/api/reception/documents/${d.id}/restore`, {}); toast(`${d.doc_no} restored`, 'success'); reload(); } catch (err) { toast(err.message, 'error'); }
  }

  const inactive = scope === 'inactive';
  const s = (data && data.stats) || {};
  const docs = data ? data.documents : null;

  return (
    <>
      <header className="rc-hero">
        <div className="rc-hero-text">
          <p className="rc-eyebrow">Digital reception</p>
          <h2>{inactive ? 'Inactive documents' : 'Documents for jewellery & stones brought in'}</h2>
          <p className="rc-hero-sub">{inactive ? 'Closed and archived records. Restore any of them to bring them back to the active list.' : "Track every piece from the moment it enters the counter until it reaches the customer's hand."}</p>
        </div>
        <div className="rc-hero-actions">
          <button className="btn-mini gold large" type="button" onClick={() => openDocForm(null)}><Icon name="docNew" />New document</button>
          <button className="btn-mini large" type="button" onClick={() => newCustomer()}><Icon name="userPlus" />New customer</button>
          <button className="btn-mini large" type="button" aria-pressed={String(inactive)} onClick={() => { setData(null); setScope(inactive ? 'active' : 'inactive'); }}>
            <Icon name="archive" /><span>{inactive ? 'Back to active' : 'View inactive documents'}</span><span className="rc-inactive-count">{s.archivedCount || ''}</span>
          </button>
          <button className="btn-mini large" type="button" title="Refresh (R)" disabled={refreshing}
            onClick={async () => { setRefreshing(true); await load(); toast('Reception refreshed', 'success'); setTimeout(() => setRefreshing(false), 400); }}>
            <Icon name="refresh" />Refresh
          </button>
        </div>
      </header>

      <div className="rc-kpis">
        {data ? <>
          <RcKpi label="Pending today" value={numFmt.format(s.pending)} icon="clock" />
          <RcKpi label="Delivered today" value={numFmt.format(s.deliveredToday)} icon="check" em />
          <RcKpi label="Pieces out today" value={numFmt.format(s.piecesOut)} icon="gemPlain" />
          <RcKpi label="Value handed over" value={inr.format(s.valueOut || 0)} icon="rupee" em />
        </> : [0, 1, 2, 3].map((i) => <div key={i} className="rc-kpi sk-card" style={{ height: 76 }} />)}
      </div>

      <div className="card rc-main">
        <div className="rc-filters">
          <div className="search rc-search">
            <Icon name="search" />
            <input ref={searchRef} type="search" placeholder="Find by number, customer name or phone…" aria-label="Search documents" value={qInput} onChange={(e) => setQInput(e.target.value)} />
            <kbd className="kbd">/</kbd>
          </div>
          <div className="rc-type-chips" role="tablist" aria-label="Filter by type">
            {TYPE_CHIPS.map(([v, l]) => (
              <button key={v} type="button" className="chip rc-chip" aria-selected={String(type === v)} onClick={() => setType(v)}>{l}</button>
            ))}
          </div>
        </div>
        <div className="table-wrap"><table className="table rc-table">
          {!docs ? (
            <tbody><tr><td><div className="sk-card" style={{ height: 300, margin: '16px 0' }} /></td></tr></tbody>
          ) : !docs.length ? (
            <tbody><tr><td colSpan="6"><div className="rc-empty">
              <Icon name="docLines" />
              <strong>{inactive ? 'No inactive documents' : (q || type ? 'No matches' : 'No documents yet')}</strong>
              <p>{inactive ? 'Documents you close will appear here.' : (q || type ? 'Try clearing the search or type filter.' : 'Create the first receipt to get started.')}</p>
              {!inactive && !q && !type && <button className="btn-mini gold" type="button" onClick={() => openDocForm(null)}><Icon name="plus" />New document</button>}
            </div></td></tr></tbody>
          ) : (
            <>
              <thead><tr><th>Document</th><th>Customer</th><th>Items</th><th>Delivery</th><th>Status</th><th /></tr></thead>
              <tbody>{docs.map((d) => {
                const w = d.total_weight_g ? `${Math.round(d.total_weight_g * 100) / 100} g` : '';
                const sub = d.customer_phone ? fmtPhone(d.customer_phone) : (d.customer_email || 'No contact on file');
                const when = d.delivered_at ? `Delivered ${ago(d.delivered_at)}` : (d.archived_at ? `Closed ${ago(d.archived_at)}` : `Added ${ago(d.created_at)}`);
                return (
                  <tr key={d.id}>
                    <td><span className="doc-no">{d.doc_no}<small>{TYPE_LABEL[d.doc_type] || d.doc_type}</small></span></td>
                    <td><div className="cust-cell"><span className="cust-ava">{initials(d.customer_name)}</span><div className="cust">{d.customer_name}<small>{sub}</small></div></div></td>
                    <td className="items-cell">{numFmt.format(d.item_count || 0)}<small>{w ? w + ' · ' : ''}{inr.format(d.total_amount || 0)}</small></td>
                    <td><DelivCell d={d} /></td>
                    <td><span className={`badge ${d.status}`}>{d.status}</span><br /><small style={{ color: 'var(--faint)', fontSize: 11, fontWeight: 500 }}>{when}</small></td>
                    <td><div className="row-actions">
                      <button className="row-btn view" type="button" onClick={() => openDetail(d.id)}><Icon name="eye" />View</button>
                      {d.status === 'archived'
                        ? <button className="row-btn restore" type="button" onClick={() => restoreDoc(d)}><Icon name="refresh" />Restore</button>
                        : <>
                          <button className="row-btn edit" type="button" disabled={d.status === 'delivered'} title={d.status === 'delivered' ? 'Undo delivery first to edit' : undefined} onClick={() => openEdit(d.id)}><Icon name="edit" />Edit</button>
                          <button className="row-btn close" type="button" onClick={() => closeDoc(d)}><Icon name="close" />Close</button>
                        </>}
                    </div></td>
                  </tr>
                );
              })}</tbody>
            </>
          )}
        </table></div>
      </div>
    </>
  );
}
