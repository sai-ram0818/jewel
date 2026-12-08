import { apiUrl } from '../lib/api.js';
import '../styles/report-card.css';

/* The wallet-size report card (85.6 x 54 mm). It is the certificate itself: printed for the
   customer as the physical card, and shown on screen as the e-copy. Fed either real
   certificate data (see cardData) or, with no props, the sample at /sample-card. */

const SAMPLE = {
  reportNo: 'SJ7317426',
  title: 'JEWELRY REPORT',
  description: 'One Gold Pair of Earrings, weighing in total 7.31 g., containing Sixteen (16) Natural Diamonds',
  shapeCut: '(16) Round Brilliant',
  weight: '0.85 Carat',
  color: 'E - F',
  clarity: 'VVS',
  comments: 'Grading & Identification as mounting permits. Description and Weights purported by the client. Report number engraved. Style # 6',
  image: 'https://images.unsplash.com/photo-1630019852942-f89202989a59?w=400&q=80',
  code: 'SJ-01-2026-001',
  igiReportNo: '71J7317426', // only set for pieces IGI actually graded; leave empty otherwise
};

const TITLES = { JD: 'JEWELRY REPORT', GS: 'GEMSTONE REPORT', LD: 'DIAMOND REPORT', RD: 'RUDRAKSH REPORT' };

/** "0.85" -> "0.85 Carats"; text such as "2.75 Carats" is kept as typed (same rule as the PDF). */
function caratText(v) {
  const s = String(v == null ? '' : v).trim();
  return /^\d+(\.\d+)?$/.test(s) ? `${s} Carats` : s;
}

/** Card fields from a certificate: the public payload, or the finish form's live values. */
export function cardData(c, extra = {}) {
  return {
    reportNo: c.cert_no,
    title: c.report_title || TITLES[c.report_type] || TITLES.JD,
    description: c.description,
    shapeCut: c.shape_cut,
    weight: caratText(c.total_est_weight),
    color: c.color,
    clarity: c.clarity,
    comments: c.comments,
    image: c.photo_url ? apiUrl(c.photo_url) : null,
    code: c.long_code,
    verifyUrl: c.public_url,
    termsUrl: c.lab && c.lab.terms_url,
    igiReportNo: '',
    ...extra,
  };
}

const dash = (v) => (v === undefined || v === null || String(v).trim() === '' ? '—' : v);

/* Label + text that wraps back under the label (as on the printed card). */
const Flow = ({ label, children }) => (
  <p className="rc-flow"><span className="rc-lbl">{label}</span><span className="rc-colon">: </span>{children}</p>
);

export default function ReportCard({ data, logo = '/img/logo.svg', brand = ['SAIRAM', 'JEWELERS', 'CERTIFICATION'] }) {
  const d = data || SAMPLE;
  const verifyUrl = d.verifyUrl || `${window.location.origin}/cert/${encodeURIComponent(d.reportNo)}`;
  const terms = d.termsUrl || `${window.location.host}/terms`;
  return (
    <div className="rc-card">
      <header className="rc-head">
        <img className="rc-logo" src={logo} alt="" />
        <div className="rc-brand">{brand.map((l) => <span key={l}>{l}</span>)}</div>
        {d.reportNo && <img className="rc-qr" src={apiUrl(`/api/public/certificates/${encodeURIComponent(d.reportNo)}/qr.svg`)} alt={`Scan to verify: ${verifyUrl}`} />}
        <div className="rc-type">{d.title || TITLES.JD}</div>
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

      {d.igiReportNo && (
        <p className="rc-igi">
          IGI Certified &middot; Report No.{' '}
          <a href={`https://www.igi.org/verify-your-report/?r=${encodeURIComponent(d.igiReportNo)}`} target="_blank" rel="noreferrer">
            {d.igiReportNo}
          </a>{' '}&middot; verify at igi.org
        </p>
      )}

      <footer className="rc-foot">
        <p>Important notice: This report is subject to Sairam Jewelers' Terms and Conditions, which can be found at {terms}.<br />
          The limitations included in our Terms &amp; Conditions apply to every person relying on or receiving this report.</p>
        <span>{d.code}</span>
      </footer>
    </div>
  );
}
