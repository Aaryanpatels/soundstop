// Checkout: shipping address -> live quote (shipping per seller, state sales tax)
// -> place order (stock is held) -> payment on the order page.
import { html, raw, mount, $, formData, showFieldErrors } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { thumb, empty, notice } from '../ui/components.js';
import { money, FORMAT_LABEL } from '../ui/format.js';
import { toast } from '../ui/overlay.js';

export const steps = (current) => html`<ol class="steps" aria-label="Checkout steps">${['Shipping', 'Review', 'Payment'].map((s, i) =>
  html`<li class="${i < current ? 'done' : ''}" ${i === current ? raw('aria-current="step"') : ''}><span class="n">${i < current ? '✓' : i + 1}</span>${s}</li>`)}</ol>`;

export async function render(el) {
  const [{ cart }, { addresses }] = await Promise.all([api('/cart'), api('/me/addresses')]);
  store.setCart(cart);
  const items = cart.items.filter((i) => i.available);
  if (!items.length) {
    mount(el, html`<div class="wrap page">${empty({ title: 'Nothing to check out', text: 'Your cart is empty or its records are no longer available.', action: html`<a class="btn primary" href="#/browse">Browse records</a>` })}</div>`);
    return;
  }
  const def = addresses.find((a) => a.is_default) || addresses[0];
  mount(el, html`<div class="wrap page">
    <h1 style="margin-bottom:18px">Checkout</h1>
    ${steps(0)}
    <div class="checkout">
      <form id="ship" novalidate class="stack" style="--gap:18px">
        <section class="panel"><h2 class="h3" style="margin-bottom:14px">Ship to</h2>
          <div class="stack" style="--gap:10px">
            ${addresses.map((a) => html`<label class="address-option"><input type="radio" name="address_id" value="${a.id}" ${a.id === def?.id ? 'checked' : ''}>
              <span><b>${a.full_name}</b><br><span class="muted">${a.line1}${a.line2 ? `, ${a.line2}` : ''}, ${a.city}, ${a.state} ${a.postal_code}</span></span></label>`)}
            <label class="address-option"><input type="radio" name="address_id" value="new" ${!def ? 'checked' : ''}><span><b>Use a new address</b></span></label>
          </div>
          <div id="new-address" class="form-grid" style="margin-top:16px" ${def ? 'hidden' : ''}>
            <div class="field span-6"><label for="full_name">Full name</label><input class="input" id="full_name" name="full_name" autocomplete="name" value="${store.state.user.display_name}"></div>
            <div class="field span-4"><label for="line1">Street address</label><input class="input" id="line1" name="line1" autocomplete="address-line1"></div>
            <div class="field span-2"><label for="line2">Apt, suite</label><input class="input" id="line2" name="line2" autocomplete="address-line2"></div>
            <div class="field span-3"><label for="city">City</label><input class="input" id="city" name="city" autocomplete="address-level2"></div>
            <div class="field span-1" style="grid-column:span 1"><label for="state">State</label><input class="input" id="state" name="state" maxlength="2" autocomplete="address-level1" style="text-transform:uppercase"></div>
            <div class="field span-2"><label for="postal_code">ZIP code</label><input class="input" id="postal_code" name="postal_code" inputmode="numeric" autocomplete="postal-code"></div>
            <label class="check span-6"><input type="checkbox" name="save_address" checked>Save this address to my account</label>
          </div>
        </section>
        <section class="panel"><h2 class="h3" style="margin-bottom:6px">Review items</h2>
          ${cart.sellers.map((s) => html`<div class="seller-group"><header><b>From ${s.seller_name}</b></header>
            ${items.filter((i) => i.seller_id === s.seller_id).map((i) => html`<div class="cart-line">${thumb(i)}<div><b>${i.title}</b><div class="small muted">${i.artist} · ${FORMAT_LABEL[i.format]} · ${i.media_condition} · Qty ${Math.min(i.quantity, i.stock)}</div>
              ${i.issues.map((m) => html`<div class="small" style="color:var(--warn);font-weight:600">${m}</div>`)}</div><span class="money">${money(i.price_cents * Math.min(i.quantity, i.stock))}</span></div>`)}</div>`)}
        </section>
      </form>
      <aside class="summary panel" id="summary"></aside>
    </div></div>`);

  const form = $('#ship', el);
  const summary = $('#summary', el);
  async function quote() {
    const v = formData(form);
    const body = v.address_id && v.address_id !== 'new' ? { address_id: Number(v.address_id) } : /^[A-Za-z]{2}$/.test(v.state || '') ? { state: v.state.toUpperCase() } : {};
    const { quote: q } = await api('/checkout/quote', { method: 'POST', body });
    mount(summary, html`<h2 class="h3" style="margin-bottom:14px">Order summary</h2>
      <div class="totals"><div><span>Items</span><span>${money(q.subtotal_cents)}</span></div>
        <div><span>Shipping</span><span>${q.shipping_cents ? money(q.shipping_cents) : 'Free'}</span></div>
        <div><span>Sales tax${q.state ? ` (${q.state}, ${q.tax_rate_pct}%)` : ''}</span><span>${q.state ? money(q.tax_cents) : 'Enter address'}</span></div>
        <div class="grand"><span>Total</span><span>${money(q.total_cents)}</span></div></div>
      <button class="btn primary lg block" style="margin-top:18px" data-place>Place order</button>
      <div style="margin-top:14px">${notice(`Placing the order holds these records for ${q.payment_window_minutes} minutes while you pay. If payment is not completed in time, the order expires and the records go back on sale.`)}</div>
      <p class="small muted" style="margin-top:12px">By placing the order you agree to the <a href="#/policies">marketplace policies</a>.</p>`);
  }
  await quote();
  form.addEventListener('change', (e) => {
    if (e.target.name === 'address_id') $('#new-address', el).hidden = e.target.value !== 'new';
    if (e.target.name === 'address_id' || e.target.name === 'state') quote().catch(() => {});
  });
  summary.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-place]');
    if (!btn) return;
    const v = formData(form);
    const body = v.address_id && v.address_id !== 'new'
      ? { address_id: Number(v.address_id) }
      : { address: { full_name: v.full_name, line1: v.line1, line2: v.line2 || null, city: v.city, state: (v.state || '').toUpperCase(), postal_code: v.postal_code }, save_address: !!v.save_address };
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span>Placing order';
    try {
      const { order } = await api('/orders', { method: 'POST', body });
      store.refreshCounts();
      go(`#/orders/${order.id}?pay=1`);
    } catch (err) {
      btn.disabled = false; btn.textContent = 'Place order';
      if (!showFieldErrors(form, err)) toast(err.message, { type: 'error' });
      if (err.code === 'stock_changed') setTimeout(() => go('#/checkout'), 1200);
    }
  });
}
