/* Administration: users, lab settings, reference lists, comment templates, audit log. */
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { labDateTime } from '../../lib/format.js';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading } from '../../components/Common.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';
import Devices from '../../components/Devices.jsx';
import Activity from '../store/Activity.jsx';

const ROLES = ['admin', 'staff', 'grader'];

function useLoad(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api(url).then((d) => { setData(d); setError(null); }, setError), [url]);
  useEffect(() => { load(); }, [load]);
  return { data, error, load };
}

function AddUser({ close, onDone }) {
  const toast = useToast();
  const [v, setV] = useState({ username: '', display_name: '', role: 'staff', password: '' });
  const [busy, setBusy] = useState(false);
  const f = (k) => (e) => setV({ ...v, [k]: e.target.value });
  async function go() {
    setBusy(true);
    try { await api('/api/admin/users', v); close(); toast('User created.', 'success'); onDone(); } catch (e) { setBusy(false); toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title="Add user" onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" disabled={busy} onClick={go}>Create</button></>}>
      <div className="form-grid">
        <div><label className="f-label">Username</label><input className="f-input" autoFocus value={v.username} onChange={f('username')} /></div>
        <div><label className="f-label">Display name</label><input className="f-input" value={v.display_name} onChange={f('display_name')} /></div>
        <div><label className="f-label">Role</label><select className="f-select" value={v.role} onChange={f('role')}>
          <option value="staff">staff</option><option value="grader">grader</option><option value="admin">admin</option></select></div>
        <div><label className="f-label">Password</label><input className="f-input" type="password" value={v.password} onChange={f('password')} /></div>
      </div>
    </ModalFrame>
  );
}

function ResetPassword({ id, close }) {
  const toast = useToast();
  const [pw, setPw] = useState('');
  async function go() {
    try { await api('/api/admin/users/' + id, { password: pw }, 'PATCH'); close(); toast('Password set.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <ModalFrame title="Reset password" onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" onClick={go}>Set password</button></>}>
      <label className="f-label" htmlFor="rpPw">New password</label>
      <input className="f-input" id="rpPw" type="password" placeholder="At least 8 characters" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} />
    </ModalFrame>
  );
}

function UsersTab() {
  const toast = useToast();
  const modal = useModal();
  const { data, error, load } = useLoad('/api/admin/users');
  if (error) return <Empty title="Could not load users" note={error.message} />;
  if (!data) return <Loading />;
  async function patch(id, body, msg) {
    try { await api('/api/admin/users/' + id, body, 'PATCH'); toast(msg, 'success'); } catch (e) { toast(e.message, 'error'); }
    load();
  }
  return (
    <div className="card">
      <div className="card-head"><h3>Users</h3>
        <button className="btn-mini gold" onClick={() => modal.open(({ close }) => <AddUser close={close} onDone={load} />)}>Add user</button></div>
      <div className="table-scroll"><table className="table">
        <thead><tr><th>Username</th><th>Name</th><th>Role</th><th>Active</th><th className="actions">Actions</th></tr></thead>
        <tbody>{data.items.map((u) => (
          <tr key={u.id}>
            <td className="mono-code">{u.username}</td>
            <td>{u.display_name}</td>
            <td><select className="f-select" style={{ height: 34, width: 'auto' }} value={u.role} onChange={(e) => patch(u.id, { role: e.target.value }, 'Role updated.')}>
              {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}</select></td>
            <td><input type="checkbox" checked={!!u.is_active} onChange={(e) => patch(u.id, { is_active: e.target.checked }, 'User updated.')} /></td>
            <td className="actions"><button className="linkish" onClick={() => modal.open(({ close }) => <ResetPassword id={u.id} close={close} />)}>Reset password</button></td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

const LAB_FIELDS = [['name', 'Lab name'], ['short_name', 'Short name'], ['cert_prefix', 'Certificate prefix'], ['plan_name', 'Plan name'], ['address', 'Address'],
  ['phone', 'Phone'], ['gstin', 'Lab GSTIN'], ['terms_url', 'Terms URL'], ['logo_url', 'Logo URL'], ['default_report_format', 'Default report format'], ['whatsapp_template', 'WhatsApp message']];

/* A membership mark: the body's official logo plus the wording shown next to it. */
function MemberBadge({ lab, onChange }) {
  const toast = useToast();
  const [text, setText] = useState(lab.member_badge_text || '');
  const [busy, setBusy] = useState(false);
  const url = lab.member_badge_key ? apiUrl('/uploads/' + lab.member_badge_key.split('/').slice(1).join('/')) : null;
  async function saveText() {
    try { onChange((await api('/api/admin/lab', { member_badge_text: text }, 'PATCH')).lab); toast('Badge wording saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  function upload(file) {
    if (!file) return;
    const r = new FileReader();
    r.onload = async () => {
      setBusy(true);
      try { onChange((await api('/api/admin/lab/member-badge', { dataUrl: r.result })).lab); toast('Logo uploaded.', 'success'); } catch (e) { toast(e.message, 'error'); }
      setBusy(false);
    };
    r.readAsDataURL(file);
  }
  async function remove() {
    try { onChange((await api('/api/admin/lab/member-badge', null, 'DELETE')).lab); toast('Logo removed.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h3>Membership badge</h3><span className="muted">Shown small, in the footer of every certificate</span></div>
      <div className="badge-setup">
        <div className="badge-preview">{url ? <img src={url} alt="Membership logo" /> : <span>No logo</span>}</div>
        <div className="badge-fields">
          <label className="f-label" htmlFor="mbText">Wording</label>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="f-input" id="mbText" placeholder="Member of …" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn-mini" onClick={saveText}>Save</button>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
            <label className="btn-mini gold" style={{ cursor: 'pointer' }}>{busy ? 'Uploading…' : url ? 'Replace logo' : 'Upload logo'}
              <input type="file" accept="image/png,image/jpeg" hidden onChange={(e) => { upload(e.target.files[0]); e.target.value = ''; }} /></label>
            {url && <button className="btn-mini danger" onClick={remove}>Remove logo</button>}
          </div>
          <p className="f-hint">Use the official member logo the institute gave you (PNG or JPG), and follow its rules for using it. Keep the wording as a membership, e.g. &ldquo;Member of …&rdquo;: these certificates are issued by you, not by the institute. Clear both to hide the badge.</p>
        </div>
      </div>
    </div>
  );
}

function LabTab() {
  const toast = useToast();
  const { data, error } = useLoad('/api/admin/lab');
  const [v, setV] = useState(null);
  const [labRow, setLabRow] = useState(null);
  useEffect(() => { if (data) setLabRow(data.lab); }, [data]);
  useEffect(() => {
    if (!data) return;
    const l = data.lab;
    const o = {};
    LAB_FIELDS.forEach(([k]) => { o[k] = l[k] || ''; });
    o.plan_cert_quota = l.plan_cert_quota ?? '';
    o.plan_period_start = l.plan_period_start ? String(l.plan_period_start).slice(0, 10) : '';
    o.plan_period_end = l.plan_period_end ? String(l.plan_period_end).slice(0, 10) : '';
    setV(o);
  }, [data]);
  if (error) return <Empty title="Could not load lab settings" note={error.message} />;
  if (!data || !v) return <Loading />;
  const f = (k) => (e) => setV({ ...v, [k]: e.target.value });
  async function save() {
    try { await api('/api/admin/lab', v, 'PATCH'); toast('Lab settings saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card"><div className="card-head"><h3>Lab settings</h3><span className="pill pill-gold">{data.lab.lab_code}</span></div>
      <div className="form-grid">
        {LAB_FIELDS.map(([k, label]) => (
          <div key={k} className={k === 'whatsapp_template' || k === 'address' ? 'full' : undefined}>
            <label className="f-label">{label}</label><input className="f-input" value={v[k]} onChange={f(k)} /></div>
        ))}
        <div><label className="f-label">Certificate quota</label><input className="f-input" value={v.plan_cert_quota} onChange={f('plan_cert_quota')} /></div>
        <div><label className="f-label">Plan period start</label><input className="f-input" type="date" value={v.plan_period_start} onChange={f('plan_period_start')} /></div>
        <div><label className="f-label">Plan period end</label><input className="f-input" type="date" value={v.plan_period_end} onChange={f('plan_period_end')} /></div>
      </div>
      <p className="f-hint">The certificate prefix changes only new certificates — existing numbers never change.</p>
      <button className="btn-mini gold" style={{ marginTop: 14 }} onClick={save}>Save settings</button>
      {labRow && <MemberBadge lab={labRow} onChange={setLabRow} />}
    </div>
  );
}

function ListBox({ kind, initial }) {
  const toast = useToast();
  const [text, setText] = useState(initial);
  const label = kind.replace(/_/g, ' ');
  async function save() {
    const values = text.split('\n').map((s) => s.trim()).filter(Boolean);
    try { await api('/api/admin/lookups/' + encodeURIComponent(kind), { values }, 'PUT'); toast(label + ' saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div><label className="f-label">{label}</label>
      <textarea className="f-area" rows="6" value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn-mini" style={{ marginTop: 6 }} onClick={save}>Save {label}</button></div>
  );
}

function ListsTab() {
  const { data, error } = useLoad('/api/admin/lookups');
  if (error) return <Empty title="Could not load lists" note={error.message} />;
  if (!data) return <Loading />;
  return (
    <div className="card"><div className="card-head"><h3>Reference lists</h3></div>
      <p className="f-hint">One value per line. These feed the dropdowns in Reception and the Finish page.</p>
      <div className="grid-2" style={{ marginTop: 14 }}>
        {Object.keys(data.kinds).sort().map((k) => <ListBox key={k} kind={k} initial={data.kinds[k].map((r) => r.value).join('\n')} />)}
      </div>
    </div>
  );
}

function CommentsTab() {
  const toast = useToast();
  const { data, error } = useLoad('/api/admin/comment-templates');
  const [text, setText] = useState(null);
  useEffect(() => { if (data) setText(data.items.map((i) => i.text).join('\n')); }, [data]);
  if (error) return <Empty title="Could not load templates" note={error.message} />;
  if (text === null) return <Loading />;
  async function save() {
    const items = text.split('\n').map((s) => s.trim()).filter(Boolean);
    try { await api('/api/admin/comment-templates', { items }, 'PUT'); toast('Templates saved.', 'success'); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card"><div className="card-head"><h3>Comment templates</h3></div>
      <p className="f-hint">One per line, in the order graders see them on the Finish page.</p>
      <textarea className="f-area" rows="10" style={{ marginTop: 12 }} value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={save}>Save templates</button>
    </div>
  );
}

function QrTab() {
  const toast = useToast();
  const [text, setText] = useState('');
  const [svg, setSvg] = useState('');
  async function make() {
    try { setSvg((await api('/api/qr', { text })).svg); } catch (e) { setSvg(''); toast(e.message, 'error'); }
  }
  const href = svg ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) : '';
  return (
    <div className="card"><div className="card-head"><h3>QR code maker</h3></div>
      <p className="f-hint">Type or paste any link (a website, a Google Drive file, a certificate page) and get a QR code you can download and print.</p>
      <input className="f-input" style={{ marginTop: 12 }} placeholder="https://…" value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && make()} />
      <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={make} disabled={!text.trim()}>Create QR code</button>
      {svg && (
        <div style={{ marginTop: 16 }}>
          <img src={href} alt="QR code" style={{ width: 220, height: 220, background: '#fff', display: 'block' }} />
          <a className="btn-mini" style={{ marginTop: 10, display: 'inline-block' }} href={href} download="qr-code.svg">Download SVG</a>
        </div>
      )}
    </div>
  );
}

function AuditTab() {
  const { data, error } = useLoad('/api/admin/audit?page_size=100');
  if (error) return <Empty title="Could not load the audit log" note={error.message} />;
  if (!data) return <Loading />;
  return (
    <div className="card"><div className="card-head"><h3>Audit log</h3><span className="count">{data.total} entries</span></div>
      {data.items.length ? (
        <div className="table-scroll"><table className="table">
          <thead><tr><th>When</th><th>User</th><th>Entity</th><th>Action</th><th>Details</th></tr></thead>
          <tbody>{data.items.map((a, i) => (
            <tr key={a.id || i}>
              <td className="mono">{labDateTime(a.at)}</td>
              <td>{a.user_name || '—'}</td>
              <td>{a.entity} #{a.entity_id}</td>
              <td><span className="pill">{a.action}</span></td>
              <td><div className="desc-cell">{a.diff ? JSON.stringify(a.diff) : ''}</div></td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <Empty title="Nothing logged yet" note="Entries appear as staff create and finish certificates." />}
    </div>
  );
}

function DevicesTab() {
  return (
    <div className="card"><div className="card-head"><h3>Signed-in devices</h3>
      <span className="muted">Remove a device to sign it out straight away</span></div>
      <Devices everyone />
    </div>
  );
}

function StorageTab() {
  const toast = useToast();
  const { data, error, load } = useLoad('/api/admin/storage');
  const [inbox, setInbox] = useState('none');
  const [deleted, setDeleted] = useState(true);
  const [dcerts, setDcerts] = useState(true);
  const [look, setLook] = useState(null);
  const [busy, setBusy] = useState(false);
  const [n, setN] = useState('10');
  const [clook, setClook] = useState(null);
  const [typed, setTyped] = useState('');
  const args = { inbox, deleted: deleted ? 1 : 0, deleted_certs: dcerts ? 1 : 0 };
  const changed = () => { setLook(null); };

  async function doLook() {
    setBusy(true);
    try { setLook(await api('/api/admin/cleanup/photos' + new URLSearchParams(args).toString().replace(/^/, '?'))); } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function doDelete() {
    if (!look || !look.photos) return;
    if (!window.confirm(`Permanently delete ${look.photos} photo(s), freeing about ${look.mb} MB? This cannot be undone.`)) return;
    setBusy(true);
    try {
      const r = await api('/api/admin/cleanup/photos', args);
      toast(`Deleted ${r.removed} photo(s), freed ${r.mb} MB.`, 'success');
      setLook(null); load();
    } catch (e) { toast(e.message, 'error'); }
    setBusy(false);
  }
  async function lookCerts() {
    try { setClook(await api('/api/admin/cleanup/certificates?count=' + encodeURIComponent(n))); setTyped(''); } catch (e) { toast(e.message, 'error'); }
  }
  async function delCerts() {
    try {
      const r = await api('/api/admin/cleanup/certificates', { count: n, confirm: typed }, 'POST');
      toast(`Deleted ${r.removed} certificate(s).`, 'success');
      setClook(null); setTyped(''); load();
    } catch (e) { toast(e.message, 'error'); }
  }
  if (error) return <Empty title="Could not load storage" note={error.message} />;
  if (!data) return <Loading />;
  const pct = Math.min(100, data.used_pct || 0);
  return (
    <>
      <div className="card"><div className="card-head"><h3>Storage</h3><span className="count">{data.database_mb} MB of {data.limit_mb} MB</span></div>
        <div style={{ height: 10, borderRadius: 5, background: 'rgba(128,128,128,.25)', overflow: 'hidden' }}>
          <div style={{ width: pct + '%', height: '100%', background: pct > 85 ? '#c0392b' : 'currentColor' }} /></div>
        <p className="f-hint">{data.used_pct}% of the allowance used. Certificate photos {data.certificate_photos_mb} MB · store photos {data.store_photos_mb} MB ({data.file_count} files).
          {' '}{data.photos.live} live photos, {data.photos.inbox} waiting in the inbox, {data.photos.deleted} deleted. {data.certificates} certificates.</p>
      </div>
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Clean up photos</h3></div>
        <p className="f-hint">Photos on a live certificate are never removed here. Look first to see what would go.</p>
        <label className="f-label">Unassigned inbox photos to delete</label>
        <select className="f-select" value={inbox} onChange={(e) => { setInbox(e.target.value); changed(); }}>
          <option value="none">None</option><option value="oldest">Oldest month</option>
          <option value="3">Older than 3 months</option><option value="6">Older than 6 months</option>
        </select>
        <label className="f-hint" style={{ display: 'block', marginTop: 10 }}><input type="checkbox" checked={deleted} onChange={(e) => { setDeleted(e.target.checked); changed(); }} /> Photos staff already deleted (their files still use space)</label>
        <label className="f-hint" style={{ display: 'block' }}><input type="checkbox" checked={dcerts} onChange={(e) => { setDcerts(e.target.checked); changed(); }} /> Photos of deleted certificates</label>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <button className="btn-mini" disabled={busy} onClick={doLook}>Look</button>
          <button className="btn-mini danger" disabled={busy || !look || !look.photos} onClick={doDelete}>Delete photos</button>
        </div>
        {look && <p className="f-hint" style={{ marginTop: 10 }}>{look.photos
          ? `Would delete ${look.photos} photo(s), freeing about ${look.mb} MB. ` + Object.entries(look.by).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v.photos}`).join(' · ')
          : 'Nothing to delete with these choices.'}</p>}
      </div>
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Delete the oldest certificates</h3></div>
        <p className="f-hint">Only certificates more than 12 months old, up to 100 at a time. They are hidden like the Delete button does and can be restored from the database.</p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div><label className="f-label">How many</label><input className="f-input" inputMode="numeric" value={n} onChange={(e) => { setN(e.target.value); setClook(null); }} /></div>
          <button className="btn-mini" onClick={lookCerts}>Look</button>
        </div>
        {clook && (clook.count ? (
          <div style={{ marginTop: 12 }}>
            <p className="f-hint">{clook.count} certificate(s), {clook.first} to {clook.last}.</p>
            <label className="f-label">Type DELETE to confirm</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="f-input" value={typed} onChange={(e) => setTyped(e.target.value)} />
              <button className="btn-mini danger" disabled={typed.trim().toUpperCase() !== 'DELETE'} onClick={delCerts}>Delete certificates</button>
            </div>
          </div>
        ) : <p className="f-hint" style={{ marginTop: 10 }}>No certificates are old enough.</p>)}
      </div>
    </>
  );
}

function CodesTab() {
  const { data, error } = useLoad('/api/certificate-codes');
  const lk = useLoad('/api/admin/lookups');
  if (error) return <Empty title="Could not load codes" note={error.message} />;
  if (!data || !lk.data) return <Loading />;
  return (
    <>
      <div className="card"><div className="card-head"><h3>Main codes</h3></div>
        <table className="table"><thead><tr><th>Code</th><th>Report type</th></tr></thead>
          <tbody>{data.main.map((m) => <tr key={m.code}><td className="mono">{m.code}</td><td>{m.report_type}</td></tr>)}</tbody></table>
        <div className="card-head" style={{ marginTop: 18 }}><h3>Attributes</h3></div>
        <table className="table"><thead><tr><th>Attribute</th><th>Written as</th></tr></thead>
          <tbody>{data.attributes.map((a) => <tr key={a.key}><td>{a.label}</td><td className="mono">{a.abbr}</td></tr>)}</tbody></table>
      </div>
      <div className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Saved codes</h3></div>
        <p className="f-hint">Extra codes staff can pick when creating a certificate. One per line, 1 to 20 letters, digits, spaces, - or _.</p>
        <ListBox kind="saved_code" initial={(lk.data.kinds.saved_code || []).map((r) => r.value).join('\n')} />
      </div>
    </>
  );
}

function InstanceTab() {
  const { data, error } = useLoad('/api/admin/instance');
  if (error) return <Empty title="Could not load instance info" note={error.message} />;
  if (!data) return <Loading />;
  const rows = [['Environment', data.environment], ['Public address', data.public_url], ['Time zone', data.timezone], ['Database', data.database],
    ['Python', data.python], ['Server', data.platform], ['Server time', labDateTime(data.server_time)]];
  return (
    <div className="card"><div className="card-head"><h3>Instance info</h3></div>
      <table className="table"><tbody>{rows.map(([k, v]) => <tr key={k}><td>{k}</td><td className="mono">{v}</td></tr>)}</tbody></table>
      <div className="card-head" style={{ marginTop: 18 }}><h3>Records</h3></div>
      <table className="table"><tbody>{Object.entries(data.rows).map(([k, v]) => <tr key={k}><td>{k.replace(/_/g, ' ')}</td><td className="mono">{v}</td></tr>)}</tbody></table>
    </div>
  );
}

function DataTab() {
  return (
    <div className="card"><div className="card-head"><h3>My data copy</h3></div>
      <p className="f-hint">Download your customers, certificates, reception documents and their lines as CSV files in one zip. Photos are not included.
        The file holds real customer details, so keep it somewhere safe.</p>
      <a className="btn-mini gold" href={apiUrl('/api/admin/export.zip')}>Download data copy</a>
    </div>
  );
}

const TABS = [['users', 'Users', UsersTab], ['devices', 'Devices', DevicesTab], ['activity', 'Sign-in activity', Activity],
  ['lab', 'Lab settings', LabTab], ['lists', 'Lists', ListsTab], ['comments', 'Comment templates', CommentsTab], ['qr', 'QR codes', QrTab], ['codes', 'Codes', CodesTab], ['storage', 'Storage', StorageTab], ['instance', 'Instance info', InstanceTab], ['data', 'My data copy', DataTab], ['audit', 'Audit log', AuditTab]];

export default function Administration() {
  const { me } = useLab();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some((t) => t[0] === sp.get('tab')) ? sp.get('tab') : 'users';
  const setTab = (k) => setSp(k === 'users' ? {} : { tab: k }, { replace: true });
  if (me.role !== 'admin') return <Empty title="Administrators only" note="Ask an admin for access." />;
  const Body = TABS.find((t) => t[0] === tab)[2];
  return (
    <>
      <div className="tabs">
        {TABS.map(([k, label]) => <button key={k} aria-selected={String(tab === k)} onClick={() => setTab(k)}>{label}</button>)}
      </div>
      <Body key={tab} />
    </>
  );
}
