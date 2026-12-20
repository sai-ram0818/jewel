/* /view/:certNo - just the certificate, nothing else: the full report PDF filling the window.
   Staff "View certificate" links come here; /cert/:no stays the page a QR-code scan lands on.
   ?preview=1 lets staff see a draft. Phones that cannot show a PDF inline open the file directly. */
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { useLightPage } from './CertificatePage.jsx';

const canEmbedPdf = () => typeof navigator !== 'undefined' && navigator.pdfViewerEnabled !== false
  && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');

export default function ViewCertificate() {
  const { certNo } = useParams();
  const [sp] = useSearchParams();
  const preview = sp.get('preview') === '1';
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null); // 'missing' | 'failed'
  useLightPage('cert-only-page', p ? `Certificate ${p.cert_no}` : 'Certificate');

  useEffect(() => {
    setP(null); setErr(null);
    api('/api/public/certificates/' + encodeURIComponent(certNo) + (preview ? '?preview=1' : ''))
      .then(setP, (e) => setErr(e && e.status === 404 ? 'missing' : 'failed'));
  }, [certNo, preview]);

  const src = p ? apiUrl(p.pdf_url + (preview ? (p.pdf_url.includes('?') ? '&' : '?') + 'preview=1' : '')) : null;
  const embed = canEmbedPdf();

  // No inline PDF viewer here: go straight to the file.
  useEffect(() => { if (src && !embed) window.location.replace(src); }, [src, embed]);

  if (err) return <div className="card-print-msg">{err === 'missing' ? <>No certificate matches <strong>{certNo}</strong>.</> : 'Could not load this certificate. Please try again.'}</div>;
  if (!p || !embed) return <div className="card-print-msg"><span className="spin" /> Loading…</div>;
  return <iframe className="cert-only-frame" title={`Certificate ${p.cert_no}`} src={src + '#view=FitH&navpanes=0'} />;
}
