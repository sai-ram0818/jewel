import '../styles/report-card.css';

/* Sample jewelry report card, laid out like a standard wallet-size grading card.
   All fields come from props so the CMS can feed real data later. */

const SAMPLE = {
  reportNo: 'SJ7317426',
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

// Dependency-free QR for the sample. Swap for the `qrcode` npm package in production.
const qrSrc = (url) => `https://api.qrserver.com/v1/create-qr-code/?size=200x200&margin=0&data=${encodeURIComponent(url)}`;

/* Label + text that wraps back under the label (as on the printed card). */
const Flow = ({ label, children }) => (
  <p className="rc-flow"><span className="rc-lbl">{label}</span><span className="rc-colon">: </span>{children}</p>
);

export default function ReportCard({ data = SAMPLE, logo = '/img/logo.svg', brand = ['SAIRAM', 'JEWELERS', 'CERTIFICATION'] }) {
  const d = { ...SAMPLE, ...data };
  const verifyUrl = `${window.location.origin}/cert/${encodeURIComponent(d.reportNo)}`;
  return (
    <div className="rc-card">
      <header className="rc-head">
        <img className="rc-logo" src={logo} alt="" />
        <div className="rc-brand">{brand.map((l) => <span key={l}>{l}</span>)}</div>
        <img className="rc-qr" src={qrSrc(verifyUrl)} alt="Scan to verify" />
        <div className="rc-type">JEWELRY REPORT</div>
      </header>

      <div className="rc-row">
        <span className="rc-lbl">Report No.</span><span className="rc-colon">: </span><b>{d.reportNo}</b>
      </div>
      <Flow label="Description">{d.description}</Flow>

      <div className="rc-mid">
        <dl className="rc-specs">
          <dt>Shape and Cut</dt><dd>: {d.shapeCut}</dd>
          <dt>Tot. Est. Weight</dt><dd className="b">: {d.weight}</dd>
          <dt>Color</dt><dd className="b">: {d.color}</dd>
          <dt>Clarity</dt><dd className="b">: {d.clarity}</dd>
        </dl>
        {d.image && <img className="rc-photo" src={d.image} alt="" />}
      </div>

      <div className="rc-comments"><Flow label="Comments">{d.comments}</Flow></div>

      {d.igiReportNo && (
        <p className="rc-igi">
          IGI Certified &middot; Report No.{' '}
          <a href={`https://www.igi.org/verify-your-report/?r=${encodeURIComponent(d.igiReportNo)}`} target="_blank" rel="noreferrer">
            {d.igiReportNo}
          </a>{' '}&middot; verify at igi.org
        </p>
      )}

      <footer className="rc-foot">
        <p>Important notice: This report is subject to Sairam Jewelers' Terms and Conditions, which can be found at {window.location.host}/terms.<br />
          The limitations included in our Terms &amp; Conditions apply to every person relying on or receiving this report.</p>
        <span>{d.code}</span>
      </footer>
    </div>
  );
}
