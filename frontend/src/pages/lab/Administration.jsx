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

const TABS = [['users', 'Users', UsersTab], ['devices', 'Devices', DevicesTab], ['activity', 'Sign-in activity', Activity],
  ['lab', 'Lab settings', LabTab], ['lists', 'Lists', ListsTab], ['comments', 'Comment templates', CommentsTab], ['qr', 'QR codes', QrTab], ['audit', 'Audit log', AuditTab]];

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
