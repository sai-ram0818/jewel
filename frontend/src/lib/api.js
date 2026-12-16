/* Fetch wrapper. Same behaviour as the old SJ.api: JSON in, JSON out,
   throws Error(data.error) with .status and .data on a non-2xx response. */
export const API = import.meta.env.VITE_API_BASE || '';

/** Prefix a server path (/api/..., /uploads/..., /lab-uploads/...) with the API base. */
export function apiUrl(path) {
  if (!path) return path;
  if (/^https?:\/\//i.test(path)) return path;
  return API + path;
}

/* Anyone may register: called with every 401 (the dashboard sends the user to /). */
let onUnauthorized = null;
export function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

export async function api(url, body, method, opts) {
  const res = await fetch(apiUrl(url), {
    method: method || (body ? 'POST' : 'GET'),
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: 'include',
  });
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty body */ }
  if (!res.ok) {
    const err = new Error(data.error || 'Something went wrong. Please try again.');
    err.status = res.status;
    err.data = data;
    // A 401 here doesn't always mean "you're signed out": calls marked silent401 (the lab-side
    // bridge, which depends on a separate DB and can hiccup on its own) handle their own failure
    // and must not trigger a site-wide logout just because that one lookup failed.
    if (res.status === 401 && onUnauthorized && !(opts && opts.silent401)) onUnauthorized(err);
    throw err;
  }
  return data;
}

/** multipart upload (FormData). */
export async function apiForm(url, form) {
  const res = await fetch(apiUrl(url), { method: 'POST', body: form, credentials: 'include' });
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty */ }
  if (!res.ok) {
    const err = new Error(data.error || 'Upload failed');
    err.status = res.status; err.data = data;
    throw err;
  }
  return data;
}

/** POST JSON, receive a binary blob (bulk PDF). */
export async function apiBlob(url, body) {
  const res = await fetch(apiUrl(url), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'include',
  });
  if (!res.ok) {
    const err = new Error('Could not build the PDF.');
    err.status = res.status;
    throw err;
  }
  return res.blob();
}

/** Build "?a=1&b=2", skipping empty values; arrays are comma-joined. */
export function qs(obj) {
  const p = new URLSearchParams();
  Object.keys(obj || {}).forEach((k) => {
    const v = obj[k];
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return;
    p.set(k, Array.isArray(v) ? v.join(',') : v);
  });
  const s = p.toString();
  return s ? '?' + s : '';
}

/** Save a Blob as a file with the given name. */
export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
