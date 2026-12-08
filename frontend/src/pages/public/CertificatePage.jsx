/* Public certificate page (was rendered server-side by certificatePage()). */
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import ReportCard, { cardData } from '../../components/ReportCard.jsx';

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
  useLightPage('cert-public', p ? `${p.description || p.cert_no} · ${p.lab.short_name || p.lab.name}` : missing ? 'Certificate not found' : 'Certificate');

  useEffect(() => {
    setP(null); setMissing(false);
    const preview = sp.get('preview') === '1' ? '?preview=1' : '';
    api('/api/public/certificates/' + encodeURIComponent(certNo) + preview).then(setP, () => setMissing(true));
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

  const labName = p.lab.short_name || p.lab.name;
  return (
    <div className="cert-page">
      <div className="wrap">
        <div className="lab">
          {p.lab.logo_url && <img src={apiUrl(p.lab.logo_url)} alt="" height="54" />}
          <h1>{p.lab.name}</h1>
          <p>{p.report_title}</p>
          <span className="badge">Report {p.cert_no}</span>
        </div>
        <section className="cp-ecopy" aria-label="Certificate card, e-copy">
          <ReportCard data={cardData(p)} />
          <div className="cp-ecopy-acts">
            <span className="cp-ecopy-tag">E-copy</span>
            <Link className="btn btn-ghost" to={'/card/' + encodeURIComponent(p.cert_no) + (p.status === 'finished' ? '' : '?preview=1')}>Open card</Link>
            <a className="btn btn-ghost" href={apiUrl(p.pdf_url) + '?download=1'}>Download PDF</a>
          </div>
        </section>
        <div className="cp-card">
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
            </dl>
          </div>
          <aside className="side">
            {p.photo_url ? <img src={apiUrl(p.photo_url)} alt={p.description || p.cert_no} /> : <div className="missing">Image missing</div>}
            <a className="btn btn-primary" href={apiUrl(p.pdf_url) + '?download=1'}>Download PDF</a>
            {p.can_edit && <Link className="btn btn-ghost" to={'/dashboard/certs/finish/' + p.id}>Edit</Link>}
            {p.can_edit && <a className="btn btn-ghost" href="#" onClick={whatsapp}>Send on WhatsApp</a>}
            {p.can_delete && <a className="btn btn-ghost" href="#" onClick={remove}>Delete</a>}
            <div className="codes">{p.long_code}</div>
          </aside>
        </div>
        <footer>
          Important notice: this report is subject to {labName}&apos;s Terms and Conditions
          {p.lab.terms_url && <> found at <a href={p.lab.terms_url}>{p.lab.terms_url}</a></>}.
          {' '}It is not a valuation or an appraisal.
        </footer>
      </div>
    </div>
  );
}
