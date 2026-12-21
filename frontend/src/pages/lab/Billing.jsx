import { useCallback, useEffect, useState } from 'react';
import { api, apiForm, apiUrl } from '../../lib/api.js';
import { money, TYPE_LABEL } from '../../lib/format.js';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading } from '../../components/Common.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';

function NewInvoice({ close, onDone }) {
  const toast = useToast();
  const [num, setNum] = useState('');
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      const n = num.trim();
      const docs = await api('/api/documents?status=all&q=' + encodeURIComponent(n));
      const doc = docs.items.find((d) => String(d.number) === n);
      if (!doc) throw new Error('No document with that number');
      const res = await api('/api/invoices', { document_id: doc.id });
      close(); toast(`Invoice ${res.invoice.number} created.`, 'success'); onDone();
    } catch (e) { setBusy(false); toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title="New invoice" onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" disabled={busy} onClick={go}>Create</button></>}>
      <label className="f-label">Document number</label>
      <input className="f-input" placeholder="e.g. 1000115" inputMode="numeric" autoFocus value={num} onChange={(e) => setNum(e.target.value)} />
      <p className="f-hint">One line per certificate on that document, priced from the price list.</p>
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
          <button className="btn-mini gold" onClick={() => modal.open(({ close }) => <NewInvoice close={close} onDone={load} />)}>New invoice</button>
        </div>
      </div>
      <div className="card">
        {error ? <Empty title="Could not load invoices" note={error.message} />
          : !data ? <Loading />
          : !data.items.length ? <Empty title="No invoices yet" note="Create one from a reception document." />
          : (
            <div className="table-scroll"><table className="table">
              <thead><tr><th>Number</th><th>Date</th><th>Customer</th><th>Total</th><th>Status</th><th className="actions">Actions</th></tr></thead>
              <tbody>{data.items.map((i) => (
                <tr key={i.id}>
                  <td className="mono-code">{i.number}</td>
                  <td className="mono">{i.date_display}</td>
                  <td>{i.customer_name}</td>
                  <td className="mono">Rs. {money(i.total)}</td>
                  <td><span className={`pill ${i.status === 'paid' ? 'pill-green' : 'pill-gold'}`}>{i.status}</span></td>
                  <td className="actions"><a className="linkish" href={apiUrl(`/api/invoices/${i.id}/pdf`)} target="_blank" rel="noopener noreferrer">PDF</a></td>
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
