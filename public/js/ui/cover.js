// Procedural record sleeves. Every release gets a deterministic cover drawn
// from its artist and title, so the catalog looks like a real bin without
// shipping copyrighted artwork. Real cover art (from the Cover Art Archive)
// is layered on top when a listing has it.
import { esc } from './dom.js';

const PALETTES = [
  ['#B8322B', '#F6EBDD', '#1E1A2A'], ['#1E1A2A', '#F4C542', '#E8E2D6'], ['#2A5C8F', '#F2E8D5', '#F4C542'],
  ['#F1E4CF', '#1E1A2A', '#B8322B'], ['#2F6B4F', '#EFE6D2', '#E9A23B'], ['#E9A23B', '#1E1A2A', '#F6EBDD'],
  ['#6D3B8C', '#F3D9E8', '#F4C542'], ['#0F4C5C', '#F7E7CE', '#E36414'], ['#D95D39', '#1B1B1E', '#F0E6D8'],
  ['#EDEDE9', '#22223B', '#C9184A'], ['#283618', '#FEFAE0', '#DDA15E'], ['#9E2A2B', '#FFF3B0', '#335C67'],
  ['#3D405B', '#F4F1DE', '#E07A5F'], ['#F2CC8F', '#3D405B', '#81B29A'], ['#14213D', '#E5E5E5', '#FCA311'],
  ['#5F0F40', '#FFD6A5', '#0F4C5C'],
];

export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
function rand(seed) { let a = seed; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
export const paletteFor = (key) => PALETTES[hash(key) % PALETTES.length];

const wrapWords = (text, max) => {
  const words = String(text).split(/\s+/);
  const lines = []; let cur = '';
  for (const w of words) { if ((cur + ' ' + w).trim().length > max && cur) { lines.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
};

/** Square sleeve SVG for a release. */
export function sleeveSVG({ artist = '', title = '' }, { label = true } = {}) {
  const key = `${artist}|${title}`.toLowerCase();
  const h = hash(key);
  const r = rand(h);
  const [bg, fg, ac] = paletteFor(key);
  const style = h % 6;
  const id = `g${h.toString(36)}`;
  let art = '';
  if (style === 0) { // offset rings
    const cx = 30 + r() * 40, cy = 30 + r() * 40;
    for (let i = 9; i > 0; i--) art += `<circle cx="${cx}" cy="${cy}" r="${i * 9}" fill="${i % 2 ? fg : bg}" opacity="${i % 2 ? 0.9 : 1}"/>`;
    art += `<circle cx="${cx}" cy="${cy}" r="7" fill="${ac}"/>`;
  } else if (style === 1) { // type block
    const words = wrapWords(artist.toUpperCase(), 9);
    art = `<rect width="100" height="${38 + r() * 20}" fill="${fg}"/>` + words.map((w, i) =>
      `<text x="6" y="${16 + i * 13}" font-size="${Math.min(14, 82 / Math.max(4, w.length) * 1.55)}" font-weight="900" font-stretch="125%" fill="${bg}" letter-spacing="-0.5">${esc(w)}</text>`).join('');
    art += `<rect x="0" y="${88 - r() * 6}" width="100" height="3" fill="${ac}"/>`;
  } else if (style === 2) { // diagonal bands
    const n = 4 + Math.floor(r() * 4);
    art = `<g transform="rotate(${-30 + r() * 60} 50 50)">` + Array.from({ length: n }, (_, i) =>
      `<rect x="-40" y="${-20 + i * (140 / n)}" width="180" height="${(140 / n) * 0.5}" fill="${i % 3 === 2 ? ac : fg}"/>`).join('') + '</g>';
  } else if (style === 3) { // halftone grid
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) {
      const d = Math.hypot(x - 4.5, y - 4.5);
      const rr = Math.max(0.4, 4.2 - d * 0.62 + r() * 0.4);
      art += `<circle cx="${5 + x * 10}" cy="${5 + y * 10}" r="${rr.toFixed(2)}" fill="${(x + y) % 7 === 0 ? ac : fg}"/>`;
    }
  } else if (style === 4) { // horizon sun
    const sy = 52 + r() * 14;
    art = `<circle cx="50" cy="${sy}" r="${24 + r() * 10}" fill="${ac}"/>` +
      Array.from({ length: 6 }, (_, i) => `<rect x="0" y="${sy + i * 6}" width="100" height="${2 + i * 0.6}" fill="${bg}"/>`).join('') +
      `<rect x="0" y="${sy + 36}" width="100" height="40" fill="${fg}"/>`;
  } else { // split + circle
    const vertical = r() > 0.5;
    art = vertical ? `<rect x="50" width="50" height="100" fill="${fg}"/>` : `<rect y="50" width="100" height="50" fill="${fg}"/>`;
    art += `<circle cx="50" cy="50" r="${18 + r() * 14}" fill="${ac}"/><circle cx="50" cy="50" r="4" fill="${bg}"/>`;
  }
  const t = wrapWords(title, 18);
  const textColor = style === 1 ? fg : style === 3 || style === 4 ? fg : bg;
  const labelBlock = label && style !== 1
    ? `<rect x="5" y="${92 - t.length * 7 - 9}" width="${Math.min(90, Math.max(...t.map((l) => l.length), String(artist).length) * 4.5 + 9)}" height="${t.length * 7 + 11}" fill="${bg}" opacity=".92"/>` +
      `<text x="9" y="${92 - t.length * 7 - 1}" font-size="5.2" font-weight="700" fill="${fg}">${esc(String(artist).slice(0, 28))}</text>` +
      t.map((l, i) => `<text x="9" y="${92 - t.length * 7 + 7 + i * 7}" font-size="6.4" font-weight="800" font-stretch="112%" fill="${fg}">${esc(l)}</text>`).join('')
    : label ? t.map((l, i) => `<text x="6" y="${94 - (t.length - 1 - i) * 7}" font-size="6.2" font-weight="800" fill="${fg}">${esc(l)}</text>`).join('') : '';
  return `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(`${artist} – ${title} cover`)}" font-family="Archivo, system-ui, sans-serif" preserveAspectRatio="xMidYMid slice">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".14"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".12"/></linearGradient></defs>
    <rect width="100" height="100" fill="${bg}"/>${art}${labelBlock}<rect width="100" height="100" fill="url(#${id})"/></svg>`;
}

/** The thing inside the sleeve: a vinyl disc, a CD, or a cassette. */
export function mediaSVG(format, key = '') {
  const [, , ac] = paletteFor(key);
  if (format === 'cd') {
    return `<svg viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="cdg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e6e9ef"/><stop offset=".3" stop-color="#cfd8f0"/><stop offset=".5" stop-color="#f3e7f7"/><stop offset=".7" stop-color="#d4efe8"/><stop offset="1" stop-color="#c7cbd3"/></linearGradient></defs>
      <circle cx="50" cy="50" r="49" fill="url(#cdg)" stroke="#a9afba" stroke-width=".6"/><circle cx="50" cy="50" r="17" fill="#dfe3ea" stroke="#b5bac4" stroke-width=".5"/><circle cx="50" cy="50" r="7.5" fill="var(--bg, #fff)" stroke="#9aa0ab" stroke-width=".6"/></svg>`;
  }
  if (format === 'cassette') {
    return `<svg viewBox="0 0 100 100" aria-hidden="true"><g transform="translate(0 18)"><rect x="2" y="2" width="96" height="62" rx="5" fill="#2b2733"/><rect x="10" y="8" width="80" height="34" rx="3" fill="${ac}"/>
      <rect x="22" y="18" width="56" height="16" rx="8" fill="#1a1720"/><circle cx="34" cy="26" r="6" fill="#efe9df"/><circle cx="66" cy="26" r="6" fill="#efe9df"/>
      <circle cx="34" cy="26" r="2" fill="#2b2733"/><circle cx="66" cy="26" r="2" fill="#2b2733"/><path d="M24 64 L30 50 H70 L76 64 Z" fill="#3a3544"/></g></svg>`;
  }
  let grooves = '';
  for (let i = 0; i < 9; i++) grooves += `<circle cx="50" cy="50" r="${46 - i * 3.2}" fill="none" stroke="#fff" stroke-opacity="${0.04 + (i % 3) * 0.025}" stroke-width=".5"/>`;
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="49.5" fill="#141218"/>${grooves}
    <path d="M50 3 A47 47 0 0 1 93 35" stroke="#fff" stroke-opacity=".12" stroke-width="5" fill="none"/>
    <circle cx="50" cy="50" r="16" fill="${ac}"/><circle cx="50" cy="50" r="12.5" fill="none" stroke="#000" stroke-opacity=".15"/><circle cx="50" cy="50" r="1.8" fill="#141218"/></svg>`;
}

/** Sleeve markup with optional real cover photo over the drawn one. */
export function coverMarkup(p, opts) {
  const svg = sleeveSVG(p, opts);
  if (!p.cover_url) return svg;
  return `${svg}<img src="${esc(p.cover_url)}" alt="" loading="lazy" decoding="async" style="position:absolute;inset:0" data-cover>`;
}

/** Brand mark: a record with the label in SoundStop red. */
export const logoSVG = `<svg viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="19" fill="#1E1A2A"/><circle cx="20" cy="20" r="15" fill="none" stroke="#fff" stroke-opacity=".12"/><circle cx="20" cy="20" r="11" fill="none" stroke="#fff" stroke-opacity=".1"/><circle cx="20" cy="20" r="7" fill="#F4C542"/><circle cx="20" cy="20" r="1.6" fill="#1E1A2A"/><path d="M20 2 A18 18 0 0 1 37 14" stroke="#fff" stroke-opacity=".25" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>`;
