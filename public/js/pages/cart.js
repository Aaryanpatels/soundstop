// Cart drawer (structure informed by the 21st.dev Efferd shopping-cart drawer).
import { html, raw, mount } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { thumb, empty } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { money, FORMAT_LABEL } from '../ui/format.js';
import { openDrawer, toast } from '../ui/overlay.js';

export async function openCart(initial) {
  const d = openDrawer({ title: 'Your cart' });
  let cart = initial || (await api('/cart')).cart;
  const draw = () => {
    store.setCart(cart);
    if (!cart.items.length) {
      mount(d.body, empty({ title: 'Your cart is empty', text: 'Find something good in the bins.', action: html`<a class="btn primary" href="#/browse" data-x>Browse records</a>` }));
      mount(d.foot, '');
      d.foot.hidden = true;
      d.body.querySelector('[data-x]')?.addEventListener('click', d.close);
      return;
    }
    d.foot.hidden = false;
    mount(d.body, html`${cart.sellers.map((s) => html`<div class="seller-group">
      <header><b>${s.seller_name}</b><span class="muted">${s.shipping_cents ? `Shipping ${money(s.shipping_cents)}` : 'Free shipping'}</span></header>
      ${s.free_shipping_gap_cents > 0 && s.shipping_cents > 0 ? html`<p class="small muted" style="margin-top:4px">Add ${money(s.free_shipping_gap_cents)} more from this seller for free shipping.</p>` : ''}
      ${cart.items.filter((i) => i.seller_id === s.seller_id).map((i) => html`<div class="cart-line ${i.available ? '' : 'unavailable'}">
        <a href="#/record/${i.product_id}" data-x>${thumb(i)}</a>
        <div><a href="#/record/${i.product_id}" data-x style="text-decoration:none"><b class="clamp-2">${i.title}</b></a>
          <div class="small muted">${i.artist} · ${FORMAT_LABEL[i.format]} · ${i.media_condition}</div>
          ${i.issues.map((m) => html`<div class="small" style="color:var(--warn);font-weight:600">${m}</div>`)}
          <div class="row" style="--gap:8px;margin-top:8px">
            ${i.available ? html`<div class="qty" style="height:36px"><button data-dec="${i.id}" data-qv="${i.quantity}" aria-label="Fewer">${raw(icon('minus', 14))}</button><output>${i.quantity}</output><button data-inc="${i.id}" data-qv="${i.quantity}" aria-label="More">${raw(icon('plus', 14))}</button></div>` : ''}
            <button class="btn ghost sm" data-rm="${i.id}">${raw(icon('trash', 15))}Remove</button></div></div>
        <span class="money">${money(i.price_cents * i.quantity)}</span></div>`)}</div>`)}`);
    mount(d.foot, html`<div class="totals"><div><span>Items</span><span>${money(cart.subtotal_cents)}</span></div><div><span>Shipping</span><span>${cart.shipping_cents ? money(cart.shipping_cents) : 'Free'}</span></div>
      <div class="grand"><span>Estimated total</span><span>${money(cart.estimated_total_cents)}</span></div></div>
      <p class="small muted">Sales tax is added at checkout based on your shipping address. Adding to the cart does not hold a record; stock is held once you place the order.</p>
      <button class="btn primary lg block" data-checkout ${cart.items.some((i) => i.available) ? '' : 'disabled'}>Check out</button>`);
  };
  draw();
  d.el.onclick = async (e) => {
    const t = e.target.closest('button, a');
    if (!t) return;
    if (t.matches('[data-x]')) return d.close();
    try {
      if (t.dataset.rm) cart = (await api(`/cart/items/${t.dataset.rm}`, { method: 'DELETE' })).cart;
      else if (t.dataset.inc) cart = (await api(`/cart/items/${t.dataset.inc}`, { method: 'PATCH', body: { quantity: Number(t.dataset.qv) + 1 } })).cart;
      else if (t.dataset.dec) {
        const q = Number(t.dataset.qv) - 1;
        cart = q < 1 ? (await api(`/cart/items/${t.dataset.dec}`, { method: 'DELETE' })).cart : (await api(`/cart/items/${t.dataset.dec}`, { method: 'PATCH', body: { quantity: q } })).cart;
      } else if (t.matches('[data-checkout]')) { d.close(); go('#/checkout'); return; }
      else return;
      draw();
    } catch (err) { toast(err.message, { type: 'error' }); }
  };
}
