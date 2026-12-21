/* Panels at the bottom of the Certificate lab tab of the dashboard: lab clients, reception documents,
   waiting photos, quick scan, weight estimator, reports and invoices. Live data with the main action
   on the spot and a link to the full page. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { initials, labDateTime, money } from '../../lib/format.js';
import { useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading } from '../../components/Common.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';
import { useCustomerModals } from './Clients.jsx';
import { Summary } from './Reports.jsx';
import Scan from './Scan.jsx';
import Estimator from './Estimator.jsx';

function Head({ title, count, to, link }) {
  return (
    <div className="card-head"><h3>{title}{count != null && <span className="muted"> · {count}</span>}</h3>
      {to && <Link className="linkish" to={to}>{link} &rarr;</Link>}</div>
  );
}

export function LabClientsPanel() {
  const { me } = useLab();
  const toast = useToast();
  const modal = useModal();
  const { newCustomer } = useCustomerModals();
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const load = useCallback(async () => {
    try { setData(await api('/api/customers?page_size=6&q=' + encodeURIComponent(q.trim()))); } catch (e) { setData({ items: [], total: 0, error: e.message }); }
  }, [q]);
  useEffect(() => { const t = setTimeout(load, 220); return () => clearTimeout(t); }, [load]);
  async function remove(c) {
    const ok = await modal.confirm('Delete customer?', `${c.name} will be hidden from lists. Their certificates are kept.`, 'Delete', true);
    if (!ok) return;
    try { await api('/api/customers/' + c.id, null, 'DELETE'); toast('Customer deleted.', 'success'); load(); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card">
      <Head title="Lab clients" count={data ? data.total : '…'} to="/dashboard/clients" link="All customers" />
      <input className="f-input" type="search" placeholder="Search name, phone or code" aria-label="Search lab clients" value={q} onChange={(e) => setQ(e.target.value)} />
      {!data ? <Loading /> : data.error ? <Empty title="Could not load customers" note={data.error} />
        : !data.items.length ? <Empty title="No customers found" note="Add one with the button below." /> : (
          <div className="table-scroll"><table className="table">
            <tbody>{data.items.map((c) => (
              <tr key={c.id}>
                <td><span className="ava">{initials(c.name)}</span> <strong>{c.name}</strong><small style={{ display: 'block' }}>{c.phone}</small></td>
                <td className="actions">
                  <Link className="linkish" to={'/dashboard/certs?customer=' + c.id}>Certificates</Link>
                  {me.role === 'admin' && <> · <button className="linkish" onClick={() => remove(c)}>Delete</button></>}
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      <div className="btn-row" style={{ marginTop: 12, display: 'flex', gap: 8 }}>
        <button className="btn-mini gold" type="button" onClick={() => newCustomer('', load)}>Add customer</button>
      </div>
    </div>
  );
}

export function LabIntakePanel() {
  const [data, setData] = useState(null);
  useEffect(() => { api('/api/documents?status=active&page_size=6').then(setData, (e) => setData({ items: [], total: 0, error: e.message })); }, []);
  return (
    <div className="card">
      <Head title="Open reception documents" count={data ? data.total : '…'} to="/dashboard/intake" link="Open reception" />
      {!data ? <Loading /> : data.error ? <Empty title="Could not load documents" note={data.error} />
        : !data.items.length ? <Empty title="No open documents" note="New documents are created from Reception." /> : (
          <div className="table-scroll"><table className="table">
            <thead><tr><th>No.</th><th>Customer</th><th>Items</th><th>Delivery</th></tr></thead>
            <tbody>{data.items.map((d) => (
              <tr key={d.id}><td className="mono-code">{d.number}</td><td>{d.customer_name}</td><td className="mono">{d.items}</td><td className="mono">{d.delivery_date_display || '—'}</td></tr>
            ))}</tbody>
          </table></div>
        )}
    </div>
  );
}

export function LabPhotosPanel() {
  const [data, setData] = useState(null);
  useEffect(() => { api('/api/photos/inbox').then(setData, () => setData({ items: [], total: 0 })); }, []);
  return (
    <div className="card">
      <Head title="Certificate photos waiting" count={data ? data.total : '…'} to="/dashboard/photo-inbox" link="Upload photos" />
      {!data ? <Loading /> : !data.items.length ? <Empty title="The inbox is empty" note="Photos you upload wait here until a certificate takes them." /> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(72px, 1fr))', gap: 8 }}>
          {data.items.slice(0, 8).map((p) => <img key={p.id} src={apiUrl(p.thumb || p.url)} alt="" loading="lazy" style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 8 }} />)}
        </div>
      )}
    </div>
  );
}

export function LabInvoicesPanel() {
  const [data, setData] = useState(null);
  useEffect(() => { api('/api/invoices?page_size=5').then(setData, (e) => setData({ items: [], total: 0, error: e.message })); }, []);
  return (
    <div className="card">
      <Head title="Recent invoices" count={data ? data.total : '…'} to="/dashboard/billing" link="Billing" />
      {!data ? <Loading /> : data.error ? <Empty title="Could not load invoices" note={data.error} />
        : !data.items.length ? <Empty title="No invoices yet" note="Create one from Billing." /> : (
          <div className="table-scroll"><table className="table">
            <tbody>{data.items.map((i) => (
              <tr key={i.id}>
                <td className="mono-code">{i.number}</td><td>{i.customer_name}</td><td className="mono">Rs. {money(i.total)}</td>
                <td><span className={`pill ${i.status === 'paid' ? 'pill-green' : 'pill-gold'}`}>{i.status}</span></td>
                <td className="actions"><a className="linkish" href={apiUrl(`/api/invoices/${i.id}/pdf`)} target="_blank" rel="noopener noreferrer">PDF</a></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
    </div>
  );
}

export function LabToolsPanels() {
  return (
    <>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <Scan embedded />
        <Estimator />
      </div>
      <div className="page-head" style={{ marginTop: 24 }}><h2>Reports</h2><span className="spacer" /><Link className="linkish" to="/dashboard/reports">Open reports &rarr;</Link></div>
      <Summary />
    </>
  );
}
