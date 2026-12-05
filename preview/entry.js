// Live preview: runs the real SoundStop API in the browser.
// PGlite (PostgreSQL compiled to WebAssembly) holds the database in memory,
// the same migrations and seed script build it, and window.fetch calls to
// /api/* are answered by the same router the Express server uses.
import { PGlite } from '@electric-sql/pglite';
import { pgliteAdapter } from '../server/db/adapters.js';
import { migrate } from '../server/db/migrate.js';
import { seed } from '../server/seed/seed.js';
import { createDeps } from '../server/core/deps.js';
import { createApi } from '../server/core/api.js';
import { runJobs } from '../server/core/jobs.js';

const status = (msg) => { const el = document.getElementById('boot-msg'); if (el) el.textContent = msg; };

async function boot() {
  try { localStorage.removeItem('soundstop.token'); } catch { /* storage unavailable */ }
  status('Starting PostgreSQL in your browser…');
  // PostgreSQL's data bundle ships gzipped and base64-encoded as text, then is unpacked here.
  const b64 = await (await fetch(new URL('./pglite-data.txt', import.meta.url))).text();
  const gz = Uint8Array.from(atob(b64.trim()), (c) => c.charCodeAt(0));
  const fsBundle = await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).blob();
  const pg = await PGlite.create({ fsBundle });
  const db = pgliteAdapter(pg);
  status('Creating tables…');
  await migrate(db);
  status('Stocking the shelves with demo records…');
  await seed(db);
  const secret = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
  const deps = createDeps(db, { jwtSecret: secret, jwtTtl: '1d', musicbrainz: false, preview: true, policyCacheMs: 2000 }, { onError: (e) => console.error('[api]', e) });
  const api = createApi(deps);

  let lastJobs = 0;
  let queue = Promise.resolve();
  const realFetch = window.fetch.bind(window);

  window.fetch = (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const u = new URL(url, location.href);
    const isApi = u.origin === location.origin && /\/api(\/|$)/.test(u.pathname) && (typeof input === 'string' ? input.startsWith('/api') : true);
    if (!isApi) return realFetch(input, init);
    const path = u.pathname.slice(u.pathname.indexOf('/api'));
    const headers = {};
    new Headers(init.headers || {}).forEach((v, k) => { headers[k.toLowerCase()] = v; });
    let body;
    if (init.body) { try { body = JSON.parse(init.body); } catch { body = undefined; } }
    // One request at a time, like a small server; scheduled jobs run every 15 seconds.
    const run = async () => {
      if (Date.now() - lastJobs > 15000) { lastJobs = Date.now(); await runJobs(deps).catch((e) => console.error('[jobs]', e)); }
      const out = await api.handle({ method: (init.method || 'GET').toUpperCase(), path, query: Object.fromEntries(u.searchParams), body, headers });
      const resBody = out.status === 204 || out.body == null ? null : JSON.stringify(out.body);
      return new Response(resBody, { status: out.status, headers: { 'content-type': 'application/json', ...(out.headers || {}) } });
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  };

  status('Opening the shop…');
  await import(/* @vite-ignore */ new URL('./js/app.js', import.meta.url).href);
  document.getElementById('boot')?.remove();
}

boot().catch((err) => {
  console.error(err);
  status('The preview could not start in this browser: ' + (err?.message || err) + '. Run it locally with npm start.');
});
