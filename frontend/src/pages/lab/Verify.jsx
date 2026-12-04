import { useState } from 'react';
import { api, apiUrl } from '../../lib/api.js';
import { Loading } from '../../components/Common.jsx';
import { CertTabs } from './Certificates.jsx';

export default function Verify() {
  const [code, setCode] = useState('');
  const [state, setState] = useState(null); // null | 'loading' | {hit} | {miss}

  async function submit(e) {
    e.preventDefault();
    const c = code.trim();
    setState('loading');
    try { setState({ hit: await api('/api/public/verify?code=' + encodeURIComponent(c)) }); } catch (err) { setState({ miss: c }); }
  }
  const r = state && state.hit;
  return (
    <>
      <CertTabs active="verify" />
      <div className="card verify-wrap">
        <div className="card-head"><h3>Verify a certificate</h3></div>
        <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
          <input className="f-input" aria-label="Certificate code" placeholder="80J003262612, IGI2V…ART or FAJQF" autoComplete="off" required value={code} onChange={(e) => setCode(e.target.value)} />
          <button className="btn-mini gold" type="submit">Verify</button>
        </form>
        <div className="verify-result">
          {state === 'loading' && <Loading label="Checking…" />}
          {r && (
            <div className="hit">
              {r.photo_url && <img src={apiUrl(r.photo_url)} alt="" />}
              <div>
                <span className="pill pill-green"><i className="dot" />Genuine certificate</span>
                <h3 style={{ margin: '10px 0 6px', fontFamily: 'var(--font-display)', fontSize: 20 }}>{r.description || ''}</h3>
                <dl className="notes-list">
                  <dt>Report no</dt><dd className="mono-code">{r.cert_no}</dd>
                  <dt>Shape &amp; cut</dt><dd>{r.shape_cut || '—'}</dd>
                  <dt>Total est. wt.</dt><dd>{r.total_est_weight}</dd>
                  <dt>Colour</dt><dd>{r.color || '—'}</dd>
                  <dt>Clarity</dt><dd>{r.clarity || '—'}</dd>
                  <dt>Issued</dt><dd>{r.issued_on || '—'}</dd>
                </dl>
                <p style={{ marginTop: 12 }}><a className="btn-mini" href={'/cert/' + encodeURIComponent(r.cert_no)} target="_blank" rel="noopener noreferrer">Open public page</a></p>
              </div>
            </div>
          )}
          {state && state.miss !== undefined && (
            <div className="warn-box" style={{ background: 'var(--danger-soft)', borderColor: 'var(--danger)', color: 'var(--danger)' }}>
              No certificate matches <strong>{state.miss}</strong>.
            </div>
          )}
        </div>
      </div>
    </>
  );
}
