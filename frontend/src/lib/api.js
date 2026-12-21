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

/* What to tell the person when a request fails: the server's own message when it is specific (a 400 says what to fix),
   otherwise a plain explanation plus what to do next. */
export function explain(status, data, fallback) {
  const msg = data && data.error;
  const ref = data && data.ref ? ` (error reference ${data.ref})` : '';
  if (status === 0) return 'Could not reach the server. Check your internet connection and try again. If the connection is fine, the server may be down: tell the development team.';
  if (status === 401) return msg || 'You are signed out. Please sign in again.';
  if (status === 403) return (msg && msg !== 'Forbidden' ? msg + ' ' : '') + 'You do not have permission to do this. Ask an admin to do it or to change your access.';
  if (status === 404) return msg && msg !== 'Not found' ? msg : 'That item no longer exists. Go back, refresh the page and try again.';
  if (status === 409) return (msg || 'This conflicts with something already saved.') + ' Refresh the page to see the latest data.';
  if (status === 413) return 'That file is too large. Use a smaller file.';
  if (status === 429) return 'Too many attempts in a short time. Wait a minute and try again.';
  if (status >= 500) return `Something went wrong on our side${ref}. Try again in a moment. If it keeps happening, tell the development team what you were doing${data && data.ref ? ' and quote the reference' : ''}.`;
  return msg || fallback || 'Something went wrong. Please try again.';
}

export async function api(url, body, method, opts) {
  let res;
  try {
    res = await fetch(apiUrl(url), {
      method: method || (body ? 'POST' : 'GET'),
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'include',
    });
  } catch (e) {
    const err = new Error(explain(0));
    err.status = 0;
    throw err;
  }
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty body */ }
  if (!res.ok) {
    const err = new Error(explain(res.status, data));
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
  let res;
  try { res = await fetch(apiUrl(url), { method: 'POST', body: form, credentials: 'include' }); }
  catch (e) { const err = new Error(explain(0)); err.status = 0; throw err; }
  let data = {};
  try { data = await res.json(); } catch (e) { /* empty */ }
  if (!res.ok) {
    const err = new Error(explain(res.status, data, 'The upload failed. Try again, or use a different file.'));
    err.status = res.status; err.data = data;
    throw err;
  }
  return data;
}

/** POST JSON, receive a binary blob (bulk PDF). */
export async function apiBlob(url, body) {
  let res;
  try {
    res = await fetch(apiUrl(url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'include' });
  } catch (e) { const err = new Error(explain(0)); err.status = 0; throw err; }
  if (!res.ok) {
    const err = new Error(explain(res.status, {}, 'Could not build the PDF. Try fewer certificates at once.'));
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
