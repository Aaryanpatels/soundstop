// Public, searchable marketplace policies (the course's "text search over
// business policies" requirement). Values shown are the live ones.
import { html, raw, mount, esc } from '../ui/dom.js';
import { api } from '../api.js';
import { go } from '../router.js';
import { icon } from '../ui/icons.js';
import { money, ago } from '../ui/format.js';

const show = (p) => {
  if (p.value_type === 'money') return money(p.value);
  if (p.key === 'shipping_rates_cents') return Object.entries(p.value).map(([f, r]) => `${f}: ${money(r.first)} first, ${money(r.additional)} each extra`).join(' · ');
  if (p.key === 'tax_rates_pct') return Object.entries(p.value).map(([s, r]) => `${s === 'default' ? 'Other states' : s} ${r}%`).join(' · ');
  if (p.key.endsWith('_pct')) return `${p.value}%`;
  if (p.key.endsWith('_minutes')) return `${p.value} minutes`;
  if (p.key.endsWith('_hours')) return `${p.value} hours`;
  if (p.key.endsWith('_days')) return `${p.value} days`;
  if (p.key.endsWith('_multiplier')) return `${p.value}× the median`;
  return String(p.value);
};
// Server highlights matches with <mark>; everything else is escaped.
const highlighted = (s) => raw(esc(s).replace(/&lt;mark&gt;/g, '<mark>').replace(/&lt;\/mark&gt;/g, '</mark>'));

export async function render(el, { query }) {
  const q = query.q || '';
  const { policies } = await api('/policies', { query: { q } });
  const cats = [...new Set(policies.map((p) => p.category))];
  mount(el, html`<div class="wrap page" style="max-width:920px">
    <h1 class="display" style="font-size:clamp(2rem,4vw,3rem)">Marketplace policies</h1>
    <p class="lede" style="margin:12px 0 24px">The rules every buyer and seller on SoundStop works under. The numbers on this page are the ones in force right now.</p>
    <form id="pq" role="search" class="search" style="max-width:none;margin-bottom:28px"><span class="icon">${raw(icon('search', 18))}</span>
      <label class="sr-only" for="pqi">Search policies</label><input id="pqi" name="q" type="search" value="${q}" placeholder="Search, for example: cancel, shipping, tax, review" style="border:1.5px solid var(--rule)"><button type="submit" aria-label="Search">${raw(icon('search', 17))}</button></form>
    ${q ? html`<p class="muted" style="margin-bottom:16px">${policies.length} ${policies.length === 1 ? 'policy matches' : 'policies match'} “${q}”. <a href="#/policies">Show all</a></p>` : ''}
    ${cats.map((c) => html`<section style="margin-bottom:28px"><h2 class="h2" style="margin-bottom:12px">${c}</h2><div class="stack" style="--gap:12px">
      ${policies.filter((p) => p.category === c).map((p) => html`<article class="policy-card"><div class="row between top"><h3 class="h3">${p.label}</h3><span class="badge brand" style="height:auto;white-space:normal;max-width:100%">${show(p)}</span></div>
        <p>${p.highlight ? highlighted(p.highlight) : p.description}</p><p class="small muted">Last changed ${ago(p.updated_at)}</p></article>`)}</div></section>`)}
    ${!policies.length ? html`<p class="muted">No policies match. Try a shorter word such as “ship” or “refund”.</p>` : ''}
  </div>`);
  el.querySelector('#pq').addEventListener('submit', (e) => { e.preventDefault(); go(`#/policies${e.target.q.value.trim() ? `?q=${encodeURIComponent(e.target.q.value.trim())}` : ''}`); });
}
