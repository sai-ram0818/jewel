/* Public certificate page (was rendered server-side by certificatePage()). */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import SiteSections, { SiteHeader, SiteFooter } from '../../components/PublicSite.jsx';

/** The old page was always light; force it while mounted. */
export function useLightPage(bodyClass, title) {
  useEffect(() => {
    const root = document.documentElement;
    const prev = root.getAttribute('data-theme');
    root.setAttribute('data-theme', 'light');
    if (bodyClass) document.body.className = bodyClass;
    return () => {
      if (prev) root.setAttribute('data-theme', prev);
      document.body.className = '';
    };
  }, [bodyClass]);
  useEffect(() => { if (title) document.title = title; }, [title]);
}

function Row({ label, value }) {
  if (!value) return null;
  return <div className="row"><dt>{label}</dt><dd>{value}</dd></div>;
}

export default function CertificatePage() {
  const { certNo } = useParams();
  const [sp] = useSearchParams();
  const nav = useNavigate();
  const modal = useModal();
  const toast = useToast();
  const [p, setP] = useState(null);
  const [missing, setMissing] = useState(false);
  const [failed, setFailed] = useState(false);
  useLightPage('cert-public', p ? `${p.description || p.cert_no} · ${p.lab.short_name || p.lab.name}` : missing ? 'Certificate not found' : 'Certificate');

  useEffect(() => {
    setP(null); setMissing(false); setFailed(false);
    const preview = sp.get('preview') === '1' ? '?preview=1' : '';
    // Only a real 404 means "not found"; a server or network error must not look like a missing certificate.
    api('/api/public/certificates/' + encodeURIComponent(certNo) + preview).then(setP, (err) => (err && err.status === 404 ? setMissing(true) : setFailed(true)));
  }, [certNo, sp]);

  if (missing) {
    return (
      <div className="cert-page cert-missing">
        <h1>Certificate not found</h1>
        <p>No report matches <strong>{certNo}</strong>.</p>
        <p><Link to="/verify-report">Verify another code</Link></p>
      </div>
    );
  }
  if (failed) {
    return (
      <div className="cert-page cert-missing">
        <h1>Could not load this certificate</h1>
        <p>The server had a problem. The certificate <strong>{certNo}</strong> may still be valid. Please try again in a moment.</p>
        <p><button className="btn-mini" onClick={() => window.location.reload()}>Try again</button></p>
      </div>
    );
  }
  if (!p) return <div className="cert-page"><div className="lab-loading"><span className="spin" /> Loading…</div></div>;

  async function whatsapp(e) {
    e.preventDefault();
    try { const r = await api(`/api/certificates/${p.id}/share/whatsapp`, {}); window.open(r.url, '_blank'); } catch (err) { toast(err.message, 'error'); }
  }
  async function remove(e) {
    e.preventDefault();
    if (!(await modal.confirm('Delete this certificate?', 'It disappears from public pages.', 'Delete', true))) return;
    try { await api('/api/certificates/' + p.id, null, 'DELETE'); nav('/dashboard/certs'); } catch (err) { toast(err.message, 'error'); }
  }

  const preview = sp.get('preview') === '1' ? '&preview=1' : '';
  return (
    <div className="cert-page">
      <SiteHeader lab={p.lab} />
      <div className="wrap">
        {/* Scanning any QR code (card, certificate PDF, full report) lands here: the e-copy of the card. */}
        <div className="lab cp-head">
          <h1>{p.lab.name}</h1>
          {p.status === 'finished'
            ? <span className="cp-genuine">✓ Genuine report{p.issued_on ? ` · issued ${p.issued_on}` : ''}</span>
            : <span className="cp-genuine draft">Draft preview · not issued yet</span>}
          {p.lab.member_badge && (
            <p className="cp-member">
              {p.lab.member_badge.url && <img src={apiUrl(p.lab.member_badge.url)} alt="" />}
              {p.lab.member_badge.text}
            </p>
          )}
        </div>

        {/* "PDF Report": the full certificate PDF. "PDF Only": just the wallet card. Print and download
            from the browser's PDF viewer menu. */}
        <div className="ps-pdf-bar">
          <a className="primary" href={apiUrl(p.pdf_url)} target="_blank" rel="noopener">PDF Report</a>
          <a href={apiUrl(`/api/public/certificates/${encodeURIComponent(p.cert_no)}/card.pdf?${preview.slice(1)}`)} target="_blank" rel="noopener">PDF Only</a>
        </div>

        <section className="cp-ecopy" aria-label={`E-copy of certificate card ${p.cert_no}`}>
          {/* A real <img>, so right-click ▸ Save image as… works (and long-press on a phone). */}
          <img className="cp-card-img" src={apiUrl(p.card_image_url + (sp.get('preview') === '1' ? '&preview=1' : ''))}
            alt={`Certificate ${p.cert_no}: ${p.description || ''}`} width="1011" height="638" decoding="async" />
        </section>

        <div className="cp-ecopy-acts">
          {p.can_edit && <Link className="btn btn-ghost" to={'/dashboard/certs/finish/' + p.id}>Edit</Link>}
          {p.can_edit && <a className="btn btn-ghost" href="#" onClick={whatsapp}>Send on WhatsApp</a>}
          {p.can_delete && <a className="btn btn-ghost" href="#" onClick={remove}>Delete</a>}
        </div>

        {/* The same facts as plain text, for anyone who finds the card small on a phone. */}
        <details className="cp-card cp-details">
          <summary>Read the details as text</summary>
          <div className="body">
            <h2 className="title">{p.description || '—'}</h2>
            <dl>
              <Row label="Report No" value={p.cert_no} />
              <Row label="Shape and Cut" value={p.shape_cut} />
              <div className="row weight"><dt>Total Est. Wt.</dt><dd>{p.total_est_weight}</dd></div>
              <Row label="Color" value={p.color} />
              <Row label="Clarity" value={p.clarity} />
              <Row label="Comments" value={p.comments} />
              <Row label="Issued on" value={p.issued_on} />
              <Row label="Verification code" value={p.long_code} />
            </dl>
          </div>
        </details>
        <SiteSections lab={p.lab} certificate={p} photoUrl={p.photo_url ? apiUrl(p.photo_url) : null} />
      </div>
      <SiteFooter lab={p.lab} />
    </div>
  );
}
