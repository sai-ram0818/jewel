import { useState } from 'react';
import { api } from '../../lib/api.js';
import { useToast } from '../../components/Toasts.jsx';

const SHAPES = ['round', 'oval', 'pear', 'marquise', 'heart', 'emerald', 'princess', 'radiant', 'cushion', 'asscher', 'baguette', 'trilliant'];

export default function Estimator() {
  const toast = useToast();
  const [v, setV] = useState({ shape: 'round', length_mm: '', width_mm: '', depth_mm: '', girdle_mm: '', correction_pct: '' });
  const [r, setR] = useState(null);
  const f = (k) => (e) => setV({ ...v, [k]: e.target.value });
  async function go() {
    try { setR(await api('/api/tools/diamond-weight', v)); } catch (e) { toast(e.message, 'error'); }
  }
  return (
    <div className="card verify-wrap">
      <div className="card-head"><h3>Estimate</h3></div>
      <div className="form-grid">
        <div><label className="f-label">Shape</label>
          <select className="f-select" value={v.shape} onChange={f('shape')}>
            {SHAPES.map((s) => <option key={s} value={s}>{s.charAt(0).toUpperCase() + s.slice(1)}</option>)}
          </select></div>
        <div><label className="f-label">{v.shape === 'round' ? 'Diameter (mm)' : 'Length (mm)'}</label><input className="f-input" inputMode="decimal" value={v.length_mm} onChange={f('length_mm')} /></div>
        <div><label className="f-label">Width (mm)</label><input className="f-input" inputMode="decimal" value={v.width_mm} onChange={f('width_mm')} /></div>
        <div><label className="f-label">Depth (mm)</label><input className="f-input" inputMode="decimal" value={v.depth_mm} onChange={f('depth_mm')} /></div>
        <div><label className="f-label">Girdle thickness (mm)</label><input className="f-input" inputMode="decimal" value={v.girdle_mm} onChange={f('girdle_mm')} /></div>
        <div><label className="f-label">Correction (%)</label><input className="f-input" inputMode="decimal" placeholder="e.g. -5 or 3" value={v.correction_pct} onChange={f('correction_pct')} /></div>
      </div>
      <p className="f-hint">For a round stone, leave width empty: the diameter is used both ways. Girdle thickness is added to the depth. Correction adjusts the final weight up or down.</p>
      <button className="btn-mini gold" style={{ marginTop: 12 }} onClick={go}>Calculate</button>
      <div style={{ marginTop: 16 }}>
        {r && (
          <div className="finish-result" style={{ margin: 0 }}>
            <h3>{r.carats_display}</h3>
            <p className="short">{r.shape} · {r.length_mm} × {r.width_mm} × {r.depth_mm} mm{r.girdle_mm ? ` + girdle ${r.girdle_mm}` : ''}{r.correction_pct ? ` · ${r.correction_pct > 0 ? '+' : ''}${r.correction_pct}%` : ''} · factor {r.factor}</p>
          </div>
        )}
      </div>
    </div>
  );
}
