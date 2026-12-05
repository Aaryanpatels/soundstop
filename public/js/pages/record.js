// Listing detail: the record sliding out of its sleeve, grading, buy box,
// seller trust signals and a side-by-side comparison of other copies.
import { html, raw, mount, $ } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { sticker, stars, avatar, badge } from '../ui/components.js';
import { coverMarkup, mediaSVG } from '../ui/cover.js';
import { icon } from '../ui/icons.js';
import { money, FORMAT_LABEL, GRADE_LABEL, GRADE_HINT, SLEEVE_HINT, LISTING_STATUS, date } from '../ui/format.js';
import { toast, withBusy } from '../ui/overlay.js';
import { openCart } from './cart.js';

export async function render(el, { params }) {
  const { product: p } = await api(`/products/${params.id}`);
  const user = store.state.user;
  const own = user?.seller_id === p.seller.id;
  const key = `${p.artist}|${p.title}`.toLowerCase();
  const buyable = p.status === 'active' && p.quantity > 0 && !own && user?.role !== 'admin';
  const maxQty = Math.min(p.quantity, p.max_per_order);
  const shipNote = p.shipping.free_threshold_cents && p.price_cents >= p.shipping.free_threshold_cents
    ? 'Free shipping from this seller.'
    : `Shipping ${money(p.shipping.first_cents)}, ${money(p.shipping.additional_cents)} for each extra ${FORMAT_LABEL[p.format].toLowerCase()} from this seller. Free over ${money(p.shipping.free_threshold_cents)}.`;
  const vsMarket = p.market.copies > 1 && p.market.median_cents ? Math.round(((p.price_cents - p.market.median_cents) / p.market.median_cents) * 100) : null;

  mount(el, html`<div class="wrap page">
    <nav class="small muted" aria-label="Breadcrumb" style="margin-bottom:18px"><a href="#/browse">Browse</a> / <a href="#/browse?format=${p.format}">${FORMAT_LABEL[p.format]}</a> / <span>${p.artist}</span></nav>
    ${p.status !== 'active' ? html`<div class="notice ${p.status === 'removed' ? 'danger' : 'warn'}" style="margin-bottom:20px">${raw(icon('alert', 18))}<div>
      <b>${LISTING_STATUS[p.status][0]}.</b>
      ${p.status === 'sold_out' ? ' This copy sold out. Check the other copies below or save it to your want list.' : ''}
      ${p.status === 'pending_review' ? html` This listing is waiting for admin review and is hidden from search. ${p.flag_reason || ''}` : ''}
      ${p.status === 'removed' ? html` Removed by an admin: ${p.removal_reason || ''}` : ''}
      ${p.status === 'inactive' ? ' The seller has hidden this listing.' : ''}</div></div>` : ''}
    <div class="record">
      <div class="record-art">
        <div class="media">${raw(mediaSVG(p.format, key))}</div>
        <div class="sleeve" style="position:absolute">${raw(coverMarkup(p))}</div>
        ${sticker(p.media_condition, 'lg')}
      </div>
      <div class="record-info">
        <div class="row" style="--gap:8px;margin-bottom:10px">${badge([FORMAT_LABEL[p.format], 'brand'], false)}${p.genres.map((g) => html`<a class="badge" href="#/browse?genre=${encodeURIComponent(g.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-'))}">${g}</a>`)}</div>
        <h1>${p.title}</h1>
        <a class="artist" href="#/browse?q=${encodeURIComponent(p.artist)}">${p.artist}</a>
        <div class="buybox">
          <div class="row between">
            <div><div class="price">${money(p.price_cents)}</div>
              ${vsMarket != null ? html`<div class="small ${vsMarket <= 0 ? '' : 'muted'}" style="${vsMarket <= 0 ? 'color:var(--ok);font-weight:650' : ''}">${vsMarket === 0 ? 'Right at' : vsMarket < 0 ? `${-vsMarket}% below` : `${vsMarket}% above`} the median of ${p.market.copies} ${FORMAT_LABEL[p.format]} copies</div>` : ''}</div>
            ${p.low_stock ? html`<span class="badge warn">Only ${p.quantity} left</span>` : p.quantity > 1 ? html`<span class="badge">${p.quantity} in stock</span>` : ''}
          </div>
          ${buyable ? html`<div class="row">
            <div class="qty" role="group" aria-label="Quantity"><button data-q="-1" aria-label="Fewer">${raw(icon('minus', 16))}</button><output id="qty" aria-live="polite">1</output><button data-q="1" aria-label="More">${raw(icon('plus', 16))}</button></div>
            <button class="btn primary lg grow" data-add>${raw(icon('cart', 20))}Add to cart</button>
          </div>` : own ? html`<a class="btn" href="#/sell/edit/${p.id}">${raw(icon('edit', 18))}Edit your listing</a>` : !user ? html`<a class="btn primary lg" href="#/login?next=${encodeURIComponent(location.hash)}">Sign in to buy</a>` : ''}
          <p class="small muted">${raw(icon('truck', 16, 'style="display:inline;vertical-align:-3px"'))} ${shipNote} Ships from ${p.seller.ships_from_state} within ${p.seller.handling_days} ${p.seller.handling_days === 1 ? 'day' : 'days'}.</p>
        </div>
        <h2 class="h3" style="margin:28px 0 12px">Condition</h2>
        <div class="stack" style="--gap:12px">
          <div class="grade-line">${sticker(p.media_condition)}<div><b>${p.format === 'vinyl' ? 'Record' : p.format === 'cd' ? 'Disc' : 'Tape'}: ${GRADE_LABEL[p.media_condition]}</b><p class="small muted">${GRADE_HINT[p.media_condition]}</p></div></div>
          ${p.sleeve_condition ? html`<div class="grade-line">${sticker(p.sleeve_condition)}<div><b>Sleeve: ${GRADE_LABEL[p.sleeve_condition]}</b><p class="small muted">${SLEEVE_HINT[p.sleeve_condition]}</p></div></div>` : ''}
          ${p.description ? html`<p>${p.description}</p>` : ''}
        </div>
        <h2 class="h3" style="margin:28px 0 12px">Release</h2>
        <dl class="specs">
          <dt>Artist</dt><dd>${p.artist}</dd>
          <dt>Title</dt><dd>${p.title}</dd>
          ${p.release_year ? html`<dt>Year</dt><dd>${p.release_year}</dd>` : ''}
          ${p.label ? html`<dt>Label</dt><dd>${p.label}${p.catalog_number ? html` · <span class="muted">${p.catalog_number}</span>` : ''}</dd>` : ''}
          ${p.barcode ? html`<dt>Barcode</dt><dd class="num">${p.barcode}</dd>` : ''}
          ${p.mbid ? html`<dt>MusicBrainz</dt><dd><a href="https://musicbrainz.org/release/${p.mbid}" target="_blank" rel="noopener">View release ${raw(icon('external', 14, 'style="display:inline;vertical-align:-2px"'))}</a></dd>` : ''}
          <dt>Listed</dt><dd>${date(p.created_at)}</dd>
        </dl>
        <h2 class="h3" style="margin:28px 0 12px">Seller</h2>
        <a class="seller-card" href="#/seller/${p.seller.id}">
          ${avatar(p.seller.shop_name)}
          <div class="grow"><b>${p.seller.shop_name}</b> ${p.seller.verified ? html`<span class="verified">${raw(icon('shield', 15))}Verified</span>` : ''}
            <div>${stars(p.seller.rating_avg, { count: p.seller.rating_count })}</div>
            <div class="small muted">${p.seller.sales_count} sales · ships from ${p.seller.ships_from_state}</div></div>
          ${raw(icon('chevron'))}
        </a>
      </div>
    </div>
    <section style="margin-top:56px">
      <div class="section-head"><div><h2>Other copies of this release</h2><p class="muted" style="margin-top:6px">Compare grades, formats and sellers before you choose.</p></div></div>
      ${p.other_copies.length ? html`<div class="table-wrap"><table class="data stack">
        <thead><tr><th>Format</th><th>Record</th><th>Sleeve</th><th>Seller</th><th>Year / label</th><th class="r">Price</th><th></th></tr></thead>
        <tbody>
          <tr style="background:var(--brand-tint)"><td class="cell-first"><b>${FORMAT_LABEL[p.format]}</b> <span class="badge brand">This copy</span></td><td data-l="Record">${p.media_condition}</td><td data-l="Sleeve">${p.sleeve_condition || '—'}</td><td data-l="Seller">${p.seller.shop_name}</td><td data-l="Year / label">${p.release_year || '—'} ${p.label ? `· ${p.label}` : ''}</td><td data-l="Price" class="r money">${money(p.price_cents)}</td><td></td></tr>
          ${p.other_copies.map((c) => html`<tr><td class="cell-first"><b>${FORMAT_LABEL[c.format]}</b></td><td data-l="Record"><span title="${GRADE_LABEL[c.media_condition]}">${c.media_condition}</span></td><td data-l="Sleeve">${c.sleeve_condition || '—'}</td>
            <td data-l="Seller">${c.seller_name}${c.seller_verified ? ' ✓' : ''} ${c.seller_rating ? html`<span class="muted small">★ ${c.seller_rating}</span>` : ''}</td>
            <td data-l="Year / label">${c.release_year || '—'} ${c.label ? `· ${c.label}` : ''}</td><td data-l="Price" class="r money">${money(c.price_cents)}</td>
            <td class="r"><a class="btn sm" href="#/record/${c.id}">View</a></td></tr>`)}
        </tbody></table></div>`
      : html`<div class="panel flat row between"><p class="muted">This is the only copy on SoundStop right now.</p>${user ? html`<button class="btn sm" data-want>${raw(icon('heart', 16))}Notify me about other copies</button>` : ''}</div>`}
    </section></div>`);

  let qty = 1;
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.q) {
      qty = Math.max(1, Math.min(maxQty, qty + Number(t.dataset.q)));
      $('#qty', el).textContent = qty;
      if (qty === maxQty && Number(t.dataset.q) > 0) toast(p.quantity <= p.max_per_order ? `Only ${p.quantity} available.` : `Limit ${p.max_per_order} per buyer for this listing.`);
    } else if (t.matches('[data-add]')) {
      await withBusy(t, async () => {
        const { cart } = await api('/cart/items', { method: 'POST', body: { product_id: p.id, quantity: qty } });
        store.setCart(cart);
        openCart(cart);
      });
    } else if (t.matches('[data-want]')) {
      await withBusy(t, async () => {
        await api('/want-list', { method: 'POST', body: { query: `${p.artist} ${p.title}` } });
        toast('Saved. We will notify you when another copy is listed.', { type: 'ok' });
        t.disabled = true;
      });
    }
  });
  void go;
}
