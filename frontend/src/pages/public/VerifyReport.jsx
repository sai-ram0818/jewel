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
      <main>
        <section className="ps-hero"><h1>Verify Your Report</h1></section>
        <section className="ps-formwrap" aria-label="Verify a report">
          <div className="ps-verify-card">
            <form onSubmit={submit}>
              <label htmlFor="ps-reportno">Report Number</label>
              <input id="ps-reportno" className="ps-input" placeholder="Enter Your Report No." required autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} />
              <button className="ps-btn" type="submit" disabled={state === 'loading'}>Verify</button>
            </form>
            <div className="ps-verify-out" aria-live="polite">
              {state === 'loading' && 'Checking…'}
              {state && state.miss && <div className="ps-note bad">No report matches that number.</div>}
              {d && (
                <>
                  <div className="ps-note good">Genuine report</div>
                  <dl className="ps-facts">
                    <dt>Report no</dt><dd>{d.cert_no}</dd>
                    <dt>Description</dt><dd>{d.description || '-'}</dd>
                    <dt>Total est. wt.</dt><dd>{d.total_est_weight}</dd>
                    <dt>Issued</dt><dd>{d.issued_on || '-'}</dd>
                  </dl>
                  <Link className="ps-btn ps-btn-outline" to={'/cert/' + encodeURIComponent(d.cert_no)}>Open the full report</Link>
                </>
              )}
            </div>
          </div>
        </section>
        <SiteSections lab={lab} />
      </main>
      <SiteFooter lab={lab} />
    </div>
  );
}
