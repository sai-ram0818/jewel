import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';
import Devices from '../../components/Devices.jsx';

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
    </>
  );
}
