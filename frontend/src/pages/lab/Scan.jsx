import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';

/* A QR scan types the card's web address (https://site/cert/09J...). Reduce it to the certificate number;
   plain codes (certificate no, long code, alpax, short code, document number) pass through unchanged. */
function extractCode(raw) {
  const t = String(raw || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !/^www\./i.test(t)) return t;
  try {
    const u = new URL(/^www\./i.test(t) ? 'https://' + t : t);
    const parts = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const i = parts.findIndex((p) => /^(cert|card)$/i.test(p));
    return (i >= 0 ? parts[i + 1] : parts[parts.length - 1]) || t;
  } catch (e) { return t; }
}

export default function Scan() {
  const [code, setCode] = useState('');
  const ref = useRef(null);
  const nav = useNavigate();
  const toast = useToast();
  async function submit(e) {
    e.preventDefault();
    const c = extractCode(code);
    if (!c) return;
    try {
      const hit = await api('/api/scan/' + encodeURIComponent(c));
      if (hit.kind === 'certificate') nav('/dashboard/certs/finish/' + hit.id);
      else { nav('/dashboard/intake'); toast(`Document #${hit.number} found — open it from the list.`, 'info'); }
    } catch (err) {
      toast(err.message || 'Nothing matches that code', 'error');
      ref.current.select();
    }
  }
  return (
    <div className="card verify-wrap">
      <div className="card-head"><h3>Scan or type a code</h3></div>
      <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
        <input ref={ref} className="f-input" aria-label="Scanned code" placeholder="Certificate no, long code, alpax or document number" autoFocus value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn-mini gold" type="submit">Go</button>
      </form>
      <p className="f-hint">A barcode scanner types the code and presses Enter — this box is ready for it.</p>
    </div>
  );
}
