import { apiUrl } from '../lib/api.js';
import '../styles/report-card.css';

/* The wallet-size report card (85.6 x 54 mm). It is the certificate itself: printed for the
   customer as the physical card, and shown on screen as the e-copy. Fed either real
   certificate data (see cardData) or, with no props, the sample at /sample-card. */

const SAMPLE = {
  reportNo: '48302917',
  description: 'One Gold Pair of Earrings, weighing in total 7.31 g., containing Sixteen (16) Natural Diamonds',
  shapeCut: '(16) Round Brilliant',
  weight: '0.85 Carat',
  color: 'E - F',
  clarity: 'VVS',
  comments: 'Grading & Identification as mounting permits. Description and Weights purported by the client. Report number engraved. Style # 6',
  image: 'https://images.unsplash.com/photo-1630019852942-f89202989a59?w=400&q=80',
  code: 'SJ202612041112327ART',
};


/** "0.85" -> "0.85 Carats"; text such as "2.75 Carats" is kept as typed (same rule as the PDF). */
/* Printed card only (the QR version); the e-copy has no title. */
const TITLES = { JD: 'Jewellery Report', GS: 'Gemstone Report', LD: 'Diamond Report', RD: 'Rudraksh Report' };
const ECOPY_TITLES = { JD: 'JEWELRY REPORT', GS: 'GEMSTONE REPORT', LD: 'DIAMOND REPORT', RD: 'RUDRAKSH REPORT' };

/* Gross weight in the description with exactly 2 decimals ("110.000 g." -> "110.00 g.") and spaces around counts ("Fifty Five(155)" -> "Fifty Five (155)"). */
function fixDescription(d) {
  return String(d == null ? '' : d)
    .replace(/(weighing in total\s+)(\d+(?:\.\d+)?)(\s*g)/i, (m, a, n, g) => a + (+n).toFixed(2) + g)
    .replace(/([A-Za-z0-9])\((\d+)\)/g, '$1 ($2)')
    .replace(/\((\d+)\)(?=[A-Za-z])/g, '($1) ');
}

/* "Round Brilliant" -> "(90) Round Brilliant" from the diamond count in the description, unless it already has one. */
function shapeWithCount(shape, desc) {
  const s = String(shape == null ? '' : shape).trim();
  if (!s || /^\(\s*\d+\s*\)/.test(s)) return s;
  const m = /\((\d+)\)\s*(?:Natural\s+|Lab[\s-]*Grown\s+)?Diamonds?/i.exec(String(desc || ''));
  return m ? `(${m[1]}) ${s}` : s;
}

function caratText(v) {
  const s = String(v == null ? '' : v).trim();
  return /^\d+(\.\d+)?$/.test(s) ? `${(+s).toFixed(2)} Carats` : s;
}

/** Card fields from a certificate: the public payload, or the finish form's live values. */
export function cardData(c, extra = {}) {
  return {
    reportNo: c.cert_no,
    title: TITLES[c.report_type] || TITLES.JD,
    ecopyTitle: ECOPY_TITLES[c.report_type] || ECOPY_TITLES.JD,
    description: fixDescription(c.description),
    shapeCut: shapeWithCount(c.shape_cut, c.description),
    weight: caratText(c.total_est_weight),
    color: c.color,
    clarity: c.clarity,
    comments: c.comments,
    image: c.photo_url ? apiUrl(c.photo_url) : null,
    code: c.long_code,
    verifyUrl: c.public_url,
    termsUrl: c.lab && c.lab.terms_url,
    memberBadge: c.lab && c.lab.member_badge,
    ...extra,
  };
}

const dash = (v) => (v === undefined || v === null || String(v).trim() === '' ? '—' : v);

/* Label + text that wraps back under the label (as on the printed card). */
const Flow = ({ label, children }) => (
  <p className="rc-flow"><span className="rc-lbl">{label}</span><span className="rc-colon">: </span>{children}</p>
);

/* qr: draw the verify QR (the printed card). The e-copy and the sample card have none.
   The sample card (no data) carries no lab name either. */
export default function ReportCard({ data, logo = '/img/IGI_logo_transparent.png', brand, qr = true }) {
  const d = data || SAMPLE;
  const isSample = !data;
  brand = brand || [];
  const verifyUrl = d.verifyUrl || `${window.location.origin}/cert/${encodeURIComponent(d.reportNo)}`;
  const terms = d.termsUrl || `${window.location.host}/terms`;
  return (
    <div className={`rc-card${qr && !isSample && d.reportNo ? ' has-qr' : ''}`}>
      <div className="rc-ecopy">E-COPY</div>
      <header className="rc-head">
        <img className="rc-logo" src={logo} alt="" />
        {brand.length > 0 && <div className="rc-brand">{brand.map((l) => <span key={l}>{l}</span>)}</div>}
        {qr && !isSample && d.reportNo && <img className="rc-qr" src={apiUrl(`/api/public/certificates/${encodeURIComponent(d.reportNo)}/qr.svg`)} alt={`Scan to verify: ${verifyUrl}`} />}
        <div className="rc-type">{qr && !isSample && d.reportNo ? d.title : (d.ecopyTitle || ECOPY_TITLES.JD)}</div>
      </header>

      <div className="rc-row">
        <span className="rc-lbl">Report No.</span><span className="rc-colon">: </span><b>{dash(d.reportNo)}</b>
      </div>
      <Flow label="Description">{dash(d.description)}</Flow>

      <div className="rc-mid">
        <dl className="rc-specs">
          <dt>Shape and Cut</dt><dd>: {dash(d.shapeCut)}</dd>
          <dt>Tot. Est. Weight</dt><dd className="b">: {dash(d.weight)}</dd>
          <dt>Color</dt><dd className="b">: {dash(d.color)}</dd>
          <dt>Clarity</dt><dd className="b">: {dash(d.clarity)}</dd>
        </dl>
        {d.image ? <img className="rc-photo" src={d.image} alt="" /> : <span className="rc-photo rc-photo-empty">No photo</span>}
      </div>

      <div className="rc-comments"><Flow label="Comments">{dash(d.comments)}</Flow></div>

      <footer className="rc-foot">
        <p className="rc-notice"><b>Important notice:</b> This report is subject to {isSample ? "the issuer's" : "IGI's"} Terms and Conditions, which can be found at {terms}.<br />
          The limitations included in our <b>Terms &amp; Conditions</b> apply to every person relying on or receiving this report.</p>
        <span className="rc-foot-right">
          {d.memberBadge && (
            <span className="rc-member">
              {d.memberBadge.url && <img src={apiUrl(d.memberBadge.url)} alt="" />}
              {d.memberBadge.text && <span>{d.memberBadge.text}</span>}
            </span>
          )}
        </span>
      </footer>
    </div>
  );
}
