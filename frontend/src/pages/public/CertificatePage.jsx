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

/* PDFs open inline on desktop browsers. Phones often cannot show a PDF inside a page, so there the
   buttons open the file directly and the e-copy card picture is shown instead. */
const canEmbedPdf = () => typeof navigator !== 'undefined' && navigator.pdfViewerEnabled !== false
  && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

function pdfPath(p, kind) {
  return kind === 'card' ? `/api/public/certificates/${encodeURIComponent(p.cert_no)}/card.pdf` : p.pdf_url;
}
const pdfUrl = (p, kind, preview, extra) => {
  const q = [preview && 'preview=1', extra].filter(Boolean).join('&');
  return apiUrl(pdfPath(p, kind) + (q ? '?' + q : ''));
};

/* "PDF Report" (the full certificate) and "PDF Only" (the wallet card). */
function PdfButtons({ p, kind, setKind, embed, preview }) {
  const one = (k, label, solid) => (embed
    ? <button type="button" className={`ps-btn${solid ? '' : ' ps-btn-outline'}`} aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
    : <a className={`ps-btn${solid ? '' : ' ps-btn-outline'}`} href={pdfUrl(p, k, preview)} target="_blank" rel="noopener noreferrer">{label}</a>);
  return (
    <div className="ps-actions">
      {one('report', 'PDF Report', kind === 'report')}
      <div className="ps-actions-row">
        {one('card', 'PDF Only', kind === 'card')}
        <span className="ps-help">Print &amp; Download in ••• Menu</span>
      </div>
    </div>
  );
}

/* The embedded viewer (the browser's own PDF viewer supplies the toolbar). */
function PdfViewer({ p, kind, preview }) {
  const frame = useRef(null);
  const toast = useToast();
  function print() {
    try { frame.current.contentWindow.focus(); frame.current.contentWindow.print(); }
    catch (e) { if (!window.open(pdfUrl(p, kind, preview), '_blank')) toast('Open the PDF and print it from the viewer.', 'info'); }
  }
  return (
    <section className="ps-viewer" aria-label="PDF e-copy">
      <iframe key={kind} ref={frame} className="ps-viewer-frame" title={`PDF of certificate ${p.cert_no}`}
        src={pdfUrl(p, kind, preview) + '#view=FitH&navpanes=0'} />
      <p className="ps-viewer-acts">
        <button type="button" onClick={print}>Print</button> · <a href={pdfUrl(p, kind, preview, 'download=1')} download>Download</a>
      </p>
    </section>
  );
}

/* "Tick to continue" shown once per browser session before a scanned certificate opens. */
const HUMAN_KEY = 'igi-human-ok';
const alreadyHuman = () => { try { return sessionStorage.getItem(HUMAN_KEY) === '1'; } catch (e) { return false; } };

function HumanGate({ onDone }) {
  const [state, setState] = useState('idle'); // idle -> checking -> ok
  const tick = () => {
    if (state !== 'idle') return;
    setState('checking');
    setTimeout(() => {
      setState('ok');
      try { sessionStorage.setItem(HUMAN_KEY, '1'); } catch (e) { /* private mode: just ask again next time */ }
      setTimeout(onDone, 450);
    }, 900);
  };
  return (
    <div className="cert-page ps-gate-page">
      <div className="ps-gate" role="group" aria-labelledby="ps-gate-t">
        <img src="/img/IGI_logo_transparent-logo.png" alt="" width="64" height="64" />
        <h1 id="ps-gate-t">Verify you are human</h1>
        <p>Tick the box to open the certificate.</p>
        <button type="button" className={`ps-gate-box ${state}`} role="checkbox" aria-checked={state === 'ok'} onClick={tick}>
          <span className="ps-gate-tick" aria-hidden="true">{state === 'ok' ? '✓' : ''}{state === 'checking' && <i className="ps-gate-spin" />}</span>
          <span>I am not a robot</span>
        </button>
      </div>
    </div>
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
  const [kind, setKind] = useState('card');
  const [embed] = useState(canEmbedPdf);
  // Staff opening a draft preview from the dashboard skip the check.
  const [human, setHuman] = useState(() => sp.get('preview') === '1' || alreadyHuman());
  useLightPage('cert-public', p ? `${p.description || p.cert_no} · ${p.lab.short_name || p.lab.name}` : missing ? 'Certificate not found' : 'Certificate');

  useEffect(() => {
    setP(null); setMissing(false); setFailed(false);
    const preview = sp.get('preview') === '1' ? '?preview=1' : '';
    // Only a real 404 means "not found"; a server or network error must not look like a missing certificate.
    api('/api/public/certificates/' + encodeURIComponent(certNo) + preview).then(setP, (err) => (err && err.status === 404 ? setMissing(true) : setFailed(true)));
  }, [certNo, sp]);

  if (!human) return <HumanGate onDone={() => setHuman(true)} />;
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

  const preview = sp.get('preview') === '1';
  return (
    <div className="cert-page">
      <SiteHeader lab={p.lab} certNo={p.cert_no} photoUrl={p.photo_url ? apiUrl(p.photo_url) : null} />
      <main className="ps-cert">
        {/* Scanning any QR code (card, certificate PDF, full report) lands here. */}
        <div className="ps-status">
          {p.status === 'finished'
            ? <span className="cp-genuine">✓ Genuine report{p.issued_on ? ` · issued ${p.issued_on}` : ''}</span>
            : <span className="cp-genuine draft">Draft preview · not issued yet</span>}
          {p.lab.member_badge && (
            <span className="cp-member">
              {p.lab.member_badge.url && <img src={apiUrl(p.lab.member_badge.url)} alt="" />}
              {p.lab.member_badge.text}
            </span>
          )}
        </div>

        {embed
          ? <PdfViewer p={p} kind={kind} preview={preview} />
          : (
            <section className="cp-ecopy" aria-label={`E-copy of certificate card ${p.cert_no}`}>
              {/* A real <img>, so long-press ▸ Save image works on a phone. */}
              <img className="cp-card-img" src={apiUrl(p.card_image_url + (preview ? '&preview=1' : ''))}
                alt={`Certificate ${p.cert_no}: ${p.description || ''}`} width="1011" height="638" decoding="async" />
            </section>
          )}

        {(p.can_edit || p.can_delete) && (
          <div className="cp-ecopy-acts">
            {p.can_edit && <Link className="btn btn-ghost" to={'/dashboard/certs/finish/' + p.id}>Edit</Link>}
            {p.can_edit && <a className="btn btn-ghost" href="#" onClick={whatsapp}>Send on WhatsApp</a>}
            {p.can_delete && <a className="btn btn-ghost" href="#" onClick={remove}>Delete</a>}
          </div>
        )}

        {/* The same facts as plain text, for anyone who finds the PDF small on a phone. */}
        <details className="cp-card cp-details">
          <summary>Read the details as text</summary>
          <div className="body">
            {p.photo_url && <img className="ps-piece ps-piece-lg" src={apiUrl(p.photo_url)} alt="Your piece" />}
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
      </main>
      <SiteFooter lab={p.lab} certNo={p.cert_no} />
    </div>
  );
}
