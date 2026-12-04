/* Showcase CMS: the ornaments customers see — create, edit, feature, retire. */
import { useCallback, useEffect, useState } from 'react';
import { api, apiUrl } from '../../lib/api.js';
import { inr } from '../../lib/format.js';
import Icon from '../../components/Icon.jsx';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { LoadingButton } from '../../components/Common.jsx';
import { useDash } from '../../layouts/DashboardLayout.jsx';

const CATEGORIES = ['Ring', 'Necklace', 'Earrings', 'Bangles', 'Bracelet', 'Pendant', 'Mangal Sutra', 'Chain', 'Nose Pin', 'Anklet', 'Waist Belt', 'Coin / Bar'];
const OCCASIONS = ['Everyday', 'Bridal', 'Festive', 'Office', 'Engagement', 'Anniversary', 'Gifting', 'Temple'];
const GENDERS = ['Women', 'Men', 'Unisex', 'Kids'];
const METALS = ['Yellow Gold', 'White Gold', 'Rose Gold', 'Platinum', 'Silver'];
const PURITIES = ['24K', '22K', '18K', '14K', '950 Pt', '925 Silver'];
const STONES = ['None', 'Natural Diamond', 'Lab-grown Diamond', 'Uncut / Polki', 'Ruby', 'Emerald', 'Sapphire', 'Pearl', 'Kundan', 'Cubic Zirconia'];
const STATUSES = [['active', 'Live'], ['draft', 'Draft'], ['sold', 'Sold'], ['archived', 'Archived']];
const STATUS_LABEL = Object.fromEntries(STATUSES);
const CHIPS = [['', 'All'], ...STATUSES];

function payloadOf(o) {
  return {
    name: o.name, sku: o.sku, category: o.category, collection: o.collection, occasion: o.occasion,
    gender: o.gender, metal: o.metal, purity: o.purity, weight_g: o.weight_g, stone_type: o.stone_type,
    stone_weight_ct: o.stone_weight_ct, certification: o.certification, price_inr: o.price_inr,
    making_charges_pct: o.making_charges_pct, stock: o.stock, description: o.description, care: o.care,
    tags: o.tags, status: o.status, featured: o.featured, sort_order: o.sort_order,
    hero_image_id: o.hero_image_id, image_ids: (o.images || []).map((i) => i.id),
  };
}

function Select({ id, list, value, blank, onChange }) {
  return (
    <select id={id} className="f-select" value={value || ''} onChange={(e) => onChange(e.target.value)}>
      {blank && <option value="">{blank}</option>}
      {list.map((v) => <option key={v} value={v}>{v}</option>)}
      {value && !list.includes(value) && <option value={value}>{value}</option>}
    </select>
  );
}

function OrnamentForm({ existing, library, close, onSaved }) {
  const toast = useToast();
  const isEdit = !!existing;
  const o = existing || {};
  const v = (x, d = '') => (x === null || x === undefined ? d : x);
  const [f, setF] = useState({
    name: v(o.name), sku: v(o.sku), category: v(o.category), collection: v(o.collection), occasion: v(o.occasion),
    gender: v(o.gender), tags: (o.tags || []).join(', '), metal: v(o.metal), purity: v(o.purity), weight_g: v(o.weight_g),
    stone_type: v(o.stone_type), stone_weight_ct: v(o.stone_weight_ct), certification: v(o.certification),
    price_inr: v(o.price_inr), making_charges_pct: v(o.making_charges_pct), stock: v(o.stock, 1),
    status: o.status || 'active', sort_order: v(o.sort_order, 0), featured: !!o.featured,
    description: v(o.description), care: v(o.care),
  });
  const [imageIds, setImageIds] = useState((o.images || []).map((i) => i.id));
  const [heroId, setHeroId] = useState(o.hero_image_id || ((o.images || [])[0] || {}).id || null);
  const [loading, setLoading] = useState(false);
  const [shake, setShake] = useState(false);
  const set = (k) => (val) => setF((s) => ({ ...s, [k]: val }));
  const inp = (k) => (e) => set(k)(e.target.value);

  function pick(id, heroClick) {
    if (heroClick) { setHeroId(id); return; }
    if (imageIds.includes(id)) {
      const rest = imageIds.filter((x) => x !== id);
      setImageIds(rest);
      if (heroId === id) setHeroId(rest[0] || null);
    } else {
      setImageIds([...imageIds, id]);
      if (!heroId) setHeroId(id);
    }
  }

  async function save() {
    const name = f.name.trim();
    if (!name) { setShake(true); setTimeout(() => setShake(false), 500); return; }
    setLoading(true);
    try {
      const body = { ...f, name, image_ids: imageIds, hero_image_id: heroId };
      if (isEdit) await api('/api/showcase/' + o.id, body, 'PUT');
      else await api('/api/showcase', body);
      toast(`${name} ${isEdit ? 'updated' : 'added'}`, 'success', { title: 'Showcase updated' });
      onSaved();
    } catch (err) { toast(err.message, 'error', { title: 'Could not save' }); } finally { setLoading(false); }
  }

  return (
    <ModalFrame title={isEdit ? 'Edit ornament' : 'Add ornament'}
      sub={isEdit ? <>Updating <strong>{o.name}</strong></> : 'Everything a customer needs to fall in love with the piece.'}
      foot={<>
        <button className="btn-mini ghost" type="button" onClick={close}>Cancel</button>
        <LoadingButton className="btn-mini gold" type="button" loading={loading} onClick={save}>{isEdit ? 'Save changes' : 'Add to showcase'}</LoadingButton>
      </>}>
      <section className="f-section">
        <div className="f-section-head"><h4>1. The piece</h4><p>What it is and where it belongs in your catalogue.</p></div>
        <div className="form-grid">
          <div className="full"><label className="f-label" htmlFor="sName">Name *</label>
            <input id="sName" className={`f-input${shake ? ' shake' : ''}`} autoFocus value={f.name} onChange={inp('name')} placeholder="e.g. Lotus Diamond Pendant" autoComplete="off" /></div>
          <div><label className="f-label" htmlFor="sSku">SKU / design code</label>
            <input id="sSku" className="f-input" value={f.sku} onChange={inp('sku')} placeholder="SJ-PD-0142" autoComplete="off" /></div>
          <div><label className="f-label" htmlFor="sCat">Category</label>
            <Select id="sCat" list={CATEGORIES} value={f.category} blank="Select…" onChange={set('category')} /></div>
          <div><label className="f-label" htmlFor="sColl">Collection</label>
            <input id="sColl" className="f-input" value={f.collection} onChange={inp('collection')} placeholder="e.g. Nakshatra Bridal" autoComplete="off" /></div>
          <div><label className="f-label" htmlFor="sOcc">Occasion</label>
            <Select id="sOcc" list={OCCASIONS} value={f.occasion} blank="Any occasion" onChange={set('occasion')} /></div>
          <div><label className="f-label" htmlFor="sGender">Worn by</label>
            <Select id="sGender" list={GENDERS} value={f.gender} blank="Unspecified" onChange={set('gender')} /></div>
          <div><label className="f-label" htmlFor="sTags">Tags</label>
            <input id="sTags" className="f-input" value={f.tags} onChange={inp('tags')} placeholder="lightweight, daily wear" autoComplete="off" /></div>
        </div>
      </section>

      <section className="f-section">
        <div className="f-section-head"><h4>2. Metal &amp; stones</h4><p>The specifications printed on the tag and certificate.</p></div>
        <div className="form-grid">
          <div><label className="f-label" htmlFor="sMetal">Metal</label><Select id="sMetal" list={METALS} value={f.metal} blank="Select…" onChange={set('metal')} /></div>
          <div><label className="f-label" htmlFor="sPurity">Purity</label><Select id="sPurity" list={PURITIES} value={f.purity} blank="Select…" onChange={set('purity')} /></div>
          <div><label className="f-label" htmlFor="sWeight">Gross weight (g)</label>
            <input id="sWeight" className="f-input" type="number" min="0" step="0.001" placeholder="0.000" value={f.weight_g} onChange={inp('weight_g')} /></div>
          <div><label className="f-label" htmlFor="sStone">Stone type</label><Select id="sStone" list={STONES} value={f.stone_type} blank="Select…" onChange={set('stone_type')} /></div>
          <div><label className="f-label" htmlFor="sStoneCt">Stone weight (ct)</label>
            <input id="sStoneCt" className="f-input" type="number" min="0" step="0.001" placeholder="0.000" value={f.stone_weight_ct} onChange={inp('stone_weight_ct')} /></div>
          <div><label className="f-label" htmlFor="sCert">Certification</label>
            <input id="sCert" className="f-input" value={f.certification} onChange={inp('certification')} placeholder="IGI / GIA / BIS hallmark no." autoComplete="off" /></div>
        </div>
      </section>

      <section className="f-section">
        <div className="f-section-head"><h4>3. Price &amp; stock</h4><p>Leave the price blank to show &quot;price on request&quot;.</p></div>
        <div className="form-grid">
          <div><label className="f-label" htmlFor="sPrice">Price (₹)</label>
            <input id="sPrice" className="f-input" type="number" min="0" step="1" placeholder="e.g. 84500" value={f.price_inr} onChange={inp('price_inr')} /></div>
          <div><label className="f-label" htmlFor="sMaking">Making charges (%)</label>
            <input id="sMaking" className="f-input" type="number" min="0" step="0.1" placeholder="e.g. 12" value={f.making_charges_pct} onChange={inp('making_charges_pct')} /></div>
          <div><label className="f-label" htmlFor="sStock">Pieces in stock</label>
            <input id="sStock" className="f-input" type="number" min="0" step="1" value={f.stock} onChange={inp('stock')} /></div>
          <div><label className="f-label" htmlFor="sStatus">Status</label>
            <select id="sStatus" className="f-select" value={f.status} onChange={inp('status')}>
              {STATUSES.map(([val, l]) => <option key={val} value={val}>{l}</option>)}
            </select></div>
          <div><label className="f-label" htmlFor="sSort">Sort order</label>
            <input id="sSort" className="f-input" type="number" step="1" value={f.sort_order} onChange={inp('sort_order')} /></div>
          <div><label className="f-label" htmlFor="sFeat">Featured</label>
            <label className="sc-check"><input id="sFeat" type="checkbox" checked={f.featured} onChange={(e) => set('featured')(e.target.checked)} /> Show near the top of the collection</label></div>
        </div>
      </section>

      <section className="f-section">
        <div className="f-section-head"><h4>4. Story &amp; care</h4><p>What the customer reads on the product page.</p></div>
        <div className="form-grid">
          <div className="full"><label className="f-label" htmlFor="sDesc">Description</label>
            <textarea id="sDesc" className="f-area" rows="3" placeholder="A hand-set lotus motif in 18K white gold…" value={f.description} onChange={inp('description')} /></div>
          <div className="full"><label className="f-label" htmlFor="sCare">Care instructions</label>
            <textarea id="sCare" className="f-area" rows="2" placeholder="Store separately, avoid perfume contact…" value={f.care} onChange={inp('care')} /></div>
        </div>
      </section>

      <section className="f-section">
        <div className="f-section-head"><h4>5. Photos</h4><p>Pick from the photo library. Click the star on a photo to make it the cover.</p></div>
        <div className="sc-picker">
          {library.map((u) => {
            const on = imageIds.includes(u.id);
            return (
              <button type="button" key={u.id} className={`sc-pick${on ? ' on' : ''}${heroId === u.id ? ' hero' : ''}`} title={u.caption || u.filename}
                onClick={(e) => pick(u.id, !!e.target.dataset.hero)}>
                <img src={apiUrl(u.url)} alt="" loading="lazy" />
                {on && <span className="sc-pick-hero" data-hero="1" title="Make cover photo">★</span>}
              </button>
            );
          })}
        </div>
        {!library.length && <p className="f-hint">No photos in the library yet — upload some from the <strong>Upload photos</strong> page first.</p>}
      </section>
    </ModalFrame>
  );
}

export default function Showcase() {
  const toast = useToast();
  const modal = useModal();
  const { setCount } = useDash();
  const [data, setData] = useState(null);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [qInput, setQInput] = useState('');

  const load = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ scope: status || 'all', q: q || '' }).toString();
      const r = await api('/api/showcase?' + qs);
      setData(r);
      if (r.stats) setCount('showcase', r.stats.active);
    } catch (err) { toast(err.message, 'error', { title: 'Could not load showcase' }); }
  }, [status, q, toast, setCount]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setTimeout(() => setQ(qInput), 200); return () => clearTimeout(t); }, [qInput]);

  async function openForm(existing) {
    let library = [];
    try { library = (await api('/api/uploads')).uploads; } catch (e) { /* no library */ }
    modal.open(({ close }) => (
      <OrnamentForm existing={existing} library={library} close={close} onSaved={() => { close(); load(); }} />
    ), { size: 'wide extra-wide' });
  }

  async function toggleFeature(o) {
    try {
      await api('/api/showcase/' + o.id, { ...payloadOf(o), featured: !o.featured }, 'PUT');
      await load();
      toast(o.featured ? 'Removed from featured' : 'Marked as featured', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not update' }); }
  }

  async function remove(o) {
    if (!(await modal.confirm(`Delete "${o.name}" from the showcase?`, 'This cannot be undone.', 'Delete', true))) return;
    try {
      await api('/api/showcase/' + o.id, null, 'DELETE');
      await load();
      toast('Ornament deleted', 'success');
    } catch (err) { toast(err.message, 'error', { title: 'Could not delete' }); }
  }

  const s = data && data.stats;
  const items = data ? data.ornaments : [];

  return (
    <>
      <header className="rc-hero sc-hero">
        <div className="rc-hero-text">
          <p className="rc-eyebrow">Content management</p>
          <h2>Curate the ornaments your customers see</h2>
          <p className="rc-hero-sub">Add a piece once with its metal, stones, certification and price, then publish, feature or retire it any time.</p>
        </div>
        <div className="rc-hero-actions">
          <button className="btn-mini gold large" type="button" onClick={() => openForm(null)}><Icon name="plus" />Add ornament</button>
          <button className="btn-mini large" type="button" onClick={load}><Icon name="refresh" />Refresh</button>
        </div>
      </header>
      <div className="rc-kpis">
        {s && [['Ornaments', s.total, 'box'], ['Live', s.active, 'eye'], ['Drafts', s.draft, 'pen'], ['Featured', s.featured, 'star']].map(([k, val, ic], i) => (
          <div className="rc-kpi" key={k}>
            <span className="k">{k}</span>
            <span className={`ic${i % 2 ? ' em' : ''}`}><Icon name={ic} /></span>
            <span className="v">{val}</span>
          </div>
        ))}
      </div>
      <div className="card ph-card">
        <div className="rc-filters">
          <div className="search rc-search">
            <Icon name="search" />
            <input type="search" placeholder="Search name, SKU or collection…" aria-label="Search ornaments" value={qInput} onChange={(e) => setQInput(e.target.value)} />
          </div>
          <div className="rc-type-chips" role="tablist" aria-label="Filter by status">
            {CHIPS.map(([val, l]) => (
              <button key={val} type="button" className="chip rc-chip" aria-selected={String(status === val)} onClick={() => setStatus(val)}>{val === 'active' ? 'Live' : l}</button>
            ))}
          </div>
        </div>
        <div className="sc-grid">
          {data && !items.length && (
            <div className="rc-empty" style={{ gridColumn: '1/-1' }}>
              <Icon name="store" />
              <strong>{q || status ? 'Nothing matches that filter' : 'Your showcase is empty'}</strong>
              <p>{q || status ? 'Try another search or status.' : 'Add your first ornament so customers have something to browse.'}</p>
            </div>
          )}
          {items.map((o) => (
            <article className="sc-card" key={o.id}>
              <div className="sc-thumb">
                {o.hero_url ? <img src={apiUrl(o.hero_url)} alt={o.name} loading="lazy" /> : <Icon name="gemFull" />}
                {o.featured && <span className="sc-star" title="Featured">★</span>}
                <span className={`badge sc-status ${o.status}`}>{STATUS_LABEL[o.status] || o.status}</span>
              </div>
              <div className="sc-body">
                <h4>{o.name}</h4>
                <p className="sc-meta">{[o.category, o.metal, o.purity].filter(Boolean).join(' · ') || 'No details yet'}</p>
                <p className="sc-price">{o.price_inr != null ? inr.format(o.price_inr) : <span className="muted">Price on request</span>}</p>
                <p className="sc-sub">{o.sku ? 'SKU ' + o.sku : ''}{o.sku && o.stock != null ? ' · ' : ''}{o.stock != null ? o.stock + ' in stock' : ''}</p>
              </div>
              <div className="sc-actions">
                <button type="button" className="row-btn edit" onClick={() => openForm(o)}><Icon name="pen" />Edit</button>
                <button type="button" className={`row-btn ${o.featured ? 'restore' : ''}`} title={o.featured ? 'Remove from featured' : 'Mark as featured'} onClick={() => toggleFeature(o)}>
                  <Icon name="star" />{o.featured ? 'Featured' : 'Feature'}
                </button>
                <button type="button" className="row-btn close" title="Delete" onClick={() => remove(o)}><Icon name="trash" /></button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </>
  );
}
