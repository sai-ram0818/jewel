import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, apiUrl, qs } from '../../lib/api.js';
import { Empty, Loading, StatusPill } from '../../components/Common.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';
import Devices from '../../components/Devices.jsx';

function Authenticator() {
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [setup, setSetup] = useState(null);   // { secret, uri, svg }
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState(null);   // recovery codes, shown once
  const load = useCallback(async () => { try { setSt(await api('/api/store/2fa')); } catch (e) { setSt({ error: e.message }); } }, []);
  useEffect(() => { load(); }, [load]);

  async function begin() {
    try {
      const r = await api('/api/store/2fa/setup', {});
      let svg = '';
      try { svg = (await api('/api/qr', { text: r.uri })).svg; } catch (e) { /* the key below still works */ }
      setSetup({ ...r, svg }); setCode('');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function enable() {
    try { const r = await api('/api/store/2fa/enable', { code }); setSetup(null); setCode(''); setCodes(r.recoveryCodes); load(); toast('Authenticator app is on.', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  }
  async function disable() {
    try { await api('/api/store/2fa/disable', { code }); setCode(''); setCodes(null); load(); toast('Authenticator app is off.', 'success'); }
    catch (e) { toast(e.message, 'error'); }
  }
  async function regen() {
    try { const r = await api('/api/store/2fa/recovery', { code }); setCode(''); setCodes(r.recoveryCodes); load(); }
    catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Authenticator app</h3>
      {st && !st.error && <span className={`pill ${st.enabled ? 'pill-green' : ''}`}>{st.enabled ? 'On' : 'Off'}</span>}</div>
      {!st ? <Loading /> : st.error ? <p className="f-hint">{st.error}</p> : (
        <>
          {codes && (
            <div className="restricted" role="alert" style={{ marginBottom: 12 }}>
              <span><strong>Save these recovery codes now.</strong> Each works once if you lose your phone. They will not be shown again.</span>
              <pre className="mono" style={{ margin: '8px 0 0' }}>{codes.join('\n')}</pre>
              <button className="btn-mini" onClick={() => setCodes(null)}>I have saved them</button>
            </div>
          )}
          {!st.enabled && !setup && (<>
            <p className="f-hint">Adds a 6-digit code from an app such as Google Authenticator to your sign-in, on top of your password or email code.</p>
            <button className="btn-mini gold" onClick={begin}>Set up</button></>)}
          {!st.enabled && setup && (
            <div>
              <p className="f-hint">1. In your authenticator app, scan this code (or type the key). 2. Enter the 6-digit code it shows.</p>
              {setup.svg && <div style={{ width: 180, height: 180 }} dangerouslySetInnerHTML={{ __html: setup.svg }} />}
              <p className="mono" style={{ wordBreak: 'break-all' }}>{setup.secret}</p>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="f-input" inputMode="numeric" placeholder="123456" aria-label="Code from the app" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn-mini gold" disabled={!code.trim()} onClick={enable}>Turn on</button>
                <button className="btn-mini" onClick={() => setSetup(null)}>Cancel</button>
              </div>
            </div>
          )}
          {st.enabled && (
            <div>
              <p className="f-hint">{st.recoveryLeft} recovery code(s) left. To turn it off or get new recovery codes, enter a code from the app (or a recovery code).</p>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input className="f-input" placeholder="Code" aria-label="Authenticator or recovery code" value={code} onChange={(e) => setCode(e.target.value)} />
                <button className="btn-mini" disabled={!code.trim()} onClick={regen}>New recovery codes</button>
                <button className="btn-mini danger" disabled={!code.trim()} onClick={disable}>Turn off</button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

const PAGE = 8;

/* What was issued: certificates and reception documents. Staff see their own; admins can look at everyone or one person. */
function IssuedWork({ me }) {
  const isAdmin = me.role === 'admin';
  const [who, setWho] = useState(isAdmin ? 'all' : String(me.id));
  const [users, setUsers] = useState([]);
  useEffect(() => { if (isAdmin) api('/api/admin/users').then((r) => setUsers(r.items), () => {}); }, [isAdmin]);
  const filter = who === 'all' ? {} : { created_by: who };
  return (
    <>
      {isAdmin && (
        <div className="card" style={{ marginBottom: 16 }}>
          <label className="f-label" htmlFor="ac-who">Show work issued by</label>
          <select id="ac-who" className="f-select" value={who} onChange={(e) => setWho(e.target.value)}>
            <option value="all">Everyone</option>
            <option value={String(me.id)}>Me ({me.display_name || me.username})</option>
            {users.filter((u) => u.id !== me.id).map((u) => <option key={u.id} value={String(u.id)}>{u.display_name || u.username} ({u.role})</option>)}
          </select>
        </div>
      )}
      <Pages key={'c' + who} title="Certificates" url="/api/certificates" filter={filter} showWho={who === 'all'}
        empty="No certificates issued yet." head={['Certificate', 'Code', 'Customer', 'Status']}
        row={(c, showWho) => (<>
          <td className="mono">{c.cert_no}</td><td className="mono">{c.item_code || '—'}</td><td>{c.customer.name}</td>
          <td><StatusPill status={c.status} /></td>
          {showWho && <td>{c.created_by_name || '—'}</td>}
          <td className="actions">{c.status === 'finished' ? <a className="linkish" href={apiUrl(`/api/certificates/${c.id}/card.pdf?download=1`)}>PDF</a> : '—'}</td></>)} />
      <Pages key={'d' + who} title="Reception documents" url="/api/documents" filter={{ ...filter, status: 'all' }} showWho={who === 'all'}
        empty="No reception documents yet." head={['No.', 'Customer', 'Items', 'Delivery']}
        row={(d, showWho) => (<>
          <td className="mono">{d.number}</td><td>{d.customer_name}</td><td className="mono">{d.items}</td><td className="mono">{d.delivery_date_display || '—'}</td>
          {showWho && <td>{d.created_by_name || '—'}</td>}
          <td className="actions"><a className="linkish" href={apiUrl(`/api/documents/${d.id}/receipt.pdf`)} target="_blank" rel="noopener noreferrer">Receipt</a></td></>)} />
    </>
  );
}

function Pages({ title, url, filter, head, row, empty, showWho }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const key = JSON.stringify(filter);
  const load = useCallback(async (p) => {
    setData(null); setError(null);
    try { setData(await api(url + qs({ ...JSON.parse(key), page: p, page_size: PAGE }))); } catch (e) { setError(e); }
  }, [url, key]);
  useEffect(() => { load(page); }, [page, load]);
  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE)) : 1;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h3>{title}</h3><span className="count">{data ? data.total : '…'}</span></div>
      {error ? <Empty title={`Could not load ${title.toLowerCase()}`} note={error.message} />
        : !data ? <Loading />
        : !data.items.length ? <Empty title="Nothing yet" note={empty} />
        : (
          <div className="table-scroll"><table className="table">
            <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}{showWho && <th>Issued by</th>}<th /></tr></thead>
            <tbody>{data.items.map((x) => <tr key={x.id}>{row(x, showWho)}</tr>)}</tbody>
          </table></div>
        )}
      <div style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
        <button className="btn-mini" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="f-hint">Page {page} of {pages}</span>
        <button className="btn-mini" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

function ProfileTab() {
  const toast = useToast();
  const { me, setMe } = useLab();
  const [name, setName] = useState(me.display_name || '');
  const [email, setEmail] = useState('');
  useEffect(() => { api('/api/store/me').then((r) => setEmail((r.me && r.me.email) || ''), () => {}); }, []);
  async function saveName() {
    try {
      const res = await api('/api/me', { display_name: name }, 'PATCH');
      if (setMe) setMe(res.user);
      toast('Name saved.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <>
      <div className="card"><div className="card-head"><h3>Your profile</h3><span className="pill pill-gold">{me.role}</span></div>
        <div className="form-grid">
          <div><label className="f-label" htmlFor="acName">Display name</label>
            <input className="f-input" id="acName" value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label className="f-label">Username</label><input className="f-input" value={me.username} readOnly /></div>
          {email && <div className="full"><label className="f-label">Sign-in email</label><input className="f-input" value={email} readOnly /></div>}
        </div>
        <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={saveName}>Save name</button>
      </div>
      <div className="page-head" style={{ marginTop: 24 }}><h2>{me.role === 'admin' ? 'Everything issued' : 'Issued by you'}</h2></div>
      <IssuedWork me={me} />
    </>
  );
}

function PasswordCard() {
  const toast = useToast();
  const [st, setSt] = useState(null);
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');
  const [again, setAgain] = useState('');
  useEffect(() => { api('/api/store/auth/password').then(setSt, () => setSt({ hasPassword: false, error: true })); }, []);
  async function save() {
    if (pw !== again) { toast('The two new passwords do not match.', 'error'); return; }
    try {
      await api('/api/store/auth/password', { current_password: cur, new_password: pw });
      setCur(''); setPw(''); setAgain('');
      toast('Password changed. Your other devices were signed out.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card"><div className="card-head"><h3>Password</h3></div>
      {!st ? <Loading /> : !st.hasPassword ? (
        <p className="f-hint">Your account signs in with a code sent to your email, so there is no password to change.</p>
      ) : (
        <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); save(); }}>
          <label className="f-label" htmlFor="acCur">Current password</label>
          <input className="f-input" type="password" id="acCur" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          <label className="f-label" htmlFor="acNew" style={{ marginTop: 12 }}>New password</label>
          <input className="f-input" type="password" id="acNew" autoComplete="new-password" placeholder="At least 8 characters" value={pw} onChange={(e) => setPw(e.target.value)} />
          <label className="f-label" htmlFor="acAgain" style={{ marginTop: 12 }}>New password again</label>
          <input className="f-input" type="password" id="acAgain" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} />
          <button className="btn-mini gold" type="submit" style={{ marginTop: 12 }} disabled={!cur || !pw || !again}>Change password</button>
        </form>
      )}
    </div>
  );
}

function SecurityTab() {
  const [email, setEmail] = useState('');
  useEffect(() => { api('/api/store/me').then((r) => setEmail((r.me && r.me.email) || ''), () => {}); }, []);
  return (
    <>
      <div className="card"><div className="card-head"><h3>Email</h3></div>
        <p style={{ margin: 0 }}><strong>{email || '—'}</strong></p>
        <p className="f-hint">This is the address your sign-in codes are sent to. To change it, ask another administrator to update your staff account.</p>
      </div>
      <div style={{ height: 16 }} />
      <PasswordCard />
      <Authenticator />
    </>
  );
}

function DevicesTab({ me }) {
  return (
    <>
      <div className="card"><div className="card-head"><h3>Your logged-in devices</h3>
        <span className="muted">Each device stays signed in until you sign it out</span></div>
        <Devices />
      </div>
      {me.role === 'admin' && (
        <div className="card" style={{ marginTop: 16 }}><div className="card-head"><h3>Every staff member's devices</h3>
          <span className="muted">Remove a device to sign it out straight away</span></div>
          <Devices everyone />
        </div>
      )}
    </>
  );
}

const TABS = [['profile', 'Profile'], ['security', 'Security'], ['devices', 'Logged devices']];

export default function Account() {
  const { me } = useLab();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some((x) => x[0] === sp.get('tab')) ? sp.get('tab') : 'profile';
  return (
    <>
      <div className="tabs">
        {TABS.map(([k, label]) => <button key={k} aria-selected={String(tab === k)} onClick={() => setSp(k === 'profile' ? {} : { tab: k }, { replace: true })}>{label}</button>)}
      </div>
      {tab === 'profile' && <ProfileTab />}
      {tab === 'security' && <SecurityTab />}
      {tab === 'devices' && <DevicesTab me={me} />}
    </>
  );
}
