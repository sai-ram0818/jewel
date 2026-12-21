/* Panels shown at the bottom of the Store tab of the dashboard: customers, photo library, showcase.
   Each shows live data with the main action on the spot and a link to the full page. */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { ago, fmtPhone, initials, inr, numFmt } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import { EmptyState } from '../../components/Common.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';
import { useNewStoreCustomer } from './shared.jsx';

const SHOWN = 8;

export function StoreCustomersPanel() {
  const { store: data, reloadStore } = useDash();
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  const newCustomer = useNewStoreCustomer();
  const all = data ? data.customers : [];
  const term = q.trim().toLowerCase();
  const digits = term.replace(/\D/g, '');
  const list = all.filter((c) => !term || (c.name || '').toLowerCase().includes(term) || (c.email || '').toLowerCase().includes(term)
    || (digits && (c.phone || '').replace(/\D/g, '').includes(digits)));
  return (
    <div className="card">
      <div className="card-head">
        <h3>Customers <span className="muted">· {numFmt.format(all.length)}</span></h3>
        <div className="search"><Icon name="search" />
          <input type="search" placeholder="Search name, phone or email…" aria-label="Search customers" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        <button className="link-btn" type="button" onClick={() => navigate('/dashboard/customers')}>Open customers &rarr;</button>
      </div>
      {!all.length ? <EmptyState title="No customers yet" text="Add the first one below." /> : (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>Customer</th><th>Phone</th><th>Documents</th><th>Value</th><th>Last document</th></tr></thead>
          <tbody>
            {list.slice(0, SHOWN).map((c) => (
              <tr key={c.id}>
                <td><div className="who"><span className="avatar cust">{initials(c.name)}</span><span>{c.name}</span></div></td>
                <td className="mono">{fmtPhone(c.phone) || '-'}</td>
                <td className="mono">{numFmt.format(c.doc_count)}</td>
                <td className="mono">{inr.format(c.total_value || 0)}</td>
                <td>{c.last_doc_at ? ago(c.last_doc_at) : 'none yet'}</td>
              </tr>
            ))}
            {!list.length && <tr><td colSpan="5" className="empty">No customers match “{q}”.</td></tr>}
          </tbody>
        </table></div>
      )}
      {list.length > SHOWN && <p className="f-hint" style={{ marginTop: 8 }}>Showing {SHOWN} of {list.length}. <button className="link-btn" type="button" onClick={() => navigate('/dashboard/customers')}>See all</button></p>}
      <div style={{ marginTop: 14 }}>
        <button className="btn-mini gold large" type="button" onClick={() => newCustomer(() => reloadStore())}><Icon name="userPlus" />Add a new customer</button>
      </div>
    </div>
  );
}

export function StoreMediaPanels() {
  const navigate = useNavigate();
  const [uploads, setUploads] = useState(null);
  const [showcase, setShowcase] = useState(null);
  useEffect(() => {
    api('/api/uploads').then((r) => setUploads(r.uploads), () => setUploads([]));
    api('/api/showcase').then(setShowcase, () => setShowcase({ ornaments: [], stats: {} }));
  }, []);
  const st = (showcase && showcase.stats) || {};
  return (
    <div className="grid grid-main">
      <div className="card">
        <div className="card-head"><h3>Photo library <span className="muted">· {uploads ? numFmt.format(uploads.length) : '…'}</span></h3>
          <button className="link-btn" type="button" onClick={() => navigate('/dashboard/photos')}>Upload photos &rarr;</button></div>
        {uploads && !uploads.length ? <EmptyState title="No photos yet" text="Upload the first one from the photo library." />
          : <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(84px, 1fr))', gap: 8 }}>
            {(uploads || []).slice(0, 8).map((u) => <img key={u.id} src={apiUrl(u.url)} alt={u.caption || ''} loading="lazy" style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', borderRadius: 8 }} />)}
          </div>}
      </div>
      <div className="card">
        <div className="card-head"><h3>Showcase <span className="muted">· {showcase ? numFmt.format(st.total || 0) : '…'}</span></h3>
          <button className="link-btn" type="button" onClick={() => navigate('/dashboard/showcase')}>Manage showcase &rarr;</button></div>
        <dl className="notes-list">
          <dt>Active</dt><dd>{numFmt.format(st.active || 0)}</dd>
          <dt>Featured</dt><dd>{numFmt.format(st.featured || 0)}</dd>
          <dt>Drafts</dt><dd>{numFmt.format(st.draft || 0)}</dd>
          <dt>Archived</dt><dd>{numFmt.format(st.archived || 0)}</dd>
        </dl>
      </div>
    </div>
  );
}
