/* The public website around a certificate: header + menu, the "story" sections, footer.
   Used by the certificate page (/cert/:no) and the Verify page (/verify, also /verify-report).
   Look: white page, slate buttons, accordion menu pushing the page down, dark footer.
   Until the other pages exist every menu/footer link leads back to where the visitor already is: the
   certificate they scanned (so nobody has to type the report number again), or the Verify page. */
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import '../styles/public-site.css';
import cardStory from '../image/card-story.jpg';
import cardHA from '../image/card-hearts-arrows.jpg';
import cardVideo from '../image/card-video.jpg';
import card4C from '../image/card-4cs.jpg';

const CardPhoto = ({ src }) => <img src={src} alt="" className="ps-slide-img" />;

/* ------------------------------------------------------------------ menu */
const NAV = [
  { label: 'About', items: ['The Lab Story', 'The Timeline', 'Events Near You', 'Magazine', 'Affiliations'] },
  { label: 'Reports', items: [
    'The Grading Authority', 'The Grading Process',
    { label: 'Diamond Reports', items: ['Natural Diamond Report', 'Lab Grown Diamond Report', 'Light Performance Report', 'Identification Reports', 'Fancy Coloured Diamond Reports', 'Lab Grown Diamond Jewelry Reports', 'Hearts and Arrows Report'] },
    'Coloured Stone Reports', 'Jewelry Reports'] },
  { label: 'Services', items: ['Services', 'Diamond Screening', 'Diamond Sorting', 'Duplicate/Updated Report', 'Laserscribe', 'Registration and Recovery', 'Appraisals'] },
  { label: 'School of Gemology', items: ['Course Catalog', 'Course Schedule', 'Gemology Graduate Programs', 'eLearning', 'Verify Your Diploma', 'Account', 'Inquire Now'] },
  { label: 'For Consumers', items: [
    'Learn With Us', 'Learn With Videos', 'Natural Diamonds', 'The Appeal of Manufactured Diamonds',
    { label: 'Diamond 4Cs', items: ['Diamond 4Cs Explained', 'Carat Weight', 'Color', 'Cut', 'Clarity'] },
    { label: 'How do I Buy a Diamond?', items: ['What to look for', 'Questions to ask the seller', 'Reading a report'] }] },
  'Gemblog', 'Investor', 'Contact',
];

/* Where the placeholder links go: the scanned certificate if there is one, else the Verify page. */
const homeFor = (certNo) => (certNo ? '/cert/' + encodeURIComponent(certNo) : '/verify');

/* Clicking a menu or footer link shows a short loading screen, then opens the page. */
function PageLoader() {
  return (
    <div className="ps-loader" role="status" aria-live="polite" aria-label="Loading">
      <img src="/img/IGI_logo_transparent-logo.png" alt="" width="72" height="72" />
      <span className="ps-loader-bar" aria-hidden="true"><i /></span>
      <p>Loading…</p>
    </div>
  );
}

function usePageLoad(home) {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const go = (e) => {
    if (e) e.preventDefault();
    if (loading) return;
    setLoading(true);
    timer.current = setTimeout(() => {
      navigate(home);
      window.scrollTo(0, 0);
      setLoading(false);
    }, 900);
  };
  return [go, loading];
}

function Branch({ node, level = 0, onGo, home }) {
  const [open, setOpen] = useState(false);
  if (typeof node === 'string') return <li><Link className="ps-leaf" to={home} onClick={onGo}>{node}</Link></li>;
  return (
    <li className={open ? 'open' : ''}>
      <button type="button" className="ps-branch" aria-expanded={open} onClick={() => setOpen(!open)}>
        {node.label}<span className="ps-caret" aria-hidden="true">▾</span>
      </button>
      {open && <ul className={`ps-sub l${level + 1}`}>{node.items.map((n, i) => <Branch key={i} node={n} level={level + 1} onGo={onGo} home={home} />)}</ul>}
    </li>
  );
}

/* Wide screens: the menu runs along the top bar with drop-downs (the hamburger accordion stays for phones). */
function DropItems({ items, onGo, home }) {
  return items.map((n, i) => (typeof n === 'string'
    ? <li key={i}><Link className="ps-dd-leaf" to={home} onClick={onGo}>{n}</Link></li>
    : (
      <li key={i} className="ps-dd-group"><span className="ps-dd-head">{n.label}</span>
        <ul>{<DropItems items={n.items} onGo={onGo} home={home} />}</ul></li>
    )));
}

function DesktopNav({ home, onGo }) {
  const [openIdx, setOpenIdx] = useState(-1);
  const box = useRef(null);
  useEffect(() => {
    if (openIdx < 0) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpenIdx(-1); };
    const key = (e) => { if (e.key === 'Escape') setOpenIdx(-1); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [openIdx]);
  return (
    <nav className="ps-dnav" aria-label="Main menu" ref={box}>
      <ul>
        {NAV.map((n, i) => (typeof n === 'string'
          ? <li key={i}><Link className="ps-dn-top" to={home} onClick={onGo}>{n}</Link></li>
          : (
            <li key={i} className={openIdx === i ? 'open' : ''}>
              <button type="button" className="ps-dn-top" aria-expanded={openIdx === i} onClick={() => setOpenIdx(openIdx === i ? -1 : i)}>
                {n.label}<span className="ps-caret" aria-hidden="true">▾</span>
              </button>
              {openIdx === i && <ul className="ps-dd"><DropItems items={n.items} home={home} onGo={(e) => { setOpenIdx(-1); onGo(e); }} /></ul>}
            </li>
          )))}
      </ul>
      <Link className="ps-btn ps-verify-top" to="/verify">Verify Report</Link>
    </nav>
  );
}

export function SiteHeader({ lab, certNo, photoUrl }) {
  const home = homeFor(certNo);
  const [open, setOpen] = useState(false);
  const [load, loading] = usePageLoad(home);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  const name = (lab && (lab.short_name || lab.name)) || 'Certificate verification';
  return (
    <header className="ps-header">
      <div className="ps-bar">
        <button type="button" className={`ps-menu-btn${open ? ' open' : ''}`} aria-expanded={open} aria-controls="ps-nav" aria-label={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen(!open)}>
          <span className="ps-burger" aria-hidden="true"><i /><i /><i /></span>
        </button>
        <Link to={home} className="ps-brand" aria-label={name}>
          <img src="/img/IGI_logo_transparent-logo.png" alt="" width="34" height="34" /><b>{name}</b>
        </Link>
        <DesktopNav home={home} onGo={load} />
      </div>
      {/* An accordion that pushes the page down; several sections can stay open at once. */}
      <nav id="ps-nav" className={`ps-nav${open ? ' open' : ''}`} aria-label="Main menu" hidden={!open}>
        {photoUrl && (
          <Link className="ps-nav-piece" to={home} onClick={(e) => { setOpen(false); load(e); }}>
            <img src={photoUrl} alt="" width="56" height="56" />
            <span><b>Your report</b>{certNo ? <small>{certNo}</small> : null}</span>
          </Link>
        )}
        <ul>
          {NAV.map((n, i) => <Branch key={i} node={n} onGo={(e) => { setOpen(false); load(e); }} home={home} />)}
        </ul>
        <Link className="ps-btn ps-verify-btn" to="/verify" onClick={() => setOpen(false)}>Verify Report</Link>
      </nav>
      {loading && <PageLoader />}
    </header>
  );
}

/* ---------------------------------------------------------------- footer */
const FOOT = [
  ['Reports', ['Reports', 'Diamond Reports', 'Jewelry Reports', 'Appraisals', 'The Grading Process']],
  ['School of Gemology', ['Learn Today', 'eLearning', 'Gemology Graduate Programs', 'Webinars', 'Workshops', 'School Inquiry', 'Request Help']],
];

export function SiteFooter({ lab, certNo }) {
  const name = (lab && lab.name) || '';
  const [load, loading] = usePageLoad(homeFor(certNo));
  return (
    <footer className="ps-footer">
      <img className="ps-foot-seal" src="/img/IGI_logo_transparent-logo.png" alt="" width="84" height="84" />
      <h3 className="ps-foot-head">{name ? `Independent grading and certification by ${name}` : 'Independent grading and certification'}</h3>
      <p className="ps-foot-sub">For diamond, gemstone and jewellery professionals and enthusiasts</p>
      <div className="ps-cols">
        {FOOT.map(([h, links]) => (
          <div key={h}>
            <h4>{h}</h4>
            <ul>{links.map((l) => <li key={l}><Link to={homeFor(certNo)} onClick={load}>{l}</Link></li>)}</ul>
          </div>
        ))}
      </div>
      <p className="ps-foot-end">© {new Date().getFullYear()} {name || 'All rights reserved'}</p>
      {loading && <PageLoader />}
    </footer>
  );
}

/* ------------------------------------------------- Story of your diamond */
const Art = ({ children, label }) => (
  <svg viewBox="0 0 320 220" role="img" aria-label={label} className="ps-art">{children}</svg>
);

function Anatomy() {
  return (
    <Art label="Parts of a polished diamond">
      <g fill="none" stroke="#a98a4a" strokeWidth="2" strokeLinejoin="round">
        <path d="M95 60H225L270 105L160 200L50 105Z" />
        <path d="M50 105H270M130 60L105 105L160 200L215 105L190 60M160 60V105" />
      </g>
      <g className="ps-note" fill="#2e3236" fontSize="12">
        <text x="236" y="52">Table</text><text x="280" y="92">Crown</text>
        <text x="280" y="110">Girdle</text><text x="224" y="170">Pavilion</text><text x="170" y="214">Culet</text>
      </g>
    </Art>
  );
}
function Proportions() {
  return (
    <Art label="Cut proportions">
      <g fill="none" stroke="#a98a4a" strokeWidth="2">
        <path d="M100 70H220L250 105L160 190L70 105Z" />
        <path d="M30 70H290M30 190H290" strokeDasharray="4 4" stroke="#c9b98f" />
      </g>
      <g fill="#2e3236" fontSize="12"><text x="105" y="60">Table width</text><text x="256" y="135">Depth</text></g>
    </Art>
  );
}
function Brilliance() {
  return (
    <Art label="Light returning through the crown">
      <g fill="none" stroke="#a98a4a" strokeWidth="2"><path d="M95 90H225L255 120L160 205L65 120Z" /></g>
      <g stroke="#d18b1f" strokeWidth="2.4" fill="none" strokeLinecap="round">
        <path d="M120 20L140 90L160 150L180 90L205 20" />
        <path d="M205 20L196 34M205 20L188 24" />
      </g>
      <text x="40" y="40" fill="#2e3236" fontSize="12">Light in</text><text x="214" y="40" fill="#2e3236" fontSize="12">Light out</text>
    </Art>
  );
}

function Lightbox({ slides, index, onClose, onMove }) {
  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight') onMove(1);
      else if (e.key === 'ArrowLeft') onMove(-1);
    };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose, onMove]);
  const s = slides[index];
  return (
    <div className="ps-lightbox" role="dialog" aria-modal="true" aria-label={s.title} onClick={onClose}>
      <div className="ps-lb-inner" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="ps-lb-close" aria-label="Close" onClick={onClose}>×</button>
        <button type="button" className="ps-lb-nav prev" aria-label="Previous" onClick={() => onMove(-1)}>‹</button>
        <figure>{s.node}<figcaption><b>{s.title}</b><span>{s.text}</span></figcaption></figure>
        <button type="button" className="ps-lb-nav next" aria-label="Next" onClick={() => onMove(1)}>›</button>
        <p className="ps-lb-count">{index + 1} / {slides.length}</p>
      </div>
    </div>
  );
}

function storySlides(photoUrl) {
  return [
    ...(photoUrl ? [{ title: 'Your piece', text: 'The photograph recorded on your report.', node: <img src={photoUrl} alt="Your piece" className="ps-slide-img" /> }] : []),
    { title: 'Anatomy', text: 'A polished diamond has a table, crown, girdle, pavilion and culet.', node: <Anatomy /> },
    { title: 'Proportions', text: 'Cut is the balance of table width, crown height and depth.', node: <Proportions /> },
    { title: 'Brilliance', text: 'A well-cut stone returns the light that enters it through the crown.', node: <Brilliance /> },
  ];
}

export function Story({ photoUrl }) {
  const slides = storySlides(photoUrl);
  const [at, setAt] = useState(null);
  const move = (d) => setAt((i) => (i + d + slides.length) % slides.length);
  return (
    <section className="ps-sec" aria-labelledby="ps-story">
      <h2 id="ps-story">Story of your diamond</h2>
      <div className="ps-tiles">
        {slides.map((s, i) => (
          <button key={s.title} type="button" className="ps-tile" onClick={() => setAt(i)} aria-label={`Open: ${s.title}`}>
            <span className="ps-tile-art">{s.node}</span><span className="ps-tile-t">{s.title}</span>
          </button>
        ))}
      </div>
      {at !== null && <Lightbox slides={slides} index={at} onClose={() => setAt(null)} onMove={move} />}
    </section>
  );
}

/* --------------------------------------------------------- Hearts & Arrows */
function HAArt() {
  const arms = Array.from({ length: 8 }, (_, i) => i * 45);
  return (
    <svg viewBox="-110 -110 220 220" className="ps-ha-art" role="img" aria-label="Eight arrows seen from the crown">
      <circle r="100" fill="none" stroke="#c9b98f" strokeWidth="2" />
      {arms.map((a) => (
        <g key={a} transform={`rotate(${a})`} stroke="#a98a4a" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <path d="M0 -22V-88M-12 -76L0 -90L12 -76" />
        </g>
      ))}
      <circle r="18" fill="#f3e8cf" stroke="#a98a4a" strokeWidth="2" />
    </svg>
  );
}

/* The photo recorded on the report, shown beside the teaching art when there is one. */
const PiecePhoto = ({ url }) => (url ? <img className="ps-piece" src={url} alt="Your piece" /> : null);

function HeartsArrows({ photoUrl }) {
  return (
    <section className="ps-sec ps-split" aria-labelledby="ps-ha">
      <div className="ps-split-art"><HAArt /><PiecePhoto url={photoUrl} /></div>
      <div>
        <h2 id="ps-ha">Hearts &amp; Arrows</h2>
        <p>In a very precisely cut round brilliant, eight arrows show when the stone is viewed from the top (crown) and eight hearts when it is viewed from below (pavilion). The pattern is a sign of careful symmetry and optical precision.</p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------ Learn video */
function LearnVideo({ url }) {
  return (
    <section className="ps-sec" aria-labelledby="ps-video">
      <h2 id="ps-video">Learn with Video</h2>
      {url
        ? <div className="ps-video"><iframe title="Learn with video" src={url} allow="fullscreen; picture-in-picture" allowFullScreen loading="lazy" /></div>
        : <div className="ps-video ps-video-empty"><span aria-hidden="true">▶</span><p>Videos will appear here.</p></div>}
    </section>
  );
}

/* --------------------------------------------------------------- The 4 Cs */
const FOURC = {
  Carat: { text: 'Carat is weight. One carat is 0.2 grams, and it is divided into 100 points.', scale: ['0.25', '0.50', '1.00', '2.00', '3.00'] },
  Color: { text: 'Colour is graded by how colourless the stone is. The less colour, the higher the grade.', scale: ['D', 'E', 'F', 'G', 'H', 'I', 'J', 'K'] },
  Cut: { text: 'Cut is how well the facets are proportioned and finished, and so how well the stone handles light.', scale: ['Excellent', 'Very Good', 'Good', 'Fair', 'Poor'] },
  Clarity: { text: 'Clarity describes the small natural marks (inclusions and blemishes) seen at 10× magnification.', scale: ['IF', 'VVS', 'VS', 'SI', 'I'] },
};

/* This certificate's own values for the four Cs (empty when a value is missing). */
const fourCValues = (c) => ({
  Carat: c.total_est_weight || '',
  Color: c.color || '',
  Cut: String(c.shape_cut || '').replace(/^\(\d+\)\s*/, ''),
  Clarity: c.clarity || '',
});

function FourCs({ current, photoUrl }) {
  const [tab, setTab] = useState('Carat');
  const [zoom, setZoom] = useState(false);
  const c = FOURC[tab];
  const mine = fourCValues(current)[tab];
  return (
    <section className={`ps-sec ps-4c${zoom ? ' zoom' : ''}`} aria-labelledby="ps-4c">
      <div className="ps-4c-head">
        <h2 id="ps-4c">The 4C&apos;s</h2>
        <button type="button" className="ps-zoom" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>{zoom ? '− Smaller' : '＋ Zoom'}</button>
      </div>
      <div className="ps-tabs" role="tablist">
        {Object.keys(FOURC).map((k) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{k}</button>
        ))}
      </div>
      <PiecePhoto url={photoUrl} />
      <p className="ps-4c-text">{c.text}</p>
      <ul className="ps-scale" aria-label={`${tab} scale`}>
        {c.scale.map((s) => <li key={s} className={mine && tab !== 'Carat' && String(mine).toUpperCase().replace(/\s/g, '').includes(s.toUpperCase().replace(/\s/g, '')) ? 'mine' : ''}>{s}</li>)}
      </ul>
      {mine && <p className="ps-4c-mine">This report: <b>{mine}</b></p>}
    </section>
  );
}

/* ------------------------------------------------------------ Limitations */
function Limitations({ lab }) {
  const name = (lab && lab.name) || 'the laboratory';
  return (
    <section className="ps-limits" aria-labelledby="ps-lim">
      <h2 id="ps-lim">Important Limitations</h2>
      <p>This report is the opinion of {name} at the time of examination. It is not a guarantee, an appraisal or a warranty. Results can differ between laboratories, because grading is a matter of professional opinion, and {name} is not liable for any difference of opinion between this report and the results of another laboratory. {name}&apos;s Terms &amp; Conditions{lab && lab.terms_url ? <> (<a href={lab.terms_url}>{lab.terms_url}</a>)</> : null} apply to every person reading or relying on this report.</p>
    </section>
  );
}

/* ---------------------------------------------------------- Education cards */
function FourCArt({ values = {} }) {
  return (
    <svg viewBox="0 0 320 180" className="ps-art" role="img" aria-label="Carat, Color, Cut and Clarity">
      <g fill="none" stroke="#a98a4a" strokeWidth="2">
        {[50, 130, 210, 290].map((x) => <circle key={x} cx={x - 5} cy="80" r="30" />)}
      </g>
      <g fill="#2e3236" fontSize="30" fontWeight="600" textAnchor="middle">
        {['C', 'C', 'C', 'C'].map((c, i) => <text key={i} x={45 + i * 80} y="91">{c}</text>)}
      </g>
      <g fill="#50585d" fontSize="11" textAnchor="middle">
        {['Carat', 'Color', 'Cut', 'Clarity'].map((c, i) => <text key={c} x={45 + i * 80} y="140">{c}</text>)}
      </g>
      <g fill="#2e3236" fontSize="11" fontWeight="700" textAnchor="middle">
        {['Carat', 'Color', 'Cut', 'Clarity'].map((c, i) => values[c] ? <text key={c} x={45 + i * 80} y="158">{String(values[c]).length > 13 ? String(values[c]).slice(0, 12) + '…' : values[c]}</text> : null)}
      </g>
    </svg>
  );
}

function Dialog({ title, onClose, children }) {
  useEffect(() => {
    const k = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', k);
    return () => document.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="ps-lightbox" role="dialog" aria-modal="true" aria-label={title} onClick={onClose}>
      <div className="ps-lb-inner ps-dialog" onClick={(e) => e.stopPropagation()}>
        <button type="button" className="ps-lb-close" aria-label="Close" onClick={onClose}>×</button>
        {children}
      </div>
    </div>
  );
}

/* Four picture cards (one column on a phone). Tapping one opens its content. */
function EduCards({ lab, certificate, photoUrl }) {
  const slides = storySlides(photoUrl);
  const [openKey, setOpenKey] = useState(null);
  const [at, setAt] = useState(0);
  const cards = [
    { key: 'story', title: 'Story of your diamond', art: <CardPhoto src={cardStory} /> },
    { key: 'ha', title: 'Hearts & Arrows', art: <CardPhoto src={cardHA} /> },
    { key: 'video', title: 'Learn with Video', art: <><CardPhoto src={cardVideo} /><span className="ps-play" aria-hidden="true">▶</span></> },
    { key: '4c', title: "The 4C's", art: <CardPhoto src={card4C} /> },
  ];
  const close = () => setOpenKey(null);
  const move = (d) => setAt((i) => (i + d + slides.length) % slides.length);
  const current = cards.find((c) => c.key === openKey);
  return (
    <section className="ps-cards" aria-label="Learn more">
      {cards.map((c) => (
        <button key={c.key} type="button" className="ps-card" onClick={() => { setAt(0); setOpenKey(c.key); }} aria-label={`Open: ${c.title}`}>
          <span className={`ps-card-img${c.key === 'video' ? ' dark' : ''}`}>{c.art}<span className="ps-zoomdot" aria-hidden="true">🔍</span></span>
          <span className="ps-card-title">{c.title}</span>
        </button>
      ))}
      {openKey === 'story' && <Lightbox slides={slides} index={at} onClose={close} onMove={move} />}
      {current && openKey !== 'story' && (
        <Dialog title={current.title} onClose={close}>
          {openKey === 'ha' && <HeartsArrows photoUrl={photoUrl} />}
          {openKey === 'video' && <LearnVideo url={lab && lab.learn_video_url} />}
          {openKey === '4c' && <FourCs current={certificate || {}} photoUrl={photoUrl} />}
        </Dialog>
      )}
    </section>
  );
}

/* Large logo block above the limitations. */
function BigLogo({ lab }) {
  const name = (lab && (lab.short_name || lab.name)) || '';
  return (
    <div className="ps-biglogo">
      <img src="/img/IGI_logo_transparent-logo.png" alt="" width="150" height="150" />
      <b>{name}</b>
    </div>
  );
}

/** Everything under the PDF on the certificate page, and under the form on the Verify page. */
export default function SiteSections({ lab, certificate, photoUrl }) {
  return (
    <>
      <EduCards lab={lab} certificate={certificate} photoUrl={photoUrl} />
      {certificate && <BigLogo lab={lab} />}
      {certificate && <Limitations lab={lab} />}
    </>
  );
}
export { Limitations };
