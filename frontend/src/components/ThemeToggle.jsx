import { useEffect } from 'react';
import Icon from './Icon.jsx';

const root = document.documentElement;

function setTheme(t) {
  root.setAttribute('data-theme', t);
  try { localStorage.setItem('sj-theme', t); } catch (e) { /* ignore */ }
  document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
    b.setAttribute('aria-pressed', String(t === 'dark'));
    b.setAttribute('aria-label', t === 'dark' ? 'Switch to light mode' : 'Switch to dark mode');
  });
}

function toggleTheme(ev) {
  const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (!document.startViewTransition || reduce) { setTheme(next); return; }
  const x = ev && ev.clientX ? ev.clientX : innerWidth - 40;
  const y = ev && ev.clientY ? ev.clientY : 40;
  const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const vt = document.startViewTransition(() => setTheme(next));
  vt.ready.then(() => {
    root.animate(
      { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
      { duration: 600, easing: 'cubic-bezier(.2,.8,.2,1)', pseudoElement: '::view-transition-new(root)' },
    );
  }).catch(() => {});
}

export default function ThemeToggle({ floating }) {
  useEffect(() => { setTheme(root.getAttribute('data-theme') || 'dark'); }, []);
  return (
    <button className={`theme-toggle${floating ? ' floating' : ''}`} type="button" data-theme-toggle
      aria-label="Toggle dark mode" onClick={toggleTheme}>
      <Icon name="sun" className="sun" />
      <Icon name="moon" className="moon" />
    </button>
  );
}
