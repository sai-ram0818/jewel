import { useNavigate } from 'react-router-dom';
import { useDash } from '../../layouts/DashboardLayout.jsx';
import { ago, fmtCompactINR, fmtDay, fmtPhone, inr, numFmt } from '../../lib/format.js';
import { EmptyState } from '../../components/Common.jsx';
import { Kpi } from './shared.jsx';
import { StoreCustomersPanel, StoreMediaPanels } from './DashPanels.jsx';

const DOC_LABEL = { receipt: 'Receipt', invoice: 'Invoice', estimate: 'Estimate', repair: 'Repair', order: 'Order' };
const RATES = [['24K', 'Gold 24K', '#E8C46A'], ['22K', 'Gold 22K', '#D4A944'], ['18K', 'Gold 18K', '#B07D1F'], ['Silver', 'Silver', '#A8B0B8']];

function StatusPill({ d }) {
  if (d.status === 'delivered') return <span className="pill pill-green"><span className="dot" />Delivered</span>;
  const late = d.delivery_date && d.delivery_date < new Date().toISOString().slice(0, 10);
  return late
    ? <span className="pill pill-red"><span className="dot" />Overdue</span>
    : <span className="pill pill-gold"><span className="dot" />Pending</span>;
}

export default function Overview() {
  const { store: data } = useDash();
  const navigate = useNavigate();
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const heroDate = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  if (!data) {
    return (
      <>
        <div className="hero"><div className="hero-text"><p className="hero-eyebrow">{heroDate}</p><h2><span className="sk sk-line" style={{ width: '60%' }} /></h2></div></div>
        <div className="kpis"><div className="kpi sk-card" /><div className="kpi sk-card" /><div className="kpi sk-card" /><div className="kpi sk-card" /></div>
        <div className="grid grid-main">
          <div className="card"><div className="sk-card" style={{ height: 120 }} /></div>
          <div className="card"><div className="sk-card" style={{ height: 180 }} /></div>
        </div>
        <div className="card"><div className="sk-card" style={{ height: 220 }} /></div>
      </>
    );
  }

  const me = data.me;
  const s = data.stats;
  const words = me.name.split(/\s+/);
  const first = words[0] === 'Store' ? words[1] : words[0];
  const done = s.docsTotal ? (s.delivered / s.docsTotal) * 100 : 0;
  const r = data.goldRates;
  const days = s.last7;
  const max = Math.max(1, ...days.map((d) => d.docs));
  const todayKey = days[days.length - 1].day;

  return (
    <>
      <div className="hero">
        <div className="hero-text">
          <p className="hero-eyebrow">{heroDate}</p>
          <h2>{greet}, <em>{first}</em></h2>
          <p>{s.pending
            ? `${numFmt.format(s.pending)} document${s.pending === 1 ? '' : 's'} still with the store${s.overdue ? `, ${numFmt.format(s.overdue)} past the promised date` : ''}. ${numFmt.format(s.docsToday)} opened today.`
            : `Nothing pending at the counter. ${numFmt.format(s.docsToday)} document${s.docsToday === 1 ? '' : 's'} opened today.`}</p>
        </div>
        <svg className="hero-art" viewBox="0 0 200 170" aria-hidden="true">
          <g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
            <path d="M50 20H150L190 65L100 160L10 65Z" /><path d="M10 65H190" />
            <path d="M50 20L70 65L100 20L130 65L150 20" /><path d="M70 65L100 160L130 65" />
          </g>
        </svg>
      </div>

      <div className="kpis">
        <Kpi label="Pending at the counter" value={numFmt.format(s.pending)} icon="clock" em
          foot={s.overdue ? <span className="pill pill-red">{numFmt.format(s.overdue)} overdue</span> : <span className="pill pill-green">All on schedule</span>} />
        <Kpi label="Value held" value={fmtCompactINR(s.pendingValue)} icon="gem" foot="Across every pending document" />
        <Kpi label="Delivered" value={<>{numFmt.format(s.delivered)}<small> / {numFmt.format(s.docsTotal)}</small></>} icon="check"
          meter={done} warn={done < 40} foot={`${numFmt.format(s.docsToday)} document${s.docsToday === 1 ? '' : 's'} opened today`} />
        <Kpi label="Customers" value={numFmt.format(s.customers)} icon="users" em
          foot={s.newCustomersToday ? <span className="pill pill-green">+{s.newCustomersToday} today</span> : 'No new customers today'} />
      </div>

      <div className="grid grid-main">
        <div className="card">
          <div className="card-head"><h3>Gold &amp; silver rates</h3><span className="pill pill-gold">Demo rates</span></div>
          <div className="rates">
            {RATES.filter(([k]) => r[k] != null).map(([k, label, c]) => (
              <div className="rate" style={{ '--c': c }} key={k}>
                <div className="rate-k"><i />{label}</div>
                <div className="rate-v">{inr.format(r[k])}</div>
                <div className="rate-u">per gram</div>
              </div>
            ))}
          </div>
          <p className="rates-note">{r.note || 'Demo rates.'}</p>
        </div>
        <div className="card">
          <div className="card-head"><h3>Documents, last 7 days</h3><span className="muted">{numFmt.format(days.reduce((a, d) => a + d.docs, 0))} total</span></div>
          <div className="bars">
            {days.map((d, i) => {
              const h = d.docs ? Math.max(8, (d.docs / max) * 100) : 4;
              const label = new Date(d.day + 'T00:00').toLocaleDateString('en-IN', { weekday: 'short' });
              return (
                <div className={`bar ${d.day === todayKey ? 'today' : ''}`} title={`${d.docs} on ${d.day}`} key={d.day}>
                  <div className="bar-track"><div className={`bar-fill ${d.docs ? '' : 'zero'}`} style={{ height: `${h}%`, animationDelay: `${i * 60}ms` }}>{d.docs ? <span>{d.docs}</span> : null}</div></div>
                  <small>{d.day === todayKey ? 'Today' : label}</small>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="card-head"><h3>Latest documents</h3><button className="link-btn" type="button" onClick={() => navigate('/dashboard/reception')}>Open reception &rarr;</button></div>
        {data.recentDocs.length ? (
          <div className="table-wrap"><table className="table">
            <thead><tr><th>No.</th><th>Customer</th><th>Type</th><th>Status</th><th>Amount</th><th>Opened</th></tr></thead>
            <tbody>{data.recentDocs.map((d) => (
              <tr key={d.id}>
                <td className="mono">#{d.doc_no}</td>
                <td>{d.customer_name}<span className="sub">{fmtPhone(d.customer_phone) || '-'}</span></td>
                <td>{DOC_LABEL[d.doc_type] || d.doc_type}</td>
                <td><StatusPill d={d} /></td>
                <td className="mono">{inr.format(d.total_amount || 0)}</td>
                <td>{ago(d.created_at)}<span className="sub">{d.delivery_date ? 'Due ' + fmtDay(d.delivery_date) : 'No date set'}</span></td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <EmptyState title="No documents yet" text="Open the reception desk to take in the first piece." />}
      </div>
      <StoreMediaPanels />
      <StoreCustomersPanel />
    </>
  );
}
