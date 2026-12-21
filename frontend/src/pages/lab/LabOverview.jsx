/* Lab dashboard: counters, 14-day chart, latest certificates, cert-ID boxes. */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { labDateTime } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import { Empty, Loading, StatusPill } from '../../components/Common.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';

export function LabKpi({ label, value, icon, children }) {
  return (
    <div className="kpi">
      <div className="kpi-top"><span className="kpi-label">{label}</span><span className="kpi-icon"><Icon name={icon} /></span></div>
      <div className="kpi-value">{String(value)}</div>
      {children}
    </div>
  );
}

function CertBox({ act, placeholder, gold }) {
  const [q, setQ] = useState('');
  const toast = useToast();
  const nav = useNavigate();
  async function submit(e) {
    e.preventDefault();
    if (!q.trim()) return;
    try {
      const hit = await api('/api/certificates/resolve?q=' + encodeURIComponent(q.trim()));
      if (act === 'view') window.open('/view/' + encodeURIComponent(hit.cert_no), '_blank');
      else nav('/dashboard/certs/finish/' + hit.id);
    } catch (err) { toast(err.message || 'No certificate matches that id', 'error'); }
  }
  return (
    <form onSubmit={submit}>
      <input className="f-input" placeholder={placeholder} required value={q} onChange={(e) => setQ(e.target.value)} />
      <button className={`btn-mini${gold ? ' gold' : ''}`} type="submit">Submit</button>
    </form>
  );
}

function MaintenanceNotice() {
  const { me } = useLab();
  const [m, setM] = useState(null);
  useEffect(() => { if (me.role === 'admin') api('/api/maintenance').then(setM, () => {}); }, [me.role]);
  if (!m || (m.state !== 'soon' && m.state !== 'overdue')) return null;
  return (
    <div className="card" role="status" style={{ marginBottom: 16, borderColor: m.state === 'overdue' ? '#c0392b' : undefined }}>
      <strong>{m.state === 'overdue' ? `Maintenance was due ${-m.days_left} day(s) ago.` : `Maintenance is due in ${m.days_left} day(s).`}</strong>
      {' '}<Link className="linkish" to="/dashboard/billing">Billing</Link>
    </div>
  );
}

export default function LabOverview() {
  const { lab } = useLab();
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  useEffect(() => { api('/api/dashboard').then(setD, setErr); }, []);
  if (err) return <Empty title="Could not load the dashboard" note={err.message} />;
  if (!d) return <Loading />;

  const max = Math.max(...d.last_14_days.map((x) => x.count), 1);
  return (
    <>
      <MaintenanceNotice />
      <div className="quick-row">
        <Link className="btn-mini gold" to="/dashboard/certs?new=1">New certificate</Link>
        <Link className="btn-mini" to="/dashboard/certs">All certificates</Link>
        <Link className="btn-mini" to="/dashboard/intake">Reception</Link>
        <Link className="btn-mini" to="/dashboard/clients">Customers</Link>
        <Link className="btn-mini" to="/dashboard/reports">Reports</Link>
      </div>
      <div className="kpis">
        <LabKpi label="Certificates today" value={d.certificates_today} icon="cert" />
        <LabKpi label="This week" value={d.certificates_week} icon="week" />
        <LabKpi label="This month" value={d.certificates_month} icon="week" />
        <LabKpi label="This year" value={d.certificates_year} icon="cert" />
      </div>
      <div className="kpis">
        <LabKpi label="All certificates" value={d.certificates_all} icon="cert" />
        <LabKpi label="Customers" value={d.customers} icon="users" />
        <LabKpi label="Documents today" value={d.documents_today} icon="doc" />
        <LabKpi label="Package used" value={d.package_used_pct + '%'} icon="cert">
          <div className="meter"><span style={{ width: Math.min(d.package_used_pct, 100) + '%' }} /></div>
          <div className="kpi-foot">{d.plan && d.plan.quota ? `${d.plan.used} of ${d.plan.quota} · ${d.plan.name}` : 'No certificate quota set'}</div>
        </LabKpi>
      </div>
      <div className="card">
        <div className="card-head"><h3>Last 14 days</h3>
          <span className="pill pill-gold">{d.last_14_days_total} certificate{d.last_14_days_total === 1 ? '' : 's'}</span></div>
        <div className="spark">
          {d.last_14_days.map((x) => {
            const day = x.date.slice(8) + '/' + x.date.slice(5, 7);
            return (
              <span className="bar" key={x.date} title={`${day}: ${x.count}`}>
                <strong>{x.count || ''}</strong>
                <i className={x.count ? '' : 'zero'} style={{ height: Math.max(Math.round((x.count / max) * 78), 3) + 'px' }} />
                <span>{day}</span>
              </span>
            );
          })}
        </div>
      </div>
      <div className="grid-2" style={{ marginTop: 16 }}>
        <div className="card"><div className="card-head"><h3>Certificate management</h3></div>
          <div className="cert-box">
            <CertBox act="view" gold placeholder="View certificate — ID, short code or alpax" />
            <CertBox act="edit" placeholder="Edit certificate — ID, short code or alpax" />
          </div>
        </div>
        <div className="card"><div className="card-head"><h3>Plan</h3></div>
          <dl className="notes-list">
            <dt>Lab</dt><dd>{lab.name}</dd>
            <dt>Lab code</dt><dd>{lab.lab_code}</dd>
            <dt>Certificate prefix</dt><dd>{lab.cert_prefix}</dd>
            <dt>Plan</dt><dd>{(d.plan && d.plan.name) || '—'}</dd>
          </dl>
        </div>
      </div>
      <div className="card" style={{ marginTop: 16 }}>
        <div className="card-head"><h3>Latest certificates</h3><Link className="linkish" to="/dashboard/certs">View all</Link></div>
        {d.latest_certificates.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>Certificate</th><th>Customer</th><th>Description</th><th>Status</th><th>Date</th></tr></thead>
            <tbody>{d.latest_certificates.map((c) => (
              <tr key={c.id}>
                <td><Link className="row-link" to={'/dashboard/certs/finish/' + c.id}><span className="mono-code">{c.cert_no}</span><span className="long-code">{c.long_code}</span></Link></td>
                <td>{c.customer_name}</td>
                <td><div className="desc-cell">{c.description || '—'}</div></td>
                <td><StatusPill status={c.status} /></td>
                <td className="mono">{labDateTime(c.date)}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty title="No certificates yet" note="Create one from Reception or with + New certificate." />}
      </div>
    </>
  );
}

export { apiUrl };
