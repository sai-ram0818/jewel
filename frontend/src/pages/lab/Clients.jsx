/* Lab customers: list, New customer modal, edit sheet with membership. */
import { useCallback, useEffect, useState, useId } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../../lib/api.js';
import { ModalFrame, useModal } from '../../components/Modal.jsx';
import { useToast } from '../../components/Toasts.jsx';
import { Empty, Loading, Pager } from '../../components/Common.jsx';
import { useDash, useLab } from '../../layouts/DashboardLayout.jsx';

function NewCustomer({ prefillPhone, close, onCreated }) {
  const uid = useId();
  const toast = useToast();
  const { refreshLabCounts } = useDash();
  const [phone, setPhone] = useState(prefillPhone || '');
  const [name, setName] = useState('');
  const [contact, setContact] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr('');
    try {
      const res = await api('/api/customers', { phone, name, contact_person: contact });
      close();
      toast('Customer Created.', 'success');
      refreshLabCounts();
      if (onCreated) onCreated(res.customer);
    } catch (e) {
      setBusy(false);
      if (e.status === 409 && e.data && e.data.details) setErr(`That phone already belongs to ${e.data.details.customer.name}.`);
      else setErr(e.message);
    }
  }
  return (
    <ModalFrame title="New customer" sub="Phone is the primary key — it must be a 10-digit Indian mobile." onClose={close}
      foot={<><button className="btn-mini" onClick={close}>Cancel</button><button className="btn-mini gold" disabled={busy} onClick={save}>Create customer</button></>}>
      <div className="form-grid">
        <div><label className="f-label" htmlFor={`${uid}-1`}>Phone</label>
          <input id={`${uid}-1`} className="f-input" aria-label="Phone" inputMode="tel" placeholder="9XXXXXXXXX" autoFocus={!prefillPhone} value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div><label className="f-label" htmlFor={`${uid}-2`}>Name / organisation</label>
          <input id={`${uid}-2`} className="f-input" autoFocus={!!prefillPhone} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="full"><label className="f-label" htmlFor={`${uid}-3`}>Contact person</label>
          <input id={`${uid}-3`} className="f-input" value={contact} onChange={(e) => setContact(e.target.value)} /></div>
      </div>
      <p className="f-hint" style={{ color: 'var(--danger)' }}>{err}</p>
    </ModalFrame>
  );
}

function EditCustomer({ id, close, onSaved }) {
  const uid = useId();
  const toast = useToast();
  const modal = useModal();
  const { me } = useLab();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [f, setF] = useState(null);
  const [years, setYears] = useState(1);
  const [until, setUntil] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api('/api/customers/' + id).then((d) => {
      const c = d.customer;
      setData(d);
      setUntil(c.is_member ? c.membership_until_display : null);
      setF({ name: c.name || '', phone: c.phone || '', address: c.address || '', gst: c.gst || '', default_report_format: c.default_report_format || '' });
    }, setError);
  }, [id]);

  if (error) return <ModalFrame title="Customer" onClose={close}><Empty title="Could not load" note={error.message} /></ModalFrame>;
  if (!data) return <ModalFrame title="Customer" onClose={close}><Loading /></ModalFrame>;
  const c = data.customer;
  const inp = (k) => (e) => setF({ ...f, [k]: e.target.value });

  async function save() {
    setBusy(true);
    try {
      await api('/api/customers/' + c.id, f, 'PATCH');
      toast('Customer saved.', 'success');
      close();
      if (onSaved) onSaved();
    } catch (e) { setBusy(false); toast(e.message, 'error'); }
  }
  async function addMembership() {
    try {
      const res = await api('/api/customers/' + c.id + '/membership', { years: Number(years) });
      setUntil(res.customer.membership_until_display);
      toast('Membership extended.', 'success');
    } catch (e) { toast(e.message, 'error'); }
  }
  async function remove() {
    // The confirm replaces this modal; reopen on cancel.
    const ok = await modal.confirm('Delete customer?', `${c.name} will be hidden from lists. Their certificates are kept.`, 'Delete', true);
    if (!ok) { modal.open(({ close: cl }) => <EditCustomer id={id} close={cl} onSaved={onSaved} />, { size: 'wide' }); return; }
    try {
      await api('/api/customers/' + c.id, null, 'DELETE');
      toast('Customer deleted.', 'success');
      if (onSaved) onSaved();
    } catch (e) { toast(e.message, 'error'); }
  }

  return (
    <ModalFrame title={c.name} sub={`${c.code} · ${c.phone}`} onClose={close}>
      <div className="form-grid">
        <div><label className="f-label" htmlFor={`${uid}-4`}>Name / organisation</label><input id={`${uid}-4`} className="f-input" value={f.name} onChange={inp('name')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-5`}>Phone</label><input id={`${uid}-5`} className="f-input" value={f.phone} onChange={inp('phone')} /></div>
        <div className="full"><label className="f-label" htmlFor={`${uid}-6`}>Address</label><textarea id={`${uid}-6`} className="f-area" value={f.address} onChange={inp('address')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-7`}>GSTIN</label><input id={`${uid}-7`} className="f-input" value={f.gst} onChange={inp('gst')} /></div>
        <div><label className="f-label" htmlFor={`${uid}-8`}>Default report format</label>
          <select id={`${uid}-8`} className="f-select" value={f.default_report_format} onChange={inp('default_report_format')}>
            <option value="">Latest one used (automatic)</option><option value="CC">CC</option><option value="A4">A4</option>
          </select>
          <p className="f-hint">New certificates of this customer start with this format.</p></div>
      </div>
      <div className="card" style={{ marginTop: 18, padding: 16 }}>
        <div className="card-head" style={{ marginBottom: 10 }}><h3 style={{ fontSize: 14 }}>Membership</h3>
          <span className={`pill ${until ? 'pill-green' : ''}`}>{until ? 'Member until ' + until : 'Not a member!'}</span></div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <div><label className="f-label" htmlFor={`${uid}-9`}>Duration (in years)</label>
            <input id={`${uid}-9`} className="f-input" type="number" min="1" max="25" style={{ width: 120 }} value={years} onChange={(e) => setYears(e.target.value)} /></div>
          <button className="btn-mini" onClick={addMembership}>Add</button>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 18, flexWrap: 'wrap' }}>
        <Link className="btn-mini" to={'/dashboard/certs?customer=' + c.id} onClick={close}>View certificates ({data.certificates})</Link>
        <span style={{ flex: 1 }} />
        {me.role === 'admin' && <button className="btn-mini danger" onClick={remove}>Delete customer</button>}
        <button className="btn-mini gold" disabled={busy} onClick={save}>Save changes</button>
      </div>
    </ModalFrame>
  );
}

/** Hooks shared with Intake. */
export function useCustomerModals() {
  const modal = useModal();
  return {
    newCustomer: (prefillPhone, onCreated) => modal.open(({ close }) => <NewCustomer prefillPhone={prefillPhone} close={close} onCreated={onCreated} />),
    editCustomer: (id, onSaved) => modal.open(({ close }) => <EditCustomer id={id} close={close} onSaved={onSaved} />, { size: 'wide' }),
  };
}

export default function Clients() {
  const { newCustomer, editCustomer } = useCustomerModals();
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => { const t = setTimeout(() => { setQ(qInput); setPage(1); }, 260); return () => clearTimeout(t); }, [qInput]);
  const load = useCallback(async () => {
    try { setData(await api('/api/customers' + qs({ q, page, page_size: 50 }))); setError(null); } catch (e) { setError(e); }
  }, [q, page]);
  useEffect(() => { load(); }, [load]);

  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;
  return (
    <>
      <div className="page-head"><h2>Customers</h2>
        <span className="count">{data ? `${data.total} customer${data.total === 1 ? '' : 's'}` : '…'}</span>
        <span className="spacer" />
        <div className="page-actions"><button className="btn-mini gold" onClick={() => newCustomer('', load)}>+ New customer</button></div>
      </div>
      <div className="filters">
        <input className="f-input grow" aria-label="Find a customer" placeholder="Find by name, phone or code" value={qInput} onChange={(e) => setQInput(e.target.value)} />
      </div>
      <div className="card" style={{ paddingTop: 14 }}>
        {error ? <Empty title="Could not load customers" note={error.message} />
          : !data ? <Loading />
          : !data.items.length ? <Empty title="No customers found" note="Add the first one with + New customer." />
          : (
            <>
              <div className="table-scroll"><table className="table">
                <thead><tr><th>Customer ID</th><th>Code</th><th>Phone</th><th>Name</th><th>Branch</th><th>Membership</th><th className="actions">Actions</th></tr></thead>
                <tbody>{data.items.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.id}</td>
                    <td className="mono-code">{c.code || '—'}</td>
                    <td className="mono">{c.phone}</td>
                    <td><strong>{c.name}</strong>{c.contact_person && <span className="sub">{c.contact_person}</span>}</td>
                    <td className="mono">{c.branch}</td>
                    <td>{c.is_member ? <span className="pill pill-green">Until {c.membership_until_display}</span> : <span className="pill">Not a member</span>}</td>
                    <td className="actions"><Link className="linkish" to={'/dashboard/certs?customer=' + c.id}>Certificates</Link> · <button className="linkish" onClick={() => editCustomer(c.id, load)}>Edit</button></td>
                  </tr>
                ))}</tbody>
              </table></div>
              <Pager page={data.page} pages={pages} onPage={setPage} />
            </>
          )}
      </div>
    </>
  );
}
