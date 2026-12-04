/* Pieces shared by the store screens: KPI tile, the New customer modal. */
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import Icon from '../../components/Icon.jsx';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { LoadingButton } from '../../components/Common.jsx';

/** The big KPI card of the overview (kpi() in dashboard.js). */
export function Kpi({ label, value, foot, icon, em, meter, warn }) {
  const [w, setW] = useState(0);
  useEffect(() => {
    if (meter == null) return undefined;
    const t = setTimeout(() => setW(Math.min(100, meter)), 50);
    return () => clearTimeout(t);
  }, [meter]);
  return (
    <div className="kpi">
      <div className="kpi-top"><span className="kpi-label">{label}</span><span className={`kpi-icon ${em ? 'em' : ''}`}><Icon name={icon} /></span></div>
      <div className="kpi-value">{value}</div>
      {meter != null && <div className={`meter ${warn ? 'warn' : ''}`}><span style={{ width: `${w}%` }} /></div>}
      <div className="kpi-foot">{foot}</div>
    </div>
  );
}

/** The small reception-style KPI tile. */
export function RcKpi({ label, value, icon, em }) {
  return (
    <div className="rc-kpi">
      <span className="k">{label}</span>
      <span className="v">{value}</span>
      <span className={`ic ${em ? 'em' : ''}`}><Icon name={icon} /></span>
    </div>
  );
}

function NewCustomerBody({ close, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({ name: '', phone: '', email: '', address: '', notes: '' });
  const [loading, setLoading] = useState(false);
  const [shake, setShake] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save() {
    if (!f.name.trim()) { setShake(true); setTimeout(() => setShake(false), 500); return; }
    setLoading(true);
    try {
      const r = await api('/api/reception/customers', f);
      toast(`${r.customer.name} saved`, 'success', { title: 'Customer added' });
      if (onSaved) onSaved(r.customer); else close();
    } catch (err) {
      toast(err.message, 'error', { title: 'Could not save' });
    } finally { setLoading(false); }
  }

  return (
    <ModalFrame title="New customer" sub="Add a customer to your reception book."
      foot={<>
        <button className="btn-mini ghost" type="button" onClick={close}>Cancel</button>
        <LoadingButton className="btn-mini gold" type="button" loading={loading} onClick={save}>Save customer</LoadingButton>
      </>}>
      <div className="form-grid">
        <div className="full"><label className="f-label" htmlFor="cName">Full name *</label>
          <input id="cName" className={`f-input${shake ? ' shake' : ''}`} autoFocus autoComplete="off" value={f.name} onChange={set('name')} /></div>
        <div><label className="f-label" htmlFor="cPhone">Phone</label>
          <input id="cPhone" className="f-input" type="tel" autoComplete="off" placeholder="98765 43210" value={f.phone} onChange={set('phone')} /></div>
        <div><label className="f-label" htmlFor="cEmail">Email</label>
          <input id="cEmail" className="f-input" type="email" autoComplete="off" placeholder="name@example.com" value={f.email} onChange={set('email')} /></div>
        <div className="full"><label className="f-label" htmlFor="cAddr">Address</label>
          <textarea id="cAddr" className="f-area" rows="2" value={f.address} onChange={set('address')} /></div>
        <div className="full"><label className="f-label" htmlFor="cNotes">Notes</label>
          <textarea id="cNotes" className="f-area" rows="2" placeholder="Anniversary, preferences, etc." value={f.notes} onChange={set('notes')} /></div>
      </div>
    </ModalFrame>
  );
}

/** Hook: open the store "New customer" modal. onSaved(customer) is optional. */
export function useNewStoreCustomer() {
  const modal = useModal();
  return (onSaved) => modal.open(({ close }) => (
    <NewCustomerBody close={close} onSaved={onSaved ? (c) => { close(); onSaved(c); } : null} />
  ));
}
