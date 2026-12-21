import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { extractCode } from './Scan.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { useLab } from '../../layouts/DashboardLayout.jsx';

const FORMATS = ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'upc_a', 'itf', 'codabar'];

/* The public "verify a certificate" page, inside the dashboard: type the certificate ID or scan its QR. */
export default function VerifyTab() {
  const nav = useNavigate();
  const toast = useToast();
  const lab = useLab();
  const [id, setId] = useState('');
  const [cam, setCam] = useState(false);
  const video = useRef(null);
  const stream = useRef(null);
  const file = useRef(null);
  const canScan = typeof window !== 'undefined' && 'BarcodeDetector' in window;
  const canCamera = canScan && !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  function open(raw) {
    const c = extractCode(raw);
    if (!c) return;
    nav('/cert/' + encodeURIComponent(c));
  }
  function stopCamera() {
    if (stream.current) stream.current.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setCam(false);
  }
  useEffect(() => stopCamera, []);

  async function startCamera() {
    try { stream.current = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }); }
    catch (e) { toast('Could not open the camera. Allow camera access and try again.', 'error'); return; }
    setCam(true);
  }
  useEffect(() => {
    if (!cam || !video.current || !stream.current) return undefined;
    const v = video.current;
    v.srcObject = stream.current;
    v.play().catch(() => {});
    const det = new window.BarcodeDetector({ formats: FORMATS });
    let live = true;
    (async function tick() {
      while (live) {
        try {
          const found = v.readyState >= 2 ? await det.detect(v) : [];
          if (found.length && live) { live = false; stopCamera(); open(found[0].rawValue); return; }
        } catch (e) { /* keep trying */ }
        await new Promise((r) => setTimeout(r, 300));
      }
    }());
    return () => { live = false; };
  }, [cam]); // eslint-disable-line react-hooks/exhaustive-deps

  async function scanFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!canScan) { toast('This browser cannot read QR codes from images. Type the certificate ID instead.', 'error'); return; }
    try {
      const bmp = await createImageBitmap(f);
      const found = await new window.BarcodeDetector({ formats: FORMATS }).detect(bmp);
      if (!found.length) { toast('No QR code found in that image.', 'error'); return; }
      open(found[0].rawValue);
    } catch (err) { toast('Could not read that image.', 'error'); }
  }

  return (
    <div className="verify-tab">
      <div style={{ textAlign: 'center', margin: '16px 0 20px' }}>
        <h2 style={{ margin: 0 }}>Verify a Certificate</h2>
        <p className="f-hint" style={{ margin: '4px 0 0' }}>{(lab && lab.lab && lab.lab.name) || 'Certificate verification'}</p>
      </div>
      <div className="verify-grid">
        <div className="card">
          <div className="card-head"><h3>Verify with Certificate ID</h3></div>
          <p className="f-hint" style={{ fontSize: 14 }}>Enter the Certificate ID to check that it is a genuine certificate. We also recommend matching the weight, measurements and photograph on the certificate with the gemstone or diamond you have, to be sure the certificate belongs to that stone.</p>
          <form onSubmit={(e) => { e.preventDefault(); open(id); }}>
            <input className="f-input" aria-label="Certificate ID" placeholder="Certificate ID" value={id} onChange={(e) => setId(e.target.value)} />
            <button className="btn-mini gold" type="submit" style={{ marginTop: 14 }} disabled={!id.trim()}>Verify!</button>
          </form>
        </div>
        <div className="card">
          <div className="card-head"><h3>Verify by scanning QR</h3></div>
          <p className="f-hint" style={{ fontSize: 14 }}>Point the camera at the QR code on the certificate, or pick a photo of it.</p>
          <div className="verify-scan">
            {cam ? <video ref={video} muted playsInline style={{ width: '100%', borderRadius: 6, background: '#000' }} />
              : <svg width="56" height="56" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M10 6h4v4h-4zM10 14h1M13 14h1M10 17h4" /></svg>}
            {canCamera && <button className="btn-mini" type="button" onClick={cam ? stopCamera : startCamera}>{cam ? 'Stop camera' : 'Request camera permissions'}</button>}
            <button className="linkish" type="button" onClick={() => file.current && file.current.click()}>Scan an image file</button>
            <input ref={file} type="file" accept="image/*" hidden onChange={scanFile} />
            {!canScan && <p className="f-hint">Scanning needs Chrome or Edge. You can still type the ID.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
