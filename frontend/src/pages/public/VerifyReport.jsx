/* Public "is this report genuine?" page. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useLightPage } from './CertificatePage.jsx';

export default function VerifyReport() {
  useLightPage('lab-auth', 'Verify a certificate');
  const [code, setCode] = useState('');
  const [state, setState] = useState(null);

  async function submit(e) {
    e.preventDefault();
    setState('loading');
    try { setState({ hit: await api('/api/public/verify?code=' + encodeURIComponent(code.trim())) }); } catch (err) { setState({ miss: true }); }
  }
  const d = state && state.hit;
  return (
    <main className="auth-wrap" style={{ width: 'min(560px,100%)' }}>
      <section className="auth-card">
        <h1>Verify a certificate</h1>
        <p className="auth-sub">{d && d.lab ? d.lab.name : 'Check that a report is genuine'}</p>
        <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
          <input className="f-input" placeholder="Report number, long code or 5-letter code" required value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn-mini gold" type="submit">Check</button>
        </form>
        <div style={{ marginTop: 18, textAlign: 'left' }}>
          {state === 'loading' && 'Checking…'}
          {state && state.miss && (
            <div className="warn-box" style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }}>No report matches that code.</div>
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
    </main>
  );
}
