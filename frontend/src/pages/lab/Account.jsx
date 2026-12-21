import { useCallback, useEffect, useState } from 'react';
import { api, apiUrl, qs } from '../../lib/api.js';
import { Empty, Loading } from '../../components/Common.jsx';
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

const MY_PAGE = 8;

function MyCertificates({ userId }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async (p) => {
    setData(null); setError(null);
    try { setData(await api('/api/certificates' + qs({ created_by: userId, page: p, page_size: MY_PAGE }))); } catch (e) { setError(e); }
  }, [userId]);
  useEffect(() => { load(page); }, [page, load]);
  const pages = data ? Math.max(1, Math.ceil(data.total / MY_PAGE)) : 1;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h3>Your certificates</h3><span className="count">{data ? data.total + ' created by you' : '…'}</span></div>
      {error ? <Empty title="Could not load your certificates" note={error.message} />
        : !data ? <Loading />
        : !data.items.length ? <Empty title="Nothing yet" note="Certificates you create will be listed here." />
        : (
          <div className="table-scroll"><table className="table">
            <thead><tr><th>Certificate</th><th>Code</th><th>Customer</th><th>Status</th><th /></tr></thead>
            <tbody>{data.items.map((c) => (
              <tr key={c.id}>
                <td className="mono">{c.cert_no}</td><td className="mono">{c.item_code || '—'}</td><td>{c.customer.name}</td>
                <td>{c.status === 'finished' ? 'Finished' : 'Not finished'}</td>
                <td className="actions">{c.status === 'finished'
                  ? <a className="linkish" href={apiUrl(`/api/certificates/${c.id}/pdf`)} target="_blank" rel="noopener noreferrer">PDF</a> : '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      <div className="pager" style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'center' }}>
        <button className="btn-mini" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
        <span className="f-hint">Page {page} of {pages}</span>
        <button className="btn-mini" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </div>
  );
}

export default function Account() {
  const toast = useToast();
  const { me, setMe } = useLab();
  const [name, setName] = useState(me.display_name || '');
  const [cur, setCur] = useState('');
  const [pw, setPw] = useState('');

  async function saveName() {
    try {
      const res = await api('/api/me', { display_name: name }, 'PATCH');
      if (setMe) setMe(res.user);
      toast('Name saved.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function savePw() {
    try {
      await api('/api/me', { current_password: cur, password: pw }, 'PATCH');
      setCur(''); setPw('');
      toast('Password changed.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <>
    <div className="grid-2">
      <div className="card"><div className="card-head"><h3>Your details</h3></div>
        <label className="f-label" htmlFor="acName">Display name</label>
        <input className="f-input" id="acName" value={name} onChange={(e) => setName(e.target.value)} />
        <p className="f-hint">Username <strong>{me.username}</strong> · role {me.role}</p>
        <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={saveName}>Save name</button>
      </div>
      <div className="card"><div className="card-head"><h3>Change password</h3></div>
        <form autoComplete="off" onSubmit={(e) => { e.preventDefault(); savePw(); }}>
          <label className="f-label" htmlFor="acCur">Current password</label>
          <input className="f-input" type="password" id="acCur" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} />
          <label className="f-label" htmlFor="acNew" style={{ marginTop: 12 }}>New password</label>
          <input className="f-input" type="password" id="acNew" autoComplete="new-password" placeholder="At least 8 characters" value={pw} onChange={(e) => setPw(e.target.value)} />
          <button className="btn-mini gold" type="submit" style={{ marginTop: 12 }}>Change password</button>
        </form>
      </div>
    </div>
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><h3>Signed-in devices</h3>
        <span className="muted">Each device stays signed in until you sign it out</span></div>
      <Devices />
    </div>
    <Authenticator />
    <MyCertificates userId={me.id} />
    </>
  );
}
