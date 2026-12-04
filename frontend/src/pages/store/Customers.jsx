import { useState } from 'react';
import { useDash } from '../../layouts/DashboardLayout.jsx';
import { ago, fmtCompactINR, fmtDate, fmtPhone, inr, initials, numFmt } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import { EmptyState, Loading } from '../../components/Common.jsx';
import { Kpi, useNewStoreCustomer } from './shared.jsx';

export default function Customers() {
  const { store: data, reloadStore } = useDash();
  const [filter, setFilter] = useState('');
  const newCustomer = useNewStoreCustomer();

  const header = (
    <header className="rc-hero">
      <div className="rc-hero-text">
        <p className="rc-eyebrow">Customer directory</p>
        <h2>Everyone the store has a record for</h2>
        <p className="rc-hero-sub">Built from reception documents. Add a customer here or from the reception desk.</p>
      </div>
      <div className="rc-hero-actions">
        <button className="btn-mini gold large" type="button" onClick={() => newCustomer(() => reloadStore())}>
          <Icon name="userPlus" />New customer
        </button>
      </div>
    </header>
  );
  if (!data) return <>{header}<Loading /></>;

  const all = data.customers;
  const q = filter.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const list = all.filter((c) => !q
    || (c.name && c.name.toLowerCase().includes(q))
    || (c.email && c.email.toLowerCase().includes(q))
    || (c.phone && qDigits && c.phone.replace(/\D/g, '').includes(qDigits)));
  const withDocs = all.filter((c) => c.doc_count > 0).length;
  const value = all.reduce((s, c) => s + (c.total_value || 0), 0);

  return (
    <>
      {header}
      <div className="rc-kpis">
        <Kpi label="Customers" value={numFmt.format(all.length)} icon="users" em foot={`${numFmt.format(withDocs)} with at least one document`} />
        <Kpi label="Added today" value={numFmt.format(data.stats.newCustomersToday)} icon="store" foot="New records created today" />
        <Kpi label="Lifetime value" value={fmtCompactINR(value)} icon="gem" foot="Total of every document raised" />
      </div>
      <div className="card">
        <div className="card-head">
          <h3>Customers <span className="muted">· {all.length}</span></h3>
          <div className="search">
            <Icon name="search" />
            <input type="search" placeholder="Search name, phone or email…" aria-label="Search customers" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </div>
        </div>
        <div className="table-wrap"><table className="table">
          {!all.length ? (
            <tbody><tr><td><EmptyState title="No customers yet" text="Add one here or from the reception desk." /></td></tr></tbody>
          ) : (
            <>
              <thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Documents</th><th>Value</th><th>Last document</th></tr></thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.id}>
                    <td><div className="who"><span className="avatar cust">{initials(c.name)}</span><span>{c.name}{c.address && <span className="sub">{c.address}</span>}</span></div></td>
                    <td className="mono">{fmtPhone(c.phone) || '-'}</td>
                    <td>{c.email || '-'}</td>
                    <td className="mono">{numFmt.format(c.doc_count)}</td>
                    <td className="mono">{inr.format(c.total_value || 0)}</td>
                    <td>{c.last_doc_at ? ago(c.last_doc_at) : 'none yet'}<span className="sub">Added {fmtDate(c.created_at)}</span></td>
                  </tr>
                ))}
                {!list.length && <tr><td colSpan="6" className="empty">No customers match “{filter}”.</td></tr>}
              </tbody>
            </>
          )}
        </table></div>
      </div>
    </>
  );
}
