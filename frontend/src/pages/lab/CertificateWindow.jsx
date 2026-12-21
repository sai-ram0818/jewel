/* The window that opens when a certificate is clicked in the list: what it is about, the certificate
   itself beneath, and four actions (download PDF, edit, send on WhatsApp, delete). */
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, apiUrl } from '../../lib/api.js';
import { labDateTime, num, TYPE_LABEL } from '../../lib/format.js';
import ReportCard, { cardData } from '../../components/ReportCard.jsx';
import { ModalFrame } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading, StatusPill } from '../../components/Common.jsx';
import { useDash, useLab } from '../../layouts/DashboardLayout.jsx';

export default function CertificateWindow({ id, close, onChanged }) {
  const toast = useToast();
  const nav = useNavigate();
  const { me } = useLab();
  const { refreshLabCounts } = useDash();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [sure, setSure] = useState(false);
  useEffect(() => { api(`/api/certificates/${id}/edit`).then(setData, setError); }, [id]);

  const c = data && data.certificate;
  async function whatsapp() {
    try { const r = await api(`/api/certificates/${id}/share/whatsapp`, {}); window.open(r.url, '_blank', 'noopener'); } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    try {
      await api('/api/certificates/' + id, null, 'DELETE');
      toast('Certificate deleted.', 'success');
      refreshLabCounts();
      if (onChanged) onChanged();
      close();
    } catch (e) { toast(e.message, 'error'); }
  }
  function edit() { close(); nav('/dashboard/certs/finish/' + id); }

  const foot = c && (
    <>
      {me.role === 'admin' && (sure
        ? <><span className="f-hint">Delete {c.cert_no}? It leaves the lists and its public page.</span>
          <button className="btn-mini danger" onClick={remove}>Yes, delete</button>
          <button className="btn-mini" onClick={() => setSure(false)}>Keep</button></>
        : <button className="btn-mini danger" onClick={() => setSure(true)}>Delete</button>)}
      <span style={{ flex: 1 }} />
      <a className="btn-mini" href={apiUrl(`/api/certificates/${id}/card.pdf?download=1`)}>Download PDF</a>
      <button className="btn-mini" onClick={whatsapp}>Send on WhatsApp</button>
      <button className="btn-mini gold" onClick={edit}>Edit</button>
    </>
  );

  return (
    <ModalFrame title={c ? c.cert_no : 'Certificate'} sub={c ? `Short code ${c.serial_no}` : undefined} foot={foot}>
      {error ? <Empty title="Could not open this certificate" note={error.message} />
        : !data ? <Loading /> : (
          <>
            <section>
              <h4 style={{ margin: '0 0 6px' }}>About this certificate</h4>
              <p>
                {TYPE_LABEL[c.report_type] || 'Certificate'} report <b>{c.cert_no}</b> was prepared for <b>{c.customer.name}</b>
                {c.description ? <>: {c.description}.</> : '. It has no description yet.'}
                {c.status === 'finished' ? ` It was finished on ${c.finished_at_display}.` : ' It is not finished yet, so it is still a draft.'}
              </p>
              <dl className="notes-list">
                <dt>Status</dt><dd><StatusPill status={c.status} /></dd>
                <dt>Customer</dt><dd>{c.customer.name} · {c.customer.phone}</dd>
                <dt>Weight</dt><dd>{c.weight_g !== null && c.weight_g !== undefined ? num(c.weight_g) + ' g' : '—'}</dd>
                <dt>Amount</dt><dd>{c.amount != null ? 'Rs. ' + Number(c.amount).toFixed(2) : 'Not set (price list applies)'}</dd>
                {c.item_code && (<><dt>Code</dt><dd className="mono">{c.item_code}</dd></>)}
                {c.shape_cut && (<><dt>Shape / cut</dt><dd>{c.shape_cut}</dd></>)}
                {c.color && (<><dt>Colour</dt><dd>{c.color}</dd></>)}
                {c.clarity && (<><dt>Clarity</dt><dd>{c.clarity}</dd></>)}
                {c.comments && (<><dt>Comments</dt><dd>{c.comments}</dd></>)}
              </dl>
            </section>
            <section style={{ marginTop: 20 }}>
              <h4 style={{ margin: '0 0 10px' }}>The certificate</h4>
              <div className="card-preview-stage">
                <ReportCard data={cardData({ ...c, photo_url: data.photo && data.photo.url, lab: { member_badge: data.member_badge } })} qr={false} />
              </div>
            </section>
          </>
        )}
    </ModalFrame>
  );
}
