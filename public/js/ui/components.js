// Shared view pieces.
import { html, raw } from './dom.js';
import { icon } from './icons.js';
import { coverMarkup, mediaSVG, paletteFor, sleeveSVG } from './cover.js';
import { money, FORMAT_LABEL, GRADE_LABEL, initials } from './format.js';

export const sticker = (grade, size = '') =>
  html`<span class="sticker ${size} ${['G', 'F', 'P'].includes(grade) ? 'low' : ''}" title="${GRADE_LABEL[grade] || grade}" aria-label="Condition ${GRADE_LABEL[grade] || grade}">${grade}</span>`;

export function stars(rating, { count, size } = {}) {
  if (rating == null) return html`<span class="muted small">No ratings yet</span>`;
  const full = Math.round(rating);
  const s = Array.from({ length: 5 }, (_, i) => icon('star', size || 15, i < full ? 'fill="currentColor"' : 'opacity=".35"')).join('');
  return html`<span class="rating"><span class="stars" aria-hidden="true">${raw(s)}</span><span>${rating.toFixed(1)}</span>${count != null ? html`<span class="muted">(${count})</span>` : ''}<span class="sr-only">${rating.toFixed(1)} out of 5</span></span>`;
}

export function recordCard(p, { showSeller = true } = {}) {
  const key = `${p.artist}|${p.title}`.toLowerCase();
  return html`<a class="record-card" href="#/record/${p.id}" aria-label="${p.artist} – ${p.title}, ${FORMAT_LABEL[p.format]}, ${GRADE_LABEL[p.media_condition]}, ${money(p.price_cents)}">
    <div class="art">
      <div class="media">${raw(mediaSVG(p.format, key))}</div>
      <div class="sleeve">${raw(coverMarkup(p))}</div>
      ${sticker(p.media_condition, 'sm')}
    </div>
    <div class="meta">
      <span class="t clamp-2">${p.title}</span>
      <span class="a clamp-1">${p.artist}</span>
      <span class="p"><span class="money">${money(p.price_cents)}</span><span class="fmt">${FORMAT_LABEL[p.format]}${p.release_year ? ` · ${p.release_year}` : ''}</span></span>
      ${showSeller && p.seller_name ? html`<span class="seller-line clamp-1">${p.seller_name}${p.seller_verified ? ' ✓' : ''}</span>` : ''}
    </div></a>`;
}

export const thumb = (p) => html`<span class="thumb" style="position:relative">${raw(coverMarkup({ artist: p.artist ?? p.artist_snapshot, title: p.title ?? p.title_snapshot, cover_url: p.cover_url }, { label: false }))}</span>`;

export const badge = ([text, tone] = ['—', ''], dot = true) => html`<span class="badge ${tone}">${dot ? html`<span class="dot"></span>` : ''}${text}</span>`;

export function avatar(name, size = 44) {
  const [bg] = paletteFor(name || '');
  return html`<span class="avatar" style="width:${size}px;height:${size}px;background:${bg};font-size:${size * 0.36}px">${initials(name)}</span>`;
}

export function empty({ title, text, action, art = 'disc' }) {
  const pic = art === 'disc' ? mediaSVG('vinyl', title) : sleeveSVG({ artist: 'SoundStop', title }, { label: false });
  return html`<div class="empty">${raw(pic)}<h2 class="h3">${title}</h2>${text ? html`<p>${text}</p>` : ''}${action || ''}</div>`;
}

export const skeletonCards = (n = 8) => html`<div class="bin" aria-busy="true" aria-label="Loading">${Array.from({ length: n }, () => html`<div class="sk-card"><div class="art skeleton"></div><div class="skeleton sk-line" style="width:80%"></div><div class="skeleton sk-line" style="width:50%"></div></div>`)}</div>`;

export const notice = (text, tone = '') => html`<div class="notice ${tone}">${raw(icon(tone === 'warn' || tone === 'danger' ? 'alert' : tone === 'ok' ? 'check' : 'info', 18))}<div>${text}</div></div>`;

export const loading = () => html`<div class="wrap page"><div class="skeleton" style="height:28px;width:40%"></div><div class="skeleton" style="height:200px;margin-top:20px"></div></div>`;

export const errorView = (err) => html`<div class="wrap page">${empty({ title: err.status === 404 ? 'Not found' : err.status === 403 ? 'Not allowed' : 'Could not load this page', text: err.message, action: html`<a class="btn" href="#/">Go to the shop</a>` })}</div>`;
