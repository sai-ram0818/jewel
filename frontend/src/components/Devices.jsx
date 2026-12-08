/* Signed-in devices. Each sign-in stays active until its user signs out, or until it is
   removed here. `everyone` (Administration) lists every staff member's devices. */
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api.js';
import { ago, fmtDateTimeShort } from '../lib/format.js';
import { useModal } from './Modal.jsx';
import { useToast } from './Toasts.jsx';
import { Empty, Loading } from './Common.jsx';

/** "Chrome on Windows" from a user-agent string (good enough to tell devices apart). */
export function deviceName(ua) {
  const s = ua || '';
  const browser = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Firefox\//.test(s) ? 'Firefox' : /Chrome\//.test(s) ? 'Chrome' : /Safari\//.test(s) ? 'Safari' : '';
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android'
    : /Windows/.test(s) ? 'Windows' : /Mac OS X|Macintosh/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : '';
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || 'Unknown device';
}

export default function Devices({ everyone = false }) {
  const toast = useToast();
  const modal = useModal();
  const navigate = useNavigate();
  const base = everyone ? '/api/store/admin/devices' : '/api/store/devices';
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api(base).then((d) => { setRows(d.devices); setError(null); }, setError), [base]);
  useEffect(() => { load(); }, [load]);

  async function remove(d) {
    const who = everyone ? `${d.admin_name}'s ` : '';
    const title = d.current ? 'Sign out of this device?' : `Remove ${who}${deviceName(d.user_agent)}?`;
    const note = d.current ? 'You will need to sign in again here.' : 'That device is signed out straight away and must sign in again to get back in.';
    if (!(await modal.confirm(title, note, d.current ? 'Sign out' : 'Remove device', true))) return;
    try {
      const r = await api(`${base}/${d.id}`, null, 'DELETE');
      if (r.signedOutThisDevice) { navigate('/', { replace: true }); return; }
      toast('Device signed out.', 'success');
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  async function signOutAll(adminId, name) {
    if (!(await modal.confirm(`Sign ${name} out everywhere?`, 'Every device of this person is signed out (except the one you are using).', 'Sign out all', true))) return;
    try {
      const r = await api(`/api/store/admin/admins/${adminId}/sign-out-all`, {});
      toast(`${r.removed} device${r.removed === 1 ? '' : 's'} signed out.`, 'success');
      load();
    } catch (e) { toast(e.message, 'error'); }
  }

  if (error) return <Empty title="Could not load devices" note={error.message} />;
  if (!rows) return <Loading />;
  if (!rows.length) return <Empty title="No signed-in devices" note="Devices appear here when someone signs in." />;

  // Administration: one block per person; Account: just the list.
  const groups = everyone
    ? Object.values(rows.reduce((acc, d) => {
      (acc[d.admin_id] = acc[d.admin_id] || { id: d.admin_id, name: d.admin_name, email: d.admin_email, items: [] }).items.push(d);
      return acc;
    }, {}))
    : [{ id: 0, items: rows }];

  return (
    <div className="device-groups">
      {groups.map((g) => (
        <div className="device-group" key={g.id}>
          {everyone && (
            <div className="device-person">
              <span><strong>{g.name}</strong><small>{g.email}</small></span>
              <span className="pill">{g.items.length} device{g.items.length === 1 ? '' : 's'}</span>
              {!(g.items.length === 1 && g.items[0].current) && (
                <button className="btn-mini danger" onClick={() => signOutAll(g.id, g.name)}>Sign out everywhere</button>
              )}
            </div>
          )}
          <ul className="device-list">
            {g.items.map((d) => (
              <li key={d.id}>
                <span className="device-main">
                  <strong>{deviceName(d.user_agent)}</strong>
                  {d.current && <span className="pill pill-gold">This device</span>}
                  <small>{d.ip || 'Unknown IP'} · signed in {fmtDateTimeShort(d.created_at)}</small>
                </span>
                <small className="device-seen" title="Last active">Active {ago(d.last_seen_at || d.created_at)}</small>
                <button className={`btn-mini${d.current ? '' : ' danger'}`} onClick={() => remove(d)}>
                  {d.current ? 'Sign out' : 'Remove'}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
