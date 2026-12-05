// Builds dist-preview/: the static front end plus a browser bundle of the real
// API and PGlite, so the whole app runs from static files (no server).
import { build } from 'esbuild';
import { cpSync, rmSync, mkdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist-preview');
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(root, 'public'), out, { recursive: true });

await build({
  entryPoints: [join(root, 'preview/entry.js')],
  outfile: join(out, 'preview.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'warning',
  external: ['pg', 'node:*'],
});

const pgliteDist = join(root, 'node_modules/@electric-sql/pglite/dist');
for (const f of ['pglite.wasm', 'initdb.wasm']) copyFileSync(join(pgliteDist, f), join(out, f));
// Static hosts may not serve .data files, so ship PostgreSQL's data bundle as gzip + base64 text.
writeFileSync(join(out, 'pglite-data.txt'), gzipSync(readFileSync(join(pgliteDist, 'pglite.data')), { level: 9 }).toString('base64'));

const bootScreen = `
  <div id="boot" style="position:fixed;inset:0;z-index:99;display:grid;place-items:center;background:#B8322B;color:#fff;font:600 17px/1.5 system-ui,sans-serif;text-align:center;padding:24px">
    <div><svg width="72" height="72" viewBox="0 0 40 40" aria-hidden="true" style="animation:spin 1.6s linear infinite"><circle cx="20" cy="20" r="19" fill="#1E1A2A"/><circle cx="20" cy="20" r="14" fill="none" stroke="#3a3346" stroke-width=".6"/><circle cx="20" cy="20" r="10" fill="none" stroke="#3a3346" stroke-width=".6"/><circle cx="20" cy="20" r="7" fill="#F4C542"/><circle cx="20" cy="20" r="1.6" fill="#1E1A2A"/></svg>
    <p style="margin:18px 0 4px;font-size:22px;font-weight:800">SoundStop</p><p id="boot-msg" style="margin:0;max-width:40ch;opacity:.9">Loading…</p></div>
  </div>
  <style>@keyframes spin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){#boot svg{animation:none!important}}</style>`;
let html = readFileSync(join(out, 'index.html'), 'utf8');
html = html.replace('<script type="module" src="js/app.js"></script>', `${bootScreen}\n  <script type="module" src="preview.js"></script>`)
  .replace(/<title>[^<]*<\/title>/, '<title>SoundStop live preview</title>');
writeFileSync(join(out, 'index.html'), html);
console.log('Preview built in', out);
