/* Lab dashboard: counters, 14-day chart, certificate / printing / customer boxes, latest certificates. */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, apiUrl, qs } from '../../lib/api.js';
import { labDateTime } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import { Empty, Loading, StatusPill } from '../../components/Common.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { useModal } from '../../components/Modal.jsx';
import { PrintConfig } from './PrintPage.jsx';
import { useCustomerModals } from './Clients.jsx';
import { LabClientsPanel, LabIntakePanel, LabInvoicesPanel, LabPhotosPanel, LabToolsPanels } from './DashPanels.jsx';
import { useDash, useLab } from '../../layouts/DashboardLayout.jsx';

export function LabKpi({ label, value, icon, children }) {
  return (
    <div className="kpi">
      <div className="kpi-top"><span className="kpi-label">{label}</span><span className="kpi-icon"><Icon name={icon} /></span></div>
      <div className="kpi-value">{String(value)}</div>
      {children}
    </div>
  );
}

/* One box of the dashboard: a title, its inputs and Submit in a line. `fields` are [key, placeholder, required]. */
function ToolBox({ title, fields, onSubmit, danger, hint }) {
  const toast = useToast();
  const [v, setV] = useState({});
  const [busy, setBusy] = useState(false);
  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const clean = Object.fromEntries(fields.map(([k]) => [k, (v[k] || '').trim()]));
      if (await onSubmit(clean) === 'clear') setV({});
    } catch (err) { toast(err.message || 'That did not work. Please try again.', 'error'); }
    setBusy(false);
  }
  return (
    <form className="card tool-box" onSubmit={submit}>
      <h4>{title}</h4>
      <div className="tool-line">
        {fields.map(([k, placeholder, required]) => (
          <input key={k} className="f-input" name={k} aria-label={`${title}: ${placeholder}`} title={placeholder} placeholder={placeholder} required={!!required}
            value={v[k] || ''} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
        ))}
        <button className={`btn-mini ${danger ? 'danger' : 'gold'}`} type="submit" disabled={busy}>Submit</button>
      </div>
      {hint && <p className="f-hint">{hint}</p>}
    </form>
  );
}

const CERT_ID = [['id', 'Cert ID', true]];
const PATTERN = ['pattern', 'Pattern (keep empty)'];
const PATTERN_HINT = 'Pattern: 1 prints a card, 0 leaves that place empty. 0011 starts at the third place on the sheet.';
const findCert = (id) => api('/api/certificates/resolve?q=' + encodeURIComponent(id));

/** The print list for these short codes, with the places marked 0 in the pattern left empty. */
function withPattern(codes, pattern) {
  const marks = pattern.replace(/[\s,-]/g, '');
  if (!/^[01]*$/.test(marks)) throw new Error('The pattern can only have 1 (print a card) and 0 (leave empty), e.g. 0011.');
  const left = [...codes], out = [];
  for (const m of marks) { if (!left.length) break; out.push(m === '1' ? left.shift() : 0); }
  return [...out, ...left].join('-');
}

function shortcodes({ start, end }) {
  if (![start, end].every((x) => /^\d+$/.test(x))) throw new Error('Start and end must be shortcodes, e.g. 4073 and 4080.');
  if (Number(end) < Number(start)) throw new Error('The end shortcode is before the start.');
  return `${start}-${end}`;
}

function CertTools() {
  const { me } = useLab();
  const nav = useNavigate();
  const toast = useToast();
  const modal = useModal();
  const { refreshLabCounts } = useDash();
  const { editCustomer } = useCustomerModals();

  async function printRange({ start, end, pattern }) {
    if (!end) { nav('/dashboard/print/' + withPattern([(await findCert(start)).serial_no], pattern)); return; }
    const range = shortcodes({ start, end });
    if (Number(end) - Number(start) >= 200) throw new Error('One print job can hold at most 200 cards.');
    const r = await api('/api/certificates' + qs({ status: 'finished', numbers: range, page: 1, page_size: 200 }));
    if (!r.items.length) throw new Error('There are no finished certificates in that range.');
    const skipped = Number(end) - Number(start) + 1 - r.items.length;
    if (skipped) toast(`${skipped} shortcode${skipped === 1 ? '' : 's'} in the range skipped: not finished or not found.`, 'info');
    nav('/dashboard/print/' + withPattern(r.items.map((c) => c.serial_no).sort((a, b) => a - b), pattern));
  }
  async function printLast({ n: raw, pattern }) {
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 1 || n > 200) throw new Error('Enter a number from 1 to 200.');
    const r = await api('/api/certificates' + qs({ status: 'finished', sort: 'date desc', page: 1, page_size: n }));
    if (!r.items.length) throw new Error('There are no finished certificates yet.');
    nav('/dashboard/print/' + withPattern(r.items.map((c) => c.serial_no).sort((a, b) => a - b), pattern));
  }
  async function remove({ id }) {
    const hit = await findCert(id);
    if (!await modal.confirm('Delete certificate?', `Certificate ${hit.cert_no} will be hidden from lists.`, 'Delete', true)) return undefined;
    await api('/api/certificates/' + hit.id, null, 'DELETE');
    toast(`Certificate ${hit.cert_no} deleted.`, 'success');
    refreshLabCounts();
    return 'clear';
  }
  async function addCustomer({ phone, name }) {
    try { await api('/api/customers', { phone, name }); } catch (e) {
      const owner = e.status === 409 && e.data && e.data.details && e.data.details.customer;
      throw owner ? new Error(`That phone already belongs to ${owner.name}.`) : e;
    }
    toast('Customer created.', 'success');
    refreshLabCounts();
    return 'clear';
  }
  async function profile({ who }) {
    const { items } = await api('/api/customers/lookup?q=' + encodeURIComponent(who));
    const same = (x) => String(x || '').toLowerCase() === who.toLowerCase();
    const hit = items.find((c) => same(c.code) || same(c.phone)) || (items.length === 1 ? items[0] : null);
    if (!hit) throw new Error(items.length ? 'More than one customer matches. Enter the full ID or phone number.' : 'No customer matches that ID or phone number.');
    editCustomer(hit.id, null);
  }

  return (
    <div className="tools">
      <h3>Certificate management</h3>
      <div className="tool-grid">
        <ToolBox title="View Certificate" fields={CERT_ID} onSubmit={async ({ id }) => { window.open('/view/' + encodeURIComponent((await findCert(id)).cert_no), '_blank'); }} />
        <ToolBox title="Edit Certificate" fields={CERT_ID} onSubmit={async ({ id }) => { nav('/dashboard/certs/finish/' + (await findCert(id)).id); }} />
        <ToolBox title="View Range of Certificates" fields={[['start', 'Start Shortcode', true], ['end', 'End Shortcode', true]]}
          onSubmit={async (v) => { nav('/dashboard/certs?numbers=' + encodeURIComponent(shortcodes(v))); }} />
        {me.role === 'admin' && <ToolBox title="Delete Certificate" fields={CERT_ID} danger onSubmit={remove} />}
      </div>
      <h3>Printing</h3>
      <div className="tool-grid">
        <ToolBox title="Print Certificate" fields={[['start', 'Start Shortcode', true], ['end', 'End Shortcode'], PATTERN]} hint={PATTERN_HINT} onSubmit={printRange} />
        <ToolBox title="Print Last/Most Recent 'n' Certificates" fields={[['n', 'n', true], PATTERN]} onSubmit={printLast} />
        <PrintConfig />
      </div>
      <h3>Customers</h3>
      <div className="tool-grid">
        <ToolBox title="Add Customer" fields={[['phone', 'Phone number', true], ['name', 'Name', true]]} onSubmit={addCustomer} />
        <ToolBox title="User Profile" fields={[['who', 'User ID or Phone', true]]} onSubmit={profile} />
      </div>
    </div>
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
      <CertTools />
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Plan</h3></div>
        <dl className="notes-list">
          <dt>Lab</dt><dd>{lab.name}</dd>
          <dt>Lab code</dt><dd>{lab.lab_code}</dd>
          <dt>Certificate prefix</dt><dd>{lab.cert_prefix}</dd>
          <dt>Plan</dt><dd>{(d.plan && d.plan.name) || '—'}</dd>
        </dl>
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
      <div className="grid-2" style={{ marginTop: 16 }}>
        <LabClientsPanel />
        <LabIntakePanel />
        <LabPhotosPanel />
        <LabInvoicesPanel />
      </div>
      <LabToolsPanels />
    </>
  );
}

export { apiUrl };
