import { useState } from 'react';
import { useDash } from '../../layouts/DashboardLayout.jsx';
import { inr } from '../../lib/format.js';
import { Loading } from '../../components/Common.jsx';

/* Product illustrations by category (the old ART map). */
const ART = {
  Necklaces: { a1: '#1c6b5c', a2: '#0b2620', svg: <><path d="M18 20c0 30 14 48 32 48s32-18 32-48"/><path d="M26 22c2 24 12 38 24 38s22-14 24-38"/><circle cx="50" cy="74" r="7"/><path d="M50 81v6"/><circle cx="36" cy="58" r="2.5"/><circle cx="64" cy="58" r="2.5"/><circle cx="27" cy="44" r="2.5"/><circle cx="73" cy="44" r="2.5"/></> },
  Rings: { a1: '#6b3a5c', a2: '#22101d', svg: <><circle cx="50" cy="62" r="24"/><circle cx="50" cy="62" r="18"/><path d="M40 30h20l6 8-16 14-16-14z"/><path d="M34 38h32M44 30l-4 8 10 14 10-14-4-8"/></> },
  Earrings: { a1: '#7a5a1c', a2: '#2a1d08', svg: <><path d="M34 14a6 6 0 1 1 0 12"/><path d="M34 26v8"/><path d="M20 52a14 14 0 0 1 28 0z"/><path d="M20 52l3 10M27 52l1 12M34 52v13M41 52l-1 12M48 52l-3 10"/><path d="M66 14a6 6 0 1 1 0 12"/><path d="M66 26v8"/><path d="M52 52a14 14 0 0 1 28 0z"/><path d="M52 52l3 10M59 52l1 12M66 52v13M73 52l-1 12M80 52l-3 10"/><circle cx="34" cy="40" r="4"/><circle cx="66" cy="40" r="4"/></> },
  Bangles: { a1: '#1c3f6b', a2: '#0a1526', svg: <><ellipse cx="42" cy="50" rx="26" ry="26"/><ellipse cx="42" cy="50" rx="20" ry="20"/><ellipse cx="60" cy="50" rx="26" ry="26"/><ellipse cx="60" cy="50" rx="20" ry="20"/><circle cx="42" cy="24" r="2"/><circle cx="60" cy="76" r="2"/></> },
};

export default function Inventory() {
  const { store: data } = useDash();
  const [cat, setCat] = useState('All');
  if (!data) return <Loading />;
  const cats = ['All', ...new Set(data.products.map((p) => p.category))];
  const list = data.products.filter((p) => cat === 'All' || p.category === cat);
  return (
    <>
      <div className="toolbar">
        <div className="chips" role="tablist" aria-label="Filter by category">
          {cats.map((c) => (
            <button key={c} className="chip" role="tab" type="button" aria-selected={String(c === cat)} onClick={() => setCat(c)}>{c}</button>
          ))}
        </div>
      </div>
      <div className="products">
        {list.map((p, i) => {
          const art = ART[p.category] || ART.Necklaces;
          const low = p.stock <= 2;
          return (
            <article className="product" style={{ animationDelay: `${i * 40}ms` }} key={p.id}>
              <div className="p-art" style={{ '--a1': art.a1, '--a2': art.a2 }}>
                <svg viewBox="0 0 100 100">{art.svg}</svg>
                {p.tag && <span className="p-tag">{p.tag}</span>}<span className="p-purity">{p.purity}</span>
              </div>
              <div className="p-body">
                <div className="p-cat">{p.category}</div>
                <h4 className="p-name">{p.name}</h4>
                <div className="p-meta"><span className="p-price">{inr.format(p.price)}</span><span className="p-weight">{p.weight_g} g</span></div>
                <div className={`p-stock ${low ? 'low' : ''}`}><i />{low ? `Only ${p.stock} left` : `${p.stock} in stock`}</div>
              </div>
            </article>
          );
        })}
      </div>
    </>
  );
}
