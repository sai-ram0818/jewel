/* Public certificate page (was rendered server-side by certificatePage()). */
import { useEffect, useRef, useState } from 'react';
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

/* The e-copy as an embedded PDF: "PDF Only" is the wallet-size card, "PDF Report" the full certificate.
   Print goes through the embedded viewer; where a phone can't show a PDF inline, Open / Download still work. */
function PdfViewer({ p, preview }) {
  const toast = useToast();
  const frame = useRef(null);
  const [kind, setKind] = useState('card');
  const q = (extra) => [preview && 'preview=1', extra].filter(Boolean).join('&');
  const path = kind === 'card'
    ? `/api/public/certificates/${encodeURIComponent(p.cert_no)}/card.pdf`
    : p.pdf_url;
  const url = (extra) => apiUrl(path + (q(extra) ? '?' + q(extra) : ''));
  function print() {
    try { frame.current.contentWindow.focus(); frame.current.contentWindow.print(); }
    catch (e) {
      const w = window.open(url(), '_blank');
      if (!w) toast('Open the PDF and print it from the viewer.', 'info');
    }
  }
  return (
    <section className="ps-pdf" aria-label="PDF e-copy">
      <div className="ps-pdf-tabs" role="tablist" aria-label="PDF version">
        <button type="button" role="tab" aria-selected={kind === 'card'} className={kind === 'card' ? 'on' : ''} onClick={() => setKind('card')}>PDF Only</button>
        <button type="button" role="tab" aria-selected={kind === 'report'} className={kind === 'report' ? 'on' : ''} onClick={() => setKind('report')}>PDF Report</button>
      </div>
      <iframe key={kind} ref={frame} className="ps-pdf-frame" title={`PDF of certificate ${p.cert_no}`} src={url() + '#view=FitH&navpanes=0'} />
      <div className="ps-pdf-acts">
        <button type="button" className="primary" onClick={print}>Print</button>
        <a href={url('download=1')} download>Download</a>
        <a href={url()} target="_blank" rel="noopener noreferrer">Open in new tab</a>
      </div>
      <p className="ps-pdf-note">If the PDF does not show on your phone, use Open in new tab or Download.</p>
    </section>
  );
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

        <section className="cp-ecopy" aria-label={`E-copy of certificate card ${p.cert_no}`}>
          {/* A real <img>, so right-click ▸ Save image as… works (and long-press on a phone). */}
          <img className="cp-card-img" src={apiUrl(p.card_image_url + (sp.get('preview') === '1' ? '&preview=1' : ''))}
            alt={`Certificate ${p.cert_no}: ${p.description || ''}`} width="1011" height="638" decoding="async" />
        </section>

        <PdfViewer p={p} preview={sp.get('preview') === '1'} />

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
