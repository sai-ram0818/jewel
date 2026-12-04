import { useCallback, useEffect, useState } from 'react';
import { api, apiUrl, qs } from '../../lib/api.js';
import { Empty, Loading } from '../../components/Common.jsx';

export default function Reports() {
  const [v, setV] = useState({ from: '', to: '', group_by: 'day' });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [ran, setRan] = useState(v);
  const f = (k) => (e) => setV({ ...v, [k]: e.target.value });

  const run = useCallback(async (p) => {
    setData(null); setError(null); setRan(p);
    try { setData(await api('/api/reports/certificates' + qs(p))); } catch (e) { setError(e); }
  }, []);
  useEffect(() => { run(v); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const key = data ? Object.keys(data.items[0] || { key: '' })[0] : '';
  const csv = apiUrl('/api/reports/certificates' + qs({ format: 'csv', ...ran }));
  return (
    <div className="card">
      <div className="filters" style={{ margin: '0 0 16px' }}>
        <div><label className="f-label">From</label><input className="f-input" type="date" value={v.from} onChange={f('from')} /></div>
        <div><label className="f-label">To</label><input className="f-input" type="date" value={v.to} onChange={f('to')} /></div>
        <div><label className="f-label">Group by</label>
          <select className="f-select" value={v.group_by} onChange={f('group_by')}>
            <option value="day">Day</option><option value="customer">Customer</option><option value="type">Report type</option><option value="user">User</option>
          </select></div>
        <div style={{ alignSelf: 'flex-end', display: 'flex', gap: 8 }}>
          <button className="btn-mini gold" onClick={() => run(v)}>Run</button>
          <a className="btn-mini" href={csv}>Download CSV</a>
        </div>
      </div>
      {error ? <Empty title="Could not run the report" note={error.message} />
        : !data ? <Loading />
        : !data.items.length ? <Empty title="Nothing in this period" note="Widen the date range and run it again." />
        : (
          <div className="table-scroll"><table className="table">
            <thead><tr><th>{key.charAt(0).toUpperCase() + key.slice(1)}</th><th>Certificates</th><th>Total weight (g)</th></tr></thead>
            <tbody>{data.items.map((r, i) => (
              <tr key={i}><td>{String(r[key])}</td><td className="mono">{r.certificates}</td><td className="mono">{r.total_weight_g}</td></tr>
            ))}</tbody>
            <tfoot><tr><td><strong>Total</strong></td><td className="mono"><strong>{data.totals.certificates}</strong></td><td className="mono"><strong>{data.totals.total_weight_g}</strong></td></tr></tfoot>
          </table></div>
        )}
    </div>
  );
}
