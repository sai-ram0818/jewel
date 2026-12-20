/* /view/:certNo - just the e-copy (the certificate card) under the site's menu bar, nothing else.
   Staff "View certificate" links come here; /cert/:no stays the page a QR-code scan lands on.
   The card is a plain image, so right-click > Save image works. ?preview=1 lets staff see a draft. */
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { SiteHeader } from '../../components/PublicSite.jsx';
import { useLightPage } from './CertificatePage.jsx';

export default function ViewCertificate() {
  const { certNo } = useParams();
  const [sp] = useSearchParams();
  const preview = sp.get('preview') === '1';
  const [p, setP] = useState(null);
  const [err, setErr] = useState(null); // 'missing' | 'failed'
  useLightPage('cert-public', p ? `Certificate ${p.cert_no}` : 'Certificate');

  useEffect(() => {
    setP(null); setErr(null);
    api('/api/public/certificates/' + encodeURIComponent(certNo) + (preview ? '?preview=1' : ''))
      .then(setP, (e) => setErr(e && e.status === 404 ? 'missing' : 'failed'));
  }, [certNo, preview]);

  if (err) return <div className="card-print-msg">{err === 'missing' ? <>No certificate matches <strong>{certNo}</strong>.</> : 'Could not load this certificate. Please try again.'}</div>;
  if (!p) return <div className="card-print-msg"><span className="spin" /> Loading…</div>;
  return (
    <div className="cert-page">
      <SiteHeader lab={p.lab} certNo={p.cert_no} photoUrl={p.photo_url ? apiUrl(p.photo_url) : null} />
      <div className="cert-only-img">
        <img src={apiUrl(p.card_image_url + (preview ? '&preview=1' : ''))} alt={`Certificate ${p.cert_no}`} width="1011" height="638" decoding="async" />
      </div>
    </div>
  );
}
