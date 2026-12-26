export const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const numFmt = new Intl.NumberFormat('en-IN');

export const fmtCompactINR = (v) => {
  if (v >= 1e7) return '₹' + (v / 1e7).toFixed(2) + ' Cr';
  if (v >= 1e5) return '₹' + (v / 1e5).toFixed(2) + ' L';
  return inr.format(v || 0);
};
export const fmtPhone = (p) => (/^\+91\d{10}$/.test(p || '') ? `+91 ${p.slice(3, 8)} ${p.slice(8)}` : p || '');
export const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '-');
export const fmtDay = (d) => (d ? new Date(d + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '-');
export const fmtDateTimeShort = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '-');
export const fmtDateTimeLong = (iso) => (iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '-');

export function ago(iso, fallback = 'never') {
  if (!iso) return fallback;
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return Math.round(s / 60) + ' min ago';
  if (s < 86400) return Math.round(s / 3600) + ' h ago';
  if (s < 86400 * 7) return Math.round(s / 86400) + ' d ago';
  return fmtDate(iso);
}

export const initials = (name) => String(name || '?').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();

/* ---- lab (IST) helpers ---- */
export const money = (n) => Number(n || 0).toFixed(2);

/** Postgres numeric "50.420" -> "50.42", "110." -> "110" (shown as typed). */
export function num(v) {
  if (v === null || v === undefined || v === '') return '';
  const s = String(v).trim();
  if (/^-?\d+\.\d*$/.test(s)) return s.replace(/0+$/, '').replace(/\.$/, '') || '0';
  return s;
}

/** Gross weight: always exactly 2 decimals ("110" -> "110.00", "110.000" -> "110.00", "19.5" -> "19.50"); '' when empty. */
export function wt2(v) {
  if (v === null || v === undefined) return '';
  let t = String(v).replace(/[^\d.]/g, '');
  const i = t.indexOf('.');
  if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '');
  if (t === '' || t === '.') return '';
  if (t.startsWith('.')) t = '0' + t;
  const n = Number(t);
  if (!Number.isFinite(n)) return '';
  return (Math.round((n + Number.EPSILON) * 100) / 100).toFixed(2);
}

/** Gross weight: always exactly 3 decimals ("99.99" -> "99.990", "5" -> "5.000"); '' when empty or not a number. */
export function wt3(v) {
  if (v === null || v === undefined) return '';
  let t = String(v).replace(/[^\d.]/g, '');
  const i = t.indexOf('.');
  if (i >= 0) t = t.slice(0, i + 1) + t.slice(i + 1).replace(/\./g, '');
  if (t === '' || t === '.') return '';
  if (t.startsWith('.')) t = '0' + t;
  const [a, b = ''] = t.split('.');
  return a + '.' + b.slice(0, 3).padEnd(3, '0');
}

export function labDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: '2-digit', year: 'numeric' })
    .formatToParts(d).reduce((a, x) => { a[x.type] = x.value; return a; }, {});
  return `${p.day}-${p.month}-${p.year}`;
}
export function labDateTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso);
  const t = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
  return labDate(iso) + ', ' + t;
}
export const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

export const TYPE_LABEL = { JD: 'Jewellery', GS: 'Gem', LD: 'Diamond', RD: 'Rudraksh' };
