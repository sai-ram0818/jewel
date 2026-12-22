import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';

/* A QR scan types the card's web address (https://site/cert/10K...). Reduce it to the certificate number;
   plain codes (certificate no, long code, alpax, short code, document number) pass through unchanged. */
export function extractCode(raw) {
  const t = String(raw || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(t) && !/^www\./i.test(t)) return t;
  try {
    const u = new URL(/^www\./i.test(t) ? 'https://' + t : t);
    const parts = u.pathname.split('/').filter(Boolean).map((p) => decodeURIComponent(p));
    const i = parts.findIndex((p) => /^(cert|card)$/i.test(p));
    return (i >= 0 ? parts[i + 1] : parts[parts.length - 1]) || t;
  } catch (e) { return t; }
}

export default function Scan({ embedded }) {
  const [code, setCode] = useState('');
  const ref = useRef(null);
  const nav = useNavigate();
  const toast = useToast();
  const video = useRef(null);
  const stream = useRef(null);
  const [cam, setCam] = useState(false);
  const canCamera = typeof window !== 'undefined' && 'BarcodeDetector' in window && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  function stopCamera() {
    if (stream.current) stream.current.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setCam(false);
  }
  useEffect(() => stopCamera, []); // switch the camera off when leaving the page

  async function startCamera() {
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    } catch (e) { toast('Could not open the camera. Allow camera access and try again.', 'error'); return; }
    setCam(true);
  }
  useEffect(() => {
    if (!cam || !video.current || !stream.current) return undefined;
    const v = video.current;
    v.srcObject = stream.current;
    v.play().catch(() => {});
    const det = new window.BarcodeDetector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'itf', 'codabar'] });
    let live = true;
    (async function tick() {
      while (live) {
        try {
          const found = v.readyState >= 2 ? await det.detect(v) : [];
          if (found.length && live) { live = false; stopCamera(); lookup(found[0].rawValue); return; }
        } catch (e) { /* keep trying */ }
        await new Promise((r) => setTimeout(r, 300));
      }
    }());
    return () => { live = false; };
  }, [cam]); // eslint-disable-line react-hooks/exhaustive-deps

  function submit(e) { e.preventDefault(); lookup(code); }
  async function lookup(raw) {
    const c = extractCode(raw);
    if (!c) return;
    // A scanned QR is the card's public address: open that certificate straight away, no sign-in lookup needed.
    if (c !== String(raw || '').trim() && /^[A-Za-z0-9-]+$/.test(c)) { nav('/cert/' + encodeURIComponent(c)); return; }
    try {
      const hit = await api('/api/scan/' + encodeURIComponent(c));
      if (hit.kind === 'certificate') nav('/cert/' + encodeURIComponent(hit.cert_no) + '?preview=1');
      else { nav('/dashboard/intake'); toast(`Document #${hit.number} found — open it from the list.`, 'info'); }
    } catch (err) {
      toast(err.message || 'Nothing matches that code', 'error');
      if (ref.current) ref.current.select();
    }
  }
  return (
    <div className="card verify-wrap">
      <div className="card-head"><h3>Scan or type a code</h3></div>
      <form onSubmit={submit} style={{ display: 'flex', gap: 8 }}>
        <input ref={ref} className="f-input" aria-label="Scanned code" placeholder="Certificate no, long code, alpax or document number" autoFocus={!embedded} value={code} onChange={(e) => setCode(e.target.value)} />
        <button className="btn-mini gold" type="submit">Open</button>
        {canCamera && <button className="btn-mini" type="button" onClick={cam ? stopCamera : startCamera}>{cam ? 'Stop camera' : 'Camera'}</button>}
      </form>
      {cam && <video ref={video} muted playsInline style={{ width: '100%', maxWidth: 420, marginTop: 12, borderRadius: 8, background: '#000' }} />}
      {!canCamera && <p className="f-hint">Camera scanning needs a browser with barcode detection (Chrome or Edge, over https).</p>}
      <p className="f-hint">A barcode scanner types the code and presses Enter — this box is ready for it.</p>
    </div>
  );
}
