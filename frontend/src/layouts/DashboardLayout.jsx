import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { api, setUnauthorizedHandler } from '../lib/api.js';
import { inr, initials } from '../lib/format.js';
import Icon from '../components/Icon.jsx';
import ThemeToggle from '../components/ThemeToggle.jsx';
import { useToast } from '../components/Toasts.jsx';
import { Empty, Loading } from '../components/Common.jsx';

const DashCtx = createContext(null);
export const useDash = () => useContext(DashCtx);
/** The lab session: { me, lab }. Only lab pages use it, after the layout has loaded it. */
export const useLab = () => useContext(DashCtx).lab;

export const TITLES = {
  overview: ['Dashboard', 'How the store looks right now'],
  inventory: ['Dashboard', 'Hallmarked gold & certified diamonds in stock'],
  lab: ['Dashboard', 'Certificates issued, in progress and due'],
  certs: ['Certificates', 'Every report the lab has issued'],
  verify: ['Certificates', 'Check a certificate number or long code'],
  customers: ['Customers', 'Every customer the store has a record for'],
  clients: ['Customers', 'Everyone who submits goods to the lab'],
  reception: ['Reception', 'Digital reception book: documents, deliveries & customers'],
  intake: ['Reception', 'Lab documents, receipts and job sheets'],
  photos: ['Upload photos', 'Shared photo library for the store'],
  'photo-inbox': ['Upload photos', 'Photos waiting to be attached to a certificate'],
  showcase: ['Upload photos', 'Ornaments shown at the counter'],
  scan: ['Scan', 'Open a certificate from its QR code'],
  estimator: ['Diamond weight estimator', 'Diamond weight from its measurements'],
  reports: ['Reports', 'Issued certificates by day, type or staff'],
  billing: ['Billing', 'Price list and invoices'],
  account: ['Account', 'Your details, password and signed-in devices'],
  administration: ['Administration', 'Users, devices, lab settings and logs'],
};

/* The whole sidebar. Pages that used to have their own menu entry now live as tabs
   inside one of these items (`tabs`: [view, tab label]). */
const NAV = [
  ['CRM', [
    { label: 'Dashboard', icon: 'overview', tabs: [['overview', 'Store'], ['lab', 'Certificate lab'], ['inventory', 'Inventory']] },
    { label: 'Certificates', icon: 'cert', count: 'certs', tabs: [['certs', 'All certificates'], ['verify', 'Verify']] },
    { label: 'Customers', icon: 'users', count: 'customers', tabs: [['customers', 'Store customers'], ['clients', 'Lab clients']] },
  ]],
  ['Front desk', [
    { label: 'Reception', icon: 'tray', count: 'reception', tabs: [['reception', 'Store reception'], ['intake', 'Lab intake']] },
    { label: 'Upload photos', icon: 'photo', tabs: [['photos', 'Photo library'], ['photo-inbox', 'Certificate photos'], ['showcase', 'Showcase']] },
    { label: 'Scan', icon: 'scan', tabs: [['scan']] },
    { label: 'Diamond weight estimator', icon: 'gemPlain', tabs: [['estimator']] },
    { label: 'Reports', icon: 'chart', tabs: [['reports']] },
    { label: 'Billing', icon: 'card', tabs: [['billing']] },
  ]],
  ['Settings', [
    { label: 'Account', icon: 'account', tabs: [['account']] },
    { label: 'Administration', icon: 'cog', tabs: [['administration']], adminOnly: true },
  ]],
];
const viewPath = (v) => (v === 'overview' ? '/dashboard' : '/dashboard/' + v);
const sectionOf = (view) => NAV.flatMap(([, items]) => items).find((it) => it.tabs.some(([v]) => v === view));
const LAB_VIEWS = ['lab', 'certs', 'intake', 'clients', 'verify', 'scan', 'estimator', 'reports', 'billing',
  'administration', 'photo-inbox', 'account'];

function NavItem({ item, active, count }) {
  return (
    <Link to={viewPath(item.tabs[0][0])} className={active ? 'active' : ''} aria-current={active ? 'page' : undefined}>
      <Icon name={item.icon} />{item.label}{item.count && <span className="nav-count">{count || ''}</span>}
    </Link>
  );
}

/* Tabs across the top of a sidebar item that groups several pages. */
function SubNav({ section, view }) {
  if (!section || section.tabs.length < 2) return null;
  return (
    <nav className="subnav" aria-label={section.label}>
      {section.tabs.map(([v, label]) => (
        <NavLink key={v} to={viewPath(v)} end className={() => (v === view ? 'active' : '')}>{label}</NavLink>
      ))}
    </nav>
  );
}

export default function DashboardLayout() {
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [store, setStore] = useState(null);
  const [lab, setLab] = useState({ loading: true, me: null, lab: null, error: null });
  const [counts, setCounts] = useState({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem('sj-nav') === 'closed'; } catch (e) { return false; }
  });
  const menuRef = useRef(null);

  const setCount = useCallback((k, v) => setCounts((c) => ({ ...c, [k]: v })), []);

  /* 401 anywhere in the dashboard -> sign-in page. */
  useEffect(() => {
    setUnauthorizedHandler(() => navigate('/', {
      replace: true,
      // read live, not the closed-over `location`, in case the user moved since this effect ran
      state: { from: window.location.pathname + window.location.search },
    }));
    return () => setUnauthorizedHandler(null);
  }, [navigate]);

  useEffect(() => { document.body.className = 'dash'; return () => { document.body.className = ''; }; }, []);

  const reloadStore = useCallback(async () => {
    try {
      const d = await api('/api/store/dashboard');
      setStore(d);
      setCounts((c) => ({
        ...c,
        reception: d.stats.pending,
        customers: d.stats.customers,
        photos: d.stats.photos,
        showcase: d.stats.showcaseLive,
      }));
      return d;
    } catch (err) {
      if (err.status !== 401) toast(err.message, 'error', { title: 'Could not load dashboard' });
      return null;
    }
  }, [toast]);

  const refreshLabCounts = useCallback(async () => {
    try {
      const d = await api('/api/dashboard', undefined, undefined, { silent401: true });
      setCounts((c) => ({ ...c, certs: d.certificates_all, clients: d.customers }));
    } catch (e) { /* best effort */ }
    try {
      const docs = await api('/api/documents?status=active&page_size=1', undefined, undefined, { silent401: true });
      setCounts((c) => ({ ...c, docs: docs.total }));
    } catch (e) { /* best effort */ }
  }, []);

  useEffect(() => {
    reloadStore();
    (async () => {
      try {
        // silent401: this bridges to a separate lab/Postgres session and can fail on its own
        // (e.g. a cold Neon connection right after a refresh) without the store session being invalid.
        // A real "you're signed out" 401 still comes from reloadStore()'s /api/store/dashboard call above.
        const me = await api('/api/me', undefined, undefined, { silent401: true });
        setLab({ loading: false, me: me.user, lab: me.lab, error: null, setMe: (u) => setLab((l) => ({ ...l, me: { ...l.me, ...u } })) });
        refreshLabCounts();
      } catch (err) {
        setLab({ loading: false, me: null, lab: null, error: err });
      }
    })();
  }, [reloadStore, refreshLabCounts]);

  /* ---- route bookkeeping ---- */
  const seg = location.pathname.replace(/^\/dashboard\/?/, '').split('/')[0] || 'overview';
  const name = TITLES[seg] ? seg : 'overview';
  const isLab = LAB_VIEWS.includes(name);
  const section = sectionOf(name);

  useEffect(() => {
    document.title = `${TITLES[name][0]} · Sairam Jewelers`;
    setSideOpen(false);
    setMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, [location.pathname, name]);

  useEffect(() => {
    try { localStorage.setItem('sj-nav', collapsed ? 'closed' : 'open'); } catch (e) { /* ignore */ }
  }, [collapsed]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') { setMenuOpen(false); setSideOpen(false); } };
    const onClick = (e) => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  }, []);

  function onMenuBtn() {
    if (window.matchMedia('(min-width: 981px)').matches) setCollapsed((c) => !c);
    else setSideOpen((o) => !o);
  }

  async function logout() {
    try { await api('/api/store/auth/logout', {}); } catch (e) { /* ignore */ }
    navigate('/', { replace: true });
  }

  const ctx = useMemo(() => ({
    store, reloadStore, lab, counts, setCount, refreshLabCounts,
  }), [store, reloadStore, lab, counts, setCount, refreshLabCounts]);

  const me = store && store.me;
  const isLabAdmin = lab.me && lab.me.role === 'admin';

  let content = <Outlet />;
  if (isLab) {
    if (lab.loading) content = <Loading />;
    else if (lab.error) content = <Empty title="Could not load this page" note={lab.error.message || 'Please try again.'} />;
  }

  return (
    <DashCtx.Provider value={ctx}>
      <div className={`app${collapsed ? ' nav-collapsed' : ''}`}>
        <aside className={`sidebar${sideOpen ? ' open' : ''}`} id="sidebar">
          <Link className="brand" to="/dashboard">
            <img src="/img/logo.svg" alt="" width="40" height="40" />
            <span><strong>Sairam</strong><em>Jewelers</em></span>
          </Link>
          <nav className="nav" aria-label="Main">
            {NAV.map(([group, items]) => (
              <div className="nav-group" key={group}>
                <p className="nav-label">{group}</p>
                {items.filter((it) => !(it.adminOnly && lab.me && !isLabAdmin)).map((it) => (
                  <NavItem key={it.label} item={it} active={it === section} count={counts[it.count]} />
                ))}
              </div>
            ))}
          </nav>
          <div className="sidebar-card">
            <p className="sc-eyebrow">Today&apos;s gold · 22K</p>
            <p className="sc-rate">{store ? inr.format(store.goldRates['22K'] || 0) : '-'}</p>
            <p className="sc-note">per gram · demo rate</p>
          </div>
        </aside>
        <div className={`scrim${sideOpen ? ' show' : ''}`} onClick={() => setSideOpen(false)} />

        <div className="main">
          <header className="topbar">
            <button className="icon-btn menu-btn" type="button" aria-label="Open menu" aria-controls="sidebar"
              aria-expanded={String(!collapsed)} onClick={onMenuBtn}>
              <Icon name="menu" />
            </button>
            <div className="topbar-title">
              <h1>{TITLES[name][0]}</h1>
              <p>{TITLES[name][1]}</p>
            </div>
            <div className="topbar-actions">
              <ThemeToggle />
              <div className="user-menu" ref={menuRef}>
                <button className="user-chip" type="button" aria-haspopup="menu" aria-expanded={String(menuOpen)}
                  onClick={(e) => { e.stopPropagation(); setMenuOpen((o) => !o); }}>
                  <span className="avatar">{me ? initials(me.name) : '·'}</span>
                  <span className="user-meta"><strong>{me ? me.name : 'Loading…'}</strong><small>{me ? 'Administrator' : ''}</small></span>
                  <Icon name="chev" className="chev" />
                </button>
                <div className="menu" role="menu" hidden={!menuOpen}>
                  <div className="menu-head">{me && <><strong>{me.name}</strong>{me.email}</>}</div>
                  {lab.me && (
                    <button type="button" role="menuitem" onClick={() => navigate('/dashboard/account')}>
                      <Icon name="account" />Account &amp; devices
                    </button>
                  )}
                  <button type="button" role="menuitem" onClick={logout}>
                    <Icon name="logout" />Sign out
                  </button>
                </div>
              </div>
            </div>
          </header>

          <main className="content">
            <SubNav section={section} view={name} />
            <section className="view active" data-panel={name} key={name}>
              {isLab ? <div className="lab-mount" data-lab={name}>{content}</div> : content}
            </section>
          </main>
        </div>
      </div>
    </DashCtx.Provider>
  );
}
