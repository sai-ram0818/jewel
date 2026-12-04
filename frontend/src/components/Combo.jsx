/* Text input with a filtering dropdown (the old LAB.combo). Controlled. */
import { useState } from 'react';

export default function Combo({ values, value, onChange, className = 'f-input', wrapClass = '', ...rest }) {
  const [open, setOpen] = useState(false);
  const q = String(value || '').trim().toLowerCase();
  const hits = (values || []).filter((v) => !q || String(v).toLowerCase().includes(q)).slice(0, 40);
  return (
    <div className={`combo ${wrapClass}`.trim()}>
      <input className={className} value={value ?? ''} autoComplete="off" {...rest}
        onFocus={() => setOpen(true)}
        onChange={(e) => { onChange(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 120)} />
      <div className="combo-pop" hidden={!open || !hits.length}>
        {hits.map((v) => (
          <button type="button" key={v} onMouseDown={(e) => { e.preventDefault(); onChange(String(v)); setOpen(false); }}>{v}</button>
        ))}
      </div>
    </div>
  );
}
