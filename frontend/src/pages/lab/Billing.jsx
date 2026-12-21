import { useCallback, useEffect, useState } from 'react';
import { api, apiForm, apiUrl } from '../../lib/api.js';
import { money, todayIso, TYPE_LABEL } from '../../lib/format.js';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading } from '../../components/Common.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';

const MODES = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Cheque'];
const sum = (rows) => rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);

/* New invoice: from a reception document, or by picking one customer's certificates. Amounts start at the
   certificate's own amount (else the price list) and can be typed over before the invoice is made. */
function NewInvoice({ close, onDone }) {
  const toast = useToast();
  const [mode, setMode] = useState('document');          // 'document' | 'certificates'
  const [num, setNum] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState(null);
  const [cust, setCust] = useState(null);
  const [rows, setRows] = useState(null);                  // [{certificate_id, cert_no, description, amount, picked}]
  const [target, setTarget] = useState(null);              // {document_id} | {certificate_ids}
  const [gst, setGst] = useState('18');
  const [discount, setDiscount] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode !== 'certificates' || !q.trim() || (cust && q === cust.name)) { setHits(null); return undefined; }
    const t = setTimeout(async () => {
      try { setHits((await api('/api/customers/lookup?q=' + encodeURIComponent(q.trim()))).items); } catch (e) { setHits([]); }
    }, 220);
    return () => clearTimeout(t);
  }, [q, mode, cust]);

  async function loadDocument() {
    setBusy(true);
    try {
      const n = num.trim();
      const docs = await api('/api/documents?status=all&q=' + encodeURIComponent(n));
      const doc = docs.items.find((d) => String(d.number) === n);
      if (!doc) throw new Error('No document with that number');
      const r = await api('/api/invoices/preview?document_id=' + doc.id);
      setTarget({ document_id: doc.id });
      setRows(r.lines.map((l) => ({ ...l, picked: !l.invoiced })));
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function pick(c) {
    setCust(c); setQ(c.name); setHits(null);
    try { const r = await api('/api/invoices/billable?customer_id=' + c.id); setRows(r.items.map((l) => ({ ...l, picked: false }))); setTarget({}); } catch (e) { toast(e.message, 'error'); }
  }
  const setRow = (i, k, v) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const chosen = (rows || []).filter((r) => r.picked && !r.invoiced);
  const subtotal = sum(chosen);
  const disc = Math.min(Number(discount) || 0, subtotal);
  const tax = Math.round(((subtotal - disc) * (Number(gst) || 0)) ) / 100;

  async function go() {
    setBusy(true);
    try {
      const body = { gst_rate: gst, discount, amounts: Object.fromEntries(chosen.map((r) => [r.certificate_id, r.amount])) };
      if (mode === 'document') body.document_id = target.document_id; else body.certificate_ids = chosen.map((r) => r.certificate_id);
      const res = await api('/api/invoices', body);
      close(); toast(`Invoice ${res.invoice.number} created.`, 'success'); onDone();
    } catch (e) { setBusy(false); toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title="New invoice" sub="Amounts start from the certificate, or the price list. Change any of them before creating." onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" disabled={busy || !chosen.length} onClick={go}>Create invoice</button></>}>
      <div className="chips" role="group" aria-label="Bill by" style={{ marginBottom: 12 }}>
        <button className="chip sm" aria-selected={String(mode === 'document')} onClick={() => { setMode('document'); setRows(null); }}>From a reception document</button>
        <button className="chip sm" aria-selected={String(mode === 'certificates')} onClick={() => { setMode('certificates'); setRows(null); }}>Pick certificates</button>
      </div>
      {mode === 'document' ? (
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div style={{ flex: 1 }}><label className="f-label">Document number</label>
            <input className="f-input" placeholder="e.g. 1000115" inputMode="numeric" autoFocus value={num} onChange={(e) => setNum(e.target.value)} /></div>
          <button className="btn-mini" disabled={busy || !num.trim()} onClick={loadDocument}>Load</button>
        </div>
      ) : (
        <div><label className="f-label">Customer</label>
          <input className="f-input" placeholder="Search name or phone" autoComplete="off" autoFocus value={q} onChange={(e) => { setQ(e.target.value); setCust(null); setRows(null); }} />
          {hits && <div className="cust-list">{hits.length ? hits.map((c) => (
            <button type="button" key={c.id} onClick={() => pick(c)}><span><strong>{c.name}</strong><small>{c.phone}</small></span></button>
          )) : <div className="empty">No customer found.</div>}</div>}
        </div>
      )}
      {rows && (!rows.length ? <p className="f-hint" style={{ marginTop: 12 }}>Nothing left to bill here. Every certificate is already on an invoice.</p> : (
        <>
          <div className="table-scroll" style={{ marginTop: 14 }}><table className="table">
            <thead><tr>{mode === 'certificates' && <th />}<th>Certificate</th><th>Description</th><th>Amount (Rs.)</th></tr></thead>
            <tbody>{rows.map((r, i) => (
              <tr key={r.certificate_id} style={r.invoiced ? { opacity: 0.5 } : undefined}>
                {mode === 'certificates' && <td><input type="checkbox" aria-label={'Bill ' + r.cert_no} checked={r.picked} disabled={r.invoiced} onChange={(e) => setRow(i, 'picked', e.target.checked)} /></td>}
                <td className="mono-code">{r.cert_no}{r.invoiced && <small style={{ display: 'block' }}>already invoiced</small>}</td>
                <td><div className="desc-cell">{r.description}</div></td>
                <td style={{ width: 130 }}><input className="f-input" inputMode="decimal" aria-label={'Amount for ' + r.cert_no} disabled={r.invoiced} value={r.amount}
                  onChange={(e) => setRow(i, 'amount', e.target.value.replace(/[^0-9.]/g, ''))} /></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="form-grid" style={{ marginTop: 12 }}>
            <div><label className="f-label">GST rate (%)</label><input className="f-input" inputMode="decimal" value={gst} onChange={(e) => setGst(e.target.value.replace(/[^0-9.]/g, ''))} /></div>
            <div><label className="f-label">Discount (Rs.)</label><input className="f-input" inputMode="decimal" placeholder="0" value={discount} onChange={(e) => setDiscount(e.target.value.replace(/[^0-9.]/g, ''))} /></div>
          </div>
          <p className="f-hint" style={{ marginTop: 10 }}>
            Subtotal Rs. {money(subtotal)}{disc ? ` − discount Rs. ${money(disc)}` : ''} + GST about Rs. {money(tax)} = <strong>Rs. {money(subtotal - disc + tax)}</strong>
            {' '}(the exact CGST/SGST/IGST split is worked out when you create it).
          </p>
        </>
      ))}
    </ModalFrame>
  );
}

/* Record a payment against an invoice, and see (or remove) the ones already recorded. */
function Payments({ id, isAdmin, close, onDone }) {
  const toast = useToast();
  const [d, setD] = useState(null);
  const [f, setF] = useState({ amount: '', mode: 'Cash', paid_on: todayIso(), note: '' });
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const r = await api('/api/invoices/' + id); setD(r); setF((x) => ({ ...x, amount: x.amount || (Number(r.invoice.balance) > 0 ? r.invoice.balance : '') })); } catch (e) { toast(e.message, 'error'); }
  }, [id, toast]);
  useEffect(() => { load(); }, [load]);
  async function save() {
    setBusy(true);
    try { await api(`/api/invoices/${id}/payments`, f); toast('Payment recorded.', 'success'); setF({ ...f, amount: '', note: '' }); await load(); onDone(); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function remove(pid) {
    try { await api(`/api/invoices/${id}/payments/${pid}`, null, 'DELETE'); setF((x) => ({ ...x, amount: '' })); await load(); onDone(); } catch (e) { toast(e.message, 'error'); }
  }
  async function cancelInvoice() {
    if (!window.confirm('Cancel this invoice? Its certificates can then be billed again.')) return;
    try { await api(`/api/invoices/${id}/status`, { status: 'cancelled' }); toast('Invoice cancelled.', 'success'); onDone(); close(); } catch (e) { toast(e.message, 'error'); }
  }
  const inv = d && d.invoice;
  const open = inv && inv.status !== 'cancelled' && Number(inv.balance) > 0;
  return (
    <ModalFrame title={inv ? `Payments · ${inv.number}` : 'Payments'} onClose={close}
      foot={<>{isAdmin && inv && inv.status !== 'cancelled' && <button className="btn-mini danger" onClick={cancelInvoice}>Cancel invoice</button>}<span style={{ flex: 1 }} /><button className="btn-mini" onClick={close}>Close</button></>}>
      {!inv ? <Loading /> : (
        <>
          <dl className="notes-list">
            <dt>Customer</dt><dd>{d.customer.name}</dd>
            <dt>Total</dt><dd>Rs. {money(inv.total)}</dd>
            <dt>Paid</dt><dd>Rs. {money(inv.paid)}</dd>
            <dt>Balance</dt><dd><strong>Rs. {money(inv.balance)}</strong> · <span className={`pill ${inv.status === 'paid' ? 'pill-green' : 'pill-gold'}`}>{inv.status}</span></dd>
          </dl>
          {d.payments.length > 0 && (
            <div className="table-scroll" style={{ margin: '12px 0' }}><table className="table">
              <thead><tr><th>Date</th><th>Mode</th><th>Amount</th><th>Note</th><th /></tr></thead>
              <tbody>{d.payments.map((p) => (
                <tr key={p.id}><td className="mono">{p.date_display}</td><td>{p.mode}</td><td className="mono">Rs. {money(p.amount)}</td><td>{p.note || '—'}</td>
                  <td className="actions">{isAdmin && <button className="linkish" onClick={() => remove(p.id)}>Remove</button>}</td></tr>
              ))}</tbody>
            </table></div>
          )}
          {open ? (
            <>
              <h4 style={{ margin: '14px 0 8px' }}>Record a payment</h4>
              <div className="form-grid">
                <div><label className="f-label">Amount (Rs.)</label><input className="f-input" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^0-9.]/g, '') })} /></div>
                <div><label className="f-label">Paid by</label><select className="f-select" value={f.mode} onChange={(e) => setF({ ...f, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></div>
                <div><label className="f-label">Date</label><input className="f-input" type="date" max={todayIso()} value={f.paid_on} onChange={(e) => setF({ ...f, paid_on: e.target.value })} /></div>
                <div><label className="f-label">Note (optional)</label><input className="f-input" maxLength={200} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
              </div>
              <button className="btn-mini gold" style={{ marginTop: 12 }} disabled={busy || !f.amount} onClick={save}>Record payment</button>
            </>
          ) : <p className="f-hint">{inv.status === 'cancelled' ? 'This invoice is cancelled.' : 'Nothing left to pay.'}</p>}
        </>
      )}
    </ModalFrame>
  );
}

function PriceList({ items, isAdmin, close }) {
  const toast = useToast();
  const [rows, setRows] = useState(items.map((p) => ({ report_type: p.report_type, price: String(p.price ?? '') })));
  async function save() {
    try { await api('/api/price-list', { items: rows }, 'PUT'); close(); toast('Price list saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title="Price per certificate" onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Close</button>{isAdmin && <button className="btn-mini gold" onClick={save}>Save</button>}</>}>
      <div className="form-grid">{rows.map((p, i) => (
        <div key={p.report_type}><label className="f-label">{TYPE_LABEL[p.report_type] || p.report_type}</label>
          <input className="f-input" value={p.price} readOnly={!isAdmin}
            onChange={(e) => setRows(rows.map((r, j) => (j === i ? { ...r, price: e.target.value } : r)))} /></div>
      ))}</div>
    </ModalFrame>
  );
}

function CustomerInvoices() {
  const modal = useModal();
  const toast = useToast();
  const { me } = useLab();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => { try { setData(await api('/api/invoices')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);

  async function prices() {
    try {
      const list = await api('/api/price-list');
      modal.open(({ close }) => <PriceList items={list.items} isAdmin={me.role === 'admin'} close={close} />);
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <>
      <div className="page-head"><h2>Invoices</h2><span className="count">{data ? `${data.total} invoice${data.total === 1 ? '' : 's'}` : '…'}</span>
        <span className="spacer" />
        <div className="page-actions">
          <button className="btn-mini" onClick={prices}>Price list</button>
          <button className="btn-mini gold" onClick={() => modal.open(({ close }) => <NewInvoice close={close} onDone={load} />, { size: 'wide' })}>New invoice</button>
        </div>
      </div>
      <div className="card">
        {error ? <Empty title="Could not load invoices" note={error.message} />
          : !data ? <Loading />
          : !data.items.length ? <Empty title="No invoices yet" note="Create one from a reception document, or pick certificates." />
          : (
            <div className="table-scroll"><table className="table">
              <thead><tr><th>Number</th><th>Date</th><th>Customer</th><th>Total</th><th>Paid</th><th>Balance</th><th>Status</th><th className="actions">Actions</th></tr></thead>
              <tbody>{data.items.map((i) => (
                <tr key={i.id}>
                  <td className="mono-code">{i.number}</td>
                  <td className="mono">{i.date_display}</td>
                  <td>{i.customer_name}</td>
                  <td className="mono">Rs. {money(i.total)}</td>
                  <td className="mono">Rs. {money(i.paid)}</td>
                  <td className="mono">Rs. {money(i.balance)}</td>
                  <td><span className={`pill ${i.status === 'paid' ? 'pill-green' : ''}`}>{i.status}</span></td>
                  <td className="actions"><button className="linkish" onClick={() => modal.open(({ close }) => <Payments id={i.id} isAdmin={me.role === 'admin'} close={close} onDone={load} />)}>{i.status === 'cancelled' ? 'View' : 'Payments'}</button> · <a className="linkish" href={apiUrl(`/api/invoices/${i.id}/pdf`)} target="_blank" rel="noopener noreferrer">PDF</a></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
      </div>
    </>
  );
}

function SoftwareInvoices() {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [f, setF] = useState({ number: '', kind: 'invoice', issued_on: '', amount: '', description: '' });
  const load = useCallback(async () => { try { setData(await api('/api/vendor-invoices')); } catch (e) { setError(e); } }, []);
  useEffect(() => { load(); }, [load]);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  async function add() {
    try { await api('/api/vendor-invoices', f); setF({ number: '', kind: 'invoice', issued_on: '', amount: '', description: '' }); toast('Invoice recorded.', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }
  async function attach(id, file) {
    if (!file) return;
    const form = new FormData(); form.append('file', file);
    try { await apiForm(`/api/vendor-invoices/${id}/pdf`, form); toast('PDF attached.', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }
  async function remove(i) {
    if (!window.confirm(`Delete invoice ${i.number}?`)) return;
    try { await api(`/api/vendor-invoices/${i.id}`, null, 'DELETE'); load(); } catch (e) { toast(e.message, 'error'); }
  }
  if (error) return <Empty title="Only admins can see software invoices" note={error.message} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="card"><div className="card-head"><h3>Record an invoice</h3></div>
        <div className="form-grid">
          <div><label className="f-label">Invoice number</label><input className="f-input" value={f.number} onChange={set('number')} /></div>
          <div><label className="f-label">Type</label><select className="f-select" value={f.kind} onChange={set('kind')}><option value="invoice">Invoice</option><option value="maintenance">Maintenance</option></select></div>
          <div><label className="f-label">Date</label><input className="f-input" type="date" value={f.issued_on} onChange={set('issued_on')} /></div>
          <div><label className="f-label">Amount (Rs.)</label><input className="f-input" inputMode="decimal" value={f.amount} onChange={set('amount')} /></div>
          <div className="full"><label className="f-label">Description</label><input className="f-input" value={f.description} onChange={set('description')} /></div>
        </div>
        <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={add}>Add invoice</button>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h3>Software invoices</h3><span className="count">Total Rs. {money(data.total)}</span></div>
        {!data.items.length ? <Empty title="Nothing recorded" note="Add the invoices your software provider sends you." /> : (
          <div className="table-scroll"><table className="table">
            <thead><tr><th>Number</th><th>Date</th><th>Type</th><th>Description</th><th>Amount</th><th className="actions">Actions</th></tr></thead>
            <tbody>{data.items.map((i) => (
              <tr key={i.id}>
                <td className="mono-code">{i.number}</td><td className="mono">{i.date_display}</td><td>{i.kind}</td><td>{i.description || '—'}</td>
                <td className="mono">Rs. {money(i.amount)}</td>
                <td className="actions">
                  {i.has_pdf ? <a className="linkish" href={apiUrl(`/api/vendor-invoices/${i.id}/pdf`)} target="_blank" rel="noopener noreferrer">PDF</a>
                    : <label className="linkish" style={{ cursor: 'pointer' }}>Attach PDF<input type="file" accept="application/pdf" hidden onChange={(e) => attach(i.id, e.target.files[0])} /></label>}
                  {' · '}<button className="linkish" onClick={() => remove(i)}>Delete</button>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </div>
    </>
  );
}

function Maintenance() {
  const toast = useToast();
  const [m, setM] = useState(null);
  const [due, setDue] = useState('');
  const load = useCallback(async () => { try { const r = await api('/api/maintenance'); setM(r); setDue(r.due || ''); } catch (e) { setM({ error: e.message }); } }, []);
  useEffect(() => { load(); }, [load]);
  async function save() { try { const r = await api('/api/maintenance', { due }, 'PUT'); setM(r); toast('Maintenance date saved.', 'success'); } catch (e) { toast(e.message, 'error'); } }
  if (!m) return <Loading />;
  if (m.error) return <Empty title="Only admins can see maintenance" note={m.error} />;
  const text = m.state === 'none' ? 'No maintenance date set.' : m.state === 'overdue' ? `Maintenance was due ${-m.days_left} day(s) ago.`
    : `Maintenance is due in ${m.days_left} day(s).`;
  return (
    <div className="card verify-wrap"><div className="card-head"><h3>Maintenance</h3></div>
      <p className={`pill ${m.state === 'overdue' ? 'pill-gold' : ''}`} style={{ display: 'inline-block' }}>{text}</p>
      <label className="f-label" style={{ marginTop: 12 }}>Next maintenance due</label>
      <input className="f-input" type="date" value={due} onChange={(e) => setDue(e.target.value)} />
      <p className="f-hint">Admins see a reminder on the dashboard when this is within 30 days.</p>
      <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={save}>Save</button>
    </div>
  );
}

export default function Billing() {
  const { me } = useLab();
  const [tab, setTab] = useState('customers');
  const tabs = [['customers', 'Customer invoices', CustomerInvoices], ...(me.role === 'admin' ? [['software', 'Software invoices', SoftwareInvoices], ['maintenance', 'Maintenance', Maintenance]] : [])];
  const Body = tabs.find((x) => x[0] === tab)[2];
  return (
    <>
      <div className="tabs">{tabs.map(([k, label]) => <button key={k} aria-selected={String(tab === k)} onClick={() => setTab(k)}>{label}</button>)}</div>
      <Body />
    </>
  );
}
