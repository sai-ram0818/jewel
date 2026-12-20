/* Public "Verify Your Report" page: enter a report number, see whether it is genuine. */
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import SiteSections, { SiteHeader, SiteFooter } from '../../components/PublicSite.jsx';
import { useLightPage } from './CertificatePage.jsx';

export default function VerifyReport() {
  useLightPage('cert-public', 'Verify Your Report');
  const nav = useNavigate();
  const [lab, setLab] = useState(null);
  const [code, setCode] = useState('');
  const [state, setState] = useState(null);
  useEffect(() => { api('/api/public/lab').then(setLab, () => {}); }, []);

  async function submit(e) {
    e.preventDefault();
    setState('loading');
    try { const hit = await api('/api/public/verify?code=' + encodeURIComponent(code.trim())); setState({ hit }); nav('/cert/' + encodeURIComponent(hit.cert_no)); } catch (err) { setState({ miss: true }); }
  }
  const d = state && state.hit;
  return (
    <div className="cert-page">
      <SiteHeader lab={lab} />
      <main className="ps-main">
        <section className="ps-verify" aria-labelledby="ps-verify-h">
          <h1 id="ps-verify-h">Verify Your Report</h1>
          <p className="f-hint">{lab ? lab.name : 'Check that a report is genuine'}</p>
          <form onSubmit={submit}>
            <input className="f-input" aria-label="Report number" placeholder="Enter Your Report No." required value={code} onChange={(e) => setCode(e.target.value)} />
            <button className="btn-mini gold" type="submit" disabled={state === 'loading'}>Verify</button>
          </form>
          <div style={{ marginTop: 18, textAlign: 'left' }}>
            {state === 'loading' && 'Checking…'}
            {state && state.miss && (
              <div className="warn-box" style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }}>No report matches that number.</div>
            )}
            {d && (
              <>
                <div className="warn-box" style={{ background: 'var(--success-soft)', borderColor: 'var(--success)', color: 'var(--success)' }}>Genuine report</div>
                <dl className="notes-list" style={{ marginTop: 12 }}>
                  <dt>Report no</dt><dd>{d.cert_no}</dd>
                  <dt>Description</dt><dd>{d.description || '-'}</dd>
                  <dt>Total est. wt.</dt><dd>{d.total_est_weight}</dd>
                  <dt>Issued</dt><dd>{d.issued_on || '-'}</dd>
                </dl>
                <p style={{ marginTop: 14 }}><Link className="btn-mini" to={'/cert/' + encodeURIComponent(d.cert_no)}>Open the full report</Link></p>
              </>
            )}
          </div>
        </section>
        <SiteSections lab={lab} />
      </main>
      <SiteFooter lab={lab} />
    </div>
  );
}
