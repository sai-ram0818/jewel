/* /card/:certNo - the certificate card on its own, for printing the physical card
   (true 85.6 x 54 mm on paper) or showing the e-copy full screen. ?print=1 opens the
   print dialog once the photo and QR have loaded; ?preview=1 lets staff see a draft. */
import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import ReportCard, { cardData } from '../../components/ReportCard.jsx';
import { useLightPage } from './CertificatePage.jsx';

export default function CardPage() {
  const { certNo } = useParams();
  const [sp] = useSearchParams();
  const [p, setP] = useState(null);
  const [missing, setMissing] = useState(false);
  const stage = useRef(null);
  const printed = useRef(false);
  useLightPage('card-print-page', p ? `Card ${p.cert_no}` : 'Certificate card');

  useEffect(() => {
    const preview = sp.get('preview') === '1' ? '?preview=1' : '';
    api('/api/public/certificates/' + encodeURIComponent(certNo) + preview).then(setP, () => setMissing(true));
  }, [certNo, sp]);

  // Print once every image on the card (photo, QR) has finished loading.
  useEffect(() => {
    if (!p || sp.get('print') !== '1' || printed.current || !stage.current) return;
    const imgs = [...stage.current.querySelectorAll('img')];
    Promise.all(imgs.map((im) => (im.complete ? null : new Promise((r) => { im.onload = r; im.onerror = r; })))).then(() => {
      if (printed.current) return;
      printed.current = true;
      setTimeout(() => window.print(), 150);
    });
  }, [p, sp]);

  if (missing) {
    return <div className="card-print-msg">No certificate matches <strong>{certNo}</strong>. <Link to="/verify-report">Verify another code</Link></div>;
  }
  if (!p) return <div className="card-print-msg"><span className="spin" /> Loading…</div>;
  return (
    <div className="card-print">
      <div className="card-print-bar">
        <span>Card {p.cert_no}{p.status !== 'finished' && ' · draft'}</span>
        <button className="btn-mini gold" type="button" onClick={() => window.print()}>Print card</button>
      </div>
      <div ref={stage}><ReportCard data={cardData(p)} /></div>
      <p className="card-print-hint">Prints at wallet size (85.6 × 54 mm). In the print dialog choose your card printer, or 100% scale on plain paper and cut along the edge.</p>
    </div>
  );
}
