'use strict';
/* Everything is stored in UTC; everything shown to a human is IST (Asia/Kolkata). */

const IST_OFFSET_MIN = 330; // +05:30, no DST

/** A Date shifted so its UTC getters read as IST wall-clock values. */
const toIstParts = (d = new Date()) => {
  const shifted = new Date(d.getTime() + IST_OFFSET_MIN * 60_000);
  return {
    y: shifted.getUTCFullYear(),
    m: shifted.getUTCMonth() + 1,
    d: shifted.getUTCDate(),
    hh: shifted.getUTCHours(),
    mm: shifted.getUTCMinutes(),
    ss: shifted.getUTCSeconds(),
  };
};

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** "YYYY-MM-DD" for the IST calendar day of `d`. */
const istDateKey = (d = new Date()) => {
  const p = toIstParts(d);
  return `${p.y}-${pad(p.m)}-${pad(p.d)}`;
};

/** "DD-MM-YYYY" */
const formatDate = (d) => {
  if (!d) return '';
  const p = toIstParts(new Date(d));
  return `${pad(p.d)}-${pad(p.m)}-${p.y}`;
};

/** "DD-MM-YYYY, HH:mm" (24h) */
const formatDateTime = (d) => {
  if (!d) return '';
  const p = toIstParts(new Date(d));
  return `${pad(p.d)}-${pad(p.m)}-${p.y}, ${pad(p.hh)}:${pad(p.mm)}`;
};

/** Build a UTC Date from an IST wall-clock date + time. */
function istToUtc(dateStr, timeStr, endOfDay = false) {
  if (!dateStr) return null;
  let y; let m; let d;
  let s = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) { [y, m, d] = s.split('-').map(Number); }
  else if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) { [d, m, y] = s.split('/').map(Number); }
  else if (/^\d{2}-\d{2}-\d{4}$/.test(s)) { [d, m, y] = s.split('-').map(Number); }
  else return null;

  let hh = endOfDay ? 23 : 0;
  let mi = endOfDay ? 59 : 0;
  let ss = endOfDay ? 59 : 0;
  const t = String(timeStr || '').trim();
  if (t) {
    const ampm = t.match(/^(\d{1,2}):(\d{2})\s*([AaPp])[Mm]?$/);
    const h24 = t.match(/^(\d{1,2}):(\d{2})$/);
    if (ampm) {
      hh = Number(ampm[1]) % 12;
      mi = Number(ampm[2]);
      if (/[Pp]/.test(ampm[3])) hh += 12;
      ss = endOfDay ? 59 : 0;
    } else if (h24) {
      hh = Number(h24[1]); mi = Number(h24[2]); ss = endOfDay ? 59 : 0;
    }
  }
  return new Date(Date.UTC(y, m - 1, d, hh, mi, ss) - IST_OFFSET_MIN * 60_000);
}

/** Start (UTC instant) of the IST day/week/month/year containing `ref`. */
function istRangeStart(kind, ref = new Date()) {
  const p = toIstParts(ref);
  if (kind === 'day') return istToUtc(`${p.y}-${pad(p.m)}-${pad(p.d)}`);
  if (kind === 'month') return istToUtc(`${p.y}-${pad(p.m)}-01`);
  if (kind === 'year') return istToUtc(`${p.y}-01-01`);
  if (kind === 'week') {
    const dayStart = istToUtc(`${p.y}-${pad(p.m)}-${pad(p.d)}`);
    const shifted = new Date(ref.getTime() + IST_OFFSET_MIN * 60_000);
    const dow = (shifted.getUTCDay() + 6) % 7; // Monday = 0
    return new Date(dayStart.getTime() - dow * 86_400_000);
  }
  throw new Error(`unknown range ${kind}`);
}

module.exports = { IST_OFFSET_MIN, toIstParts, istDateKey, formatDate, formatDateTime, istToUtc, istRangeStart, pad };
