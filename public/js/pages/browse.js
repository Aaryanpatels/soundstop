// Catalog search & filters. All filter state lives in the URL so results can be
// shared and the back button works.
import { html, raw, mount, $, $$ } from '../ui/dom.js';
import { api } from '../api.js';
import { go, qs } from '../router.js';
import { store } from '../store.js';
import { recordCard, skeletonCards, empty } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { money, GRADES, GRADE_LABEL, FORMAT_LABEL } from '../ui/format.js';
import { toast, withBusy } from '../ui/overlay.js';

const SORTS = [['relevance', 'Best match'], ['newest', 'Newest'], ['price_asc', 'Price: low to high'], ['price_desc', 'Price: high to low'], ['year_desc', 'Year: newest'], ['year_asc', 'Year: oldest'], ['artist', 'Artist A–Z']];
const PAGE = 24;

export async function render(el, { query }) {
  const f = {
    q: query.q || '', format: query.format ? query.format.split(',') : [], genre: query.genre ? query.genre.split(',') : [],
    min_condition: query.min_condition || '', min_price: query.min_price || '', max_price: query.max_price || '',
    year_from: query.year_from || '', year_to: query.year_to || '', sort: query.sort || (query.q ? 'relevance' : 'newest'),
  };
  const facets = await api('/products/facets');
  const fmtCount = Object.fromEntries(facets.formats.map((x) => [x.format, x.n]));
  const push = (patch) => go(`#/browse${qs({ ...f, ...patch, sort: (patch.sort ?? f.sort) === ((patch.q ?? f.q) ? 'relevance' : 'newest') ? '' : (patch.sort ?? f.sort) })}`);

  const chips = [
    f.q && ['q', `“${f.q}”`],
    ...f.format.map((x) => ['format', FORMAT_LABEL[x], x]),
    ...f.genre.map((g) => ['genre', facets.genres.find((x) => x.slug === g)?.name || g, g]),
    f.min_condition && ['min_condition', `${f.min_condition} or better`],
    (f.min_price || f.max_price) && ['price', `${f.min_price ? money(f.min_price) : '$0'} – ${f.max_price ? money(f.max_price) : 'any'}`],
    (f.year_from || f.year_to) && ['year', `${f.year_from || '…'} – ${f.year_to || '…'}`],
  ].filter(Boolean);

  mount(el, html`<div class="wrap page">
    <div class="section-head">
      <div><h1>${f.q ? html`Results for “${f.q}”` : f.format.length === 1 && !f.genre.length ? `${{ vinyl: "Vinyl", cd: "CDs", cassette: "Cassettes" }[f.format[0]]} for sale` : 'Browse records'}</h1>
        <p class="muted" id="count" style="margin-top:6px">Searching…</p></div>
      ${store.state.user && f.q ? html`<button class="btn" id="save-want">${raw(icon('heart', 18))}Tell me when new copies are listed</button>` : ''}
    </div>
    <div class="browse">
      <aside class="filters" id="filters" aria-label="Filters">
        <div class="row between close-filters"><h2 class="h3">Filters</h2><button class="btn sm" data-close-filters>Show results</button></div>
        <fieldset><legend>Format</legend>
          ${['vinyl', 'cd', 'cassette'].map((x) => html`<label class="check"><input type="checkbox" name="format" value="${x}" ${f.format.includes(x) ? 'checked' : ''}>${FORMAT_LABEL[x]}<span class="n">${fmtCount[x] || 0}</span></label>`)}
        </fieldset>
        <fieldset><legend>Record condition</legend>
          <select class="select" name="min_condition" aria-label="Minimum condition">
            <option value="">Any grade</option>
            ${GRADES.slice(0, 6).map((g) => html`<option value="${g}" ${f.min_condition === g ? 'selected' : ''}>${g} (${GRADE_LABEL[g]}) or better</option>`)}
          </select>
        </fieldset>
        <fieldset><legend>Price</legend>
          <div class="range2">
            <div class="input-prefix"><span>$</span><input class="input" name="min_price" inputmode="decimal" placeholder="Min" aria-label="Minimum price in dollars" value="${f.min_price ? f.min_price / 100 : ''}"></div>
            <div class="input-prefix"><span>$</span><input class="input" name="max_price" inputmode="decimal" placeholder="Max" aria-label="Maximum price in dollars" value="${f.max_price ? f.max_price / 100 : ''}"></div>
          </div>
        </fieldset>
        <fieldset><legend>Release year</legend>
          <div class="range2">
            <input class="input" name="year_from" inputmode="numeric" placeholder="From" aria-label="From year" value="${f.year_from}">
            <input class="input" name="year_to" inputmode="numeric" placeholder="To" aria-label="To year" value="${f.year_to}">
          </div>
        </fieldset>
        <fieldset><legend>Genre</legend>
          ${facets.genres.filter((g) => g.n || f.genre.includes(g.slug)).map((g) => html`<label class="check"><input type="checkbox" name="genre" value="${g.slug}" ${f.genre.includes(g.slug) ? 'checked' : ''}>${g.name}<span class="n">${g.n}</span></label>`)}
        </fieldset>
        <button class="btn" data-apply>Apply price and year</button>
      </aside>
      <section aria-live="polite">
        <div class="results-bar">
          <button class="btn sm filters-toggle" data-open-filters>${raw(icon('filter', 16))}Filters${chips.length ? ` (${chips.length})` : ''}</button>
          <label class="row" style="--gap:8px;margin-left:auto"><span class="small muted">Sort</span>
            <select class="select" name="sort" style="width:auto;min-height:38px">${SORTS.filter(([k]) => k !== 'relevance' || f.q).map(([k, l]) => html`<option value="${k}" ${f.sort === k ? 'selected' : ''}>${l}</option>`)}</select></label>
        </div>
        ${chips.length ? html`<div class="active-filters">${chips.map(([k, label, v]) => html`<button class="chip" data-remove="${k}" data-value="${v || ''}" aria-label="Remove filter ${label}">${label} ${raw(icon('x', 14))}</button>`)}<button class="link small" data-clear>Clear all</button></div>` : ''}
        <div id="results">${skeletonCards(8)}</div>
        <div class="row" style="justify-content:center;margin-top:28px" id="more"></div>
      </section>
    </div></div>`);

  let offset = 0;
  const results = $('#results', el);
  async function load(append = false) {
    const data = await api('/products', { query: { ...f, limit: PAGE, offset } });
    $('#count', el).textContent = `${data.total.toLocaleString()} ${data.total === 1 ? 'record' : 'records'}`;
    if (!append) {
      mount(results, data.total
        ? html`<div class="bin" id="bin">${data.products.map((p) => recordCard(p))}</div>`
        : empty({ title: 'No records match', text: f.q ? 'Try fewer words, check the spelling, or remove a filter. You can also save this search and we will tell you when a copy is listed.' : 'Try removing a filter.', action: chips.length ? html`<button class="btn" data-clear>Clear filters</button>` : '' }));
    } else {
      $('#bin', el).insertAdjacentHTML('beforeend', data.products.map((p) => String(recordCard(p))).join(''));
    }
    offset += data.products.length;
    mount($('#more', el), offset < data.total ? html`<button class="btn" data-more>Load more <span class="muted">(${data.total - offset} left)</span></button>` : '');
  }
  await load();

  const dollars = (v) => (v === '' ? '' : Math.round(parseFloat(v) * 100) || '');
  el.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'format' || t.name === 'genre') push({ [t.name]: $$(`input[name=${t.name}]:checked`, el).map((i) => i.value) });
    else if (t.name === 'min_condition') push({ min_condition: t.value });
    else if (t.name === 'sort') push({ sort: t.value });
  });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.matches('.filters .input')) $('[data-apply]', el).click(); });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.matches('[data-more]')) await withBusy(t, () => load(true));
    else if (t.matches('[data-apply]')) {
      const v = (n) => $(`[name=${n}]`, el).value.trim();
      const years = [v('year_from'), v('year_to')].map((y) => (y && /^\d{4}$/.test(y) ? y : ''));
      push({ min_price: dollars(v('min_price')), max_price: dollars(v('max_price')), year_from: years[0], year_to: years[1] });
    } else if (t.matches('[data-clear]')) go('#/browse');
    else if (t.matches('[data-remove]')) {
      const k = t.dataset.remove, val = t.dataset.value;
      if (k === 'format' || k === 'genre') push({ [k]: f[k].filter((x) => x !== val) });
      else if (k === 'price') push({ min_price: '', max_price: '' });
      else if (k === 'year') push({ year_from: '', year_to: '' });
      else push({ [k]: '' });
    } else if (t.matches('[data-open-filters]')) $('#filters', el).setAttribute('data-open', '');
    else if (t.matches('[data-close-filters]')) $('#filters', el).removeAttribute('data-open');
    else if (t.id === 'save-want') {
      await withBusy(t, async () => {
        await api('/want-list', { method: 'POST', body: { query: f.q, format: f.format.length === 1 ? f.format[0] : null, max_price_cents: f.max_price ? Number(f.max_price) : null } });
        toast(`Saved “${f.q}” to your want list. We will notify you when a matching copy is listed.`, { type: 'ok' });
        t.disabled = true;
      });
    }
  });
}
