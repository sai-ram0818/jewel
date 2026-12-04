import { useCallback, useEffect, useState } from 'react';
import { api, apiUrl } from '../../lib/api.js';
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

export default function Billing() {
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
