import { useCallback, useEffect, useState } from 'react';
import { api, apiUrl, qs } from '../../lib/api.js';
import { Empty, Loading } from '../../components/Common.jsx';
import { TYPE_LABEL } from '../../lib/format.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/* Certificates made, by year then month; by type; top customers. */
export function Summary() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState({});
  useEffect(() => { api('/api/reports/summary').then(setD, setErr); }, []);
  if (err) return <Empty title="Could not load the summary" note={err.message} />;
  if (!d) return <Loading />;
  const years = d.years.map((y) => y.year);
  const setAll = (on) => setOpen(Object.fromEntries(years.map((y) => [y, on])));
  const topMax = Math.max(...d.top_customers.map((c) => c.total), 1);
  return (
    <div className="grid-2" style={{ marginBottom: 16 }}>
      <div className="card">
        <div className="card-head"><h3>Certificates made</h3>
          <span style={{ display: 'flex', gap: 6 }}>
            <button className="btn-mini" onClick={() => setAll(true)}>Open all years</button>
            <button className="btn-mini" onClick={() => setAll(false)}>Close all</button></span></div>
        {!d.years.length ? <Empty title="No certificates yet" note="They will be counted here." /> : d.years.map((y) => (
          <div key={y.year}>
            <button className="linkish" style={{ display: 'flex', width: '100%', justifyContent: 'space-between', padding: '8px 0' }}
              aria-expanded={!!open[y.year]} onClick={() => setOpen({ ...open, [y.year]: !open[y.year] })}>
              <strong>{open[y.year] ? '▾' : '▸'} {y.year}</strong><span className="mono">{y.total}</span></button>
            {open[y.year] && y.months.map((m) => (
              <div key={m.month} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0 3px 22px' }}>
                <span>{MONTHS[m.month - 1]}</span><span className="mono">{m.total}</span></div>
            ))}
          </div>
        ))}
      </div>
      <div style={{ display: 'grid', gap: 16, alignContent: 'start' }}>
        {d.billing && (
          <div className="card"><div className="card-head"><h3>Billing</h3><span className="count">{d.billing.invoices} invoice{d.billing.invoices === 1 ? '' : 's'}</span></div>
            <dl className="notes-list">
              <dt>Billed</dt><dd>Rs. {Number(d.billing.billed).toFixed(2)}</dd>
              <dt>Collected</dt><dd>Rs. {Number(d.billing.collected).toFixed(2)}</dd>
              <dt>Outstanding</dt><dd><strong>Rs. {Number(d.billing.outstanding).toFixed(2)}</strong></dd>
              {d.billing.by_mode.map((m) => (<span key={m.mode} style={{ display: 'contents' }}><dt>· {m.mode}</dt><dd>Rs. {Number(m.total).toFixed(2)}</dd></span>))}
            </dl>
          </div>
        )}
        <div className="card"><div className="card-head"><h3>By type</h3></div>
          {d.types.map((x) => (
            <div key={x.report_type} style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
              <span>{TYPE_LABEL[x.report_type] || x.report_type}</span><span className="mono">{x.total}</span></div>
          ))}
        </div>
        <div className="card"><div className="card-head"><h3>Top customers</h3></div>
          {d.top_customers.map((c) => (
            <div key={c.id} style={{ padding: '4px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span>{c.name}</span><span className="mono">{c.total}</span></div>
              <div style={{ height: 4, borderRadius: 2, background: 'currentColor', opacity: 0.25, width: `${Math.round((c.total / topMax) * 100)}%` }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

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
    <>
    <Summary />
    <div className="card">
      <div className="card-head"><h3>Custom report</h3></div>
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
    </>
  );
}
