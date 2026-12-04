import { useDash } from '../../layouts/DashboardLayout.jsx';
import { ago, fmtDateTimeShort, initials } from '../../lib/format.js';
import { EmptyState, Loading } from '../../components/Common.jsx';

const METHOD = { password: 'Email & password' };

export default function Activity() {
  const { store: data } = useDash();
  if (!data) return <Loading />;
  return (
    <div className="grid grid-main">
      <div className="card">
        <div className="card-head"><h3>Staff sign-in activity</h3><span className="muted">Last 50 attempts</span></div>
        <div className="table-wrap"><table className="table">
          {!data.activity.length ? (
            <tbody><tr><td><EmptyState title="No activity yet" text="Sign-in attempts will be listed here." /></td></tr></tbody>
          ) : (
            <>
              <thead><tr><th>Status</th><th>Who</th><th>Method</th><th>When</th></tr></thead>
              <tbody>{data.activity.map((e, i) => (
                <tr key={i}>
                  <td>{e.success
                    ? <span className="pill pill-green"><span className="dot" />Success</span>
                    : <span className="pill pill-red"><span className="dot" />Failed</span>}</td>
                  <td><span className="mono">{e.identifier}</span>{e.detail && <span className="sub">{e.detail}</span>}</td>
                  <td>{METHOD[e.method] || e.method}</td>
                  <td>{ago(e.created_at)}<span className="sub">{fmtDateTimeShort(e.created_at)}</span></td>
                </tr>
              ))}</tbody>
            </>
          )}
        </table></div>
      </div>
      <div className="card">
        <div className="card-head"><h3>Admin accounts</h3><span className="pill pill-emerald">{data.admins.length} authorised</span></div>
        <ul className="admin-list">
          {data.admins.map((a) => (
            <li key={a.email}>
              <span className="avatar">{initials(a.name)}</span>
              <span className="info"><strong>{a.name}</strong><small>{a.email}</small></span>
              {a.email === data.me.email
                ? <span className="pill pill-gold you">You</span>
                : <small title="Last sign-in">{a.last_login_at ? ago(a.last_login_at) : 'never'}</small>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
