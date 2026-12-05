import { html, raw, mount } from '../ui/dom.js';
import { api } from '../api.js';
import { recordCard, stars, avatar, empty } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { date } from '../ui/format.js';

export async function render(el, { params }) {
  const [{ seller: s }, { reviews }, list] = await Promise.all([
    api(`/sellers/${params.id}`), api(`/sellers/${params.id}/reviews`), api('/products', { query: { seller_id: params.id, limit: 60, sort: 'newest' } }),
  ]);
  const total = Object.values(s.rating_distribution).reduce((a, b) => a + b, 0) || 1;
  mount(el, html`<div class="wrap page">
    <div class="row top" style="--gap:20px;margin-bottom:32px">
      ${avatar(s.shop_name, 76)}
      <div class="grow" style="min-width:240px"><h1>${s.shop_name}</h1>
        <div class="row" style="--gap:14px;margin-top:8px">${stars(s.rating_avg, { count: s.rating_count })}
          ${s.verified ? html`<span class="verified">${raw(icon('shield', 16))}Verified seller</span>` : html`<span class="badge">New seller</span>`}
          <span class="muted small">${s.sales_count} sales · ships from ${s.ships_from_state} in ${s.handling_days} ${s.handling_days === 1 ? 'day' : 'days'} · on SoundStop since ${date(s.created_at)}</span></div>
        ${s.bio ? html`<p class="lede" style="margin-top:14px">${s.bio}</p>` : ''}</div>
    </div>
    <div class="grid" style="grid-template-columns:minmax(0,1fr) 340px;--gap:40px" id="seller-grid">
      <section><div class="section-head"><h2>In stock (${list.total})</h2></div>
        ${list.total ? html`<div class="bin">${list.products.map((p) => recordCard(p, { showSeller: false }))}</div>` : empty({ title: 'Nothing listed right now' })}</section>
      <aside><h2 class="h3" style="margin-bottom:14px">Reviews</h2>
        <div class="bars5" style="margin-bottom:12px">${[5, 4, 3, 2, 1].map((r) => html`<div class="b"><span>${r} ★</span><div class="t"><span style="width:${(s.rating_distribution[r] / total) * 100}%"></span></div><span class="num muted">${s.rating_distribution[r]}</span></div>`)}</div>
        <p class="small muted">Only buyers whose order was delivered can leave a review.</p>
        ${reviews.length ? reviews.map((r) => html`<div class="review">${stars(r.rating)}<p>${r.comment}</p>
          <p class="small muted">${r.buyer_name} · ${date(r.created_at)}${r.items ? html` · ${r.items}` : ''}</p>
          ${r.seller_reply ? html`<div class="reply"><b>${s.shop_name} replied:</b> ${r.seller_reply}</div>` : ''}</div>`) : html`<p class="muted" style="margin-top:12px">No reviews yet.</p>`}
      </aside>
    </div></div>
    <style>@media (max-width: 900px){#seller-grid{grid-template-columns:minmax(0,1fr)!important}}</style>`);
}
