// Fetch wrapper for the SoundStop API. Adds the session token, turns error
// responses into ApiError (with the server's code, message and field details).
const TOKEN_KEY = 'soundstop.token';

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message || `Request failed (${status})`);
    this.status = status;
    this.code = body?.error?.code || 'error';
    this.details = body?.error?.details;
  }
}

let token = null;
try { token = localStorage.getItem(TOKEN_KEY); } catch { /* storage unavailable */ }
const listeners = new Set();

export const session = {
  get token() { return token; },
  set(t) {
    token = t;
    try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
  },
  onExpired(fn) { listeners.add(fn); },
};

export async function api(path, { method = 'GET', body, query } = {}) {
  let url = `/api${path}`;
  if (query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
      if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
      qs.set(k, Array.isArray(v) ? v.join(',') : v);
    }
    const s = qs.toString();
    if (s) url += `?${s}`;
  }
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try {
    res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  } catch {
    throw new ApiError(0, { error: { code: 'network', message: 'Cannot reach SoundStop. Check your connection and that the server is running.' } });
  }
  if (res.status === 204) return null;
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  if (!res.ok) {
    const err = new ApiError(res.status, json);
    if (res.status === 401 && token) { session.set(null); listeners.forEach((fn) => fn(err)); }
    throw err;
  }
  return json;
}
