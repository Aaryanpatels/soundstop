// Buyer orders: history, payment (simulated processor or Stripe Checkout),
// tracking timeline, cancellation within the policy window, delivery
// confirmation and purchase-verified seller reviews.
import { html, raw, mount, $, formData, showFieldErrors } from '../ui/dom.js';
import { api } from '../api.js';
import { store } from '../store.js';
import { go } from '../router.js';
import { thumb, empty, badge, notice, stars } from '../ui/components.js';
import { icon } from '../ui/icons.js';
import { money, FORMAT_LABEL, ORDER_STATUS, ITEM_STATUS, date, dateTime } from '../ui/format.js';
import { toast, confirmDialog, openDialog, withBusy } from '../ui/overlay.js';
import { steps } from './checkout.js';

export async function renderList(el) {
  const { orders } = await api('/orders');
  mount(el, html`<div class="wrap page"><div class="section-head"><h1>Your orders</h1></div>
    ${orders.length ? html`<div class="table-wrap"><table class="data stack">
      <thead><tr><th>Order</th><th>Records</th><th>Placed</th><th>Status</th><th class="r">Total</th></tr></thead>
      <tbody>${orders.map((o) => html`<tr>
        <td class="cell-first"><a href="#/orders/${o.id}"><b class="num">${o.order_number}</b></a></td>
        <td data-l="Records"><span class="clamp-1" style="max-width:36ch;display:block">${(o.items || []).map((i) => `${i.artist} – ${i.title}`).join(', ')}</span></td>
        <td data-l="Placed" class="nowrap">${date(o.created_at)}</td>
        <td data-l="Status">${badge(ORDER_STATUS[o.status])}</td>
        <td data-l="Total" class="r money">${money(o.total_cents)}</td></tr>`)}</tbody></table></div>`
    : empty({ title: 'No orders yet', text: 'When you buy a record it shows up here with tracking.', action: html`<a class="btn primary" href="#/browse">Browse records</a>` })}</div>`);
}

function timelineSteps(o) {
  const live = o.items.filter((i) => i.status !== 'cancelled');
  const ev = (type) => o.events.find((e) => e.type === type);
  const shippedAll = live.length && live.every((i) => ['shipped', 'delivered'].includes(i.status));
  const deliveredAll = live.length && live.every((i) => i.status === 'delivered');
  if (['cancelled', 'expired'].includes(o.status)) {
    return [{ label: 'Order placed', time: o.created_at, state: 'done' },
      { label: o.status === 'expired' ? 'Expired: payment not completed in time' : 'Cancelled', time: o.cancelled_at, state: 'bad', detail: o.cancel_reason }];
  }
  return [
    { label: 'Order placed', time: o.created_at, state: 'done', detail: 'Stock held for you.' },
    { label: 'Payment received', time: o.paid_at, state: o.paid_at ? 'done' : 'now', detail: o.paid_at ? ev('paid')?.message : 'Waiting for payment.' },
    { label: shippedAll ? 'Shipped' : live.some((i) => i.status !== 'pending') ? 'Partly shipped' : 'Seller preparing', time: ev('shipped')?.created_at, state: shippedAll ? 'done' : o.paid_at ? 'now' : '', detail: live.filter((i) => i.tracking_number).map((i) => `${i.seller_name_snapshot}: ${i.carrier} ${i.tracking_number}`).filter((v, i, a) => a.indexOf(v) === i).join(' · ') || 'Sellers ship within their handling time.' },
    { label: 'Delivered', time: deliveredAll ? ev('delivered')?.created_at : null, state: deliveredAll ? 'done' : shippedAll ? 'now' : '', detail: deliveredAll ? 'Enjoy the records.' : 'Delivery is confirmed by tracking or by you.' },
  ];
}

export async function renderDetail(el, { params, query, isCurrent }) {
  let data = await api(`/orders/${params.id}`);
  if (query.stripe_session) {
    try { data = { ...data, ...(await api(`/orders/${params.id}/stripe-confirm`, { method: 'POST', body: { session_id: query.stripe_session } })) }; toast('Payment received through Stripe.', { type: 'ok' }); }
    catch (err) { toast(err.message, { type: 'error' }); }
  }
  const { config } = store.state;
  let timer = null;

  const draw = () => {
    const { order: o, reviews } = data;
    const tl = timelineSteps(o);
    const doneCount = tl.filter((s) => s.state === 'done').length;
    const sellers = [...new Map(o.items.map((i) => [i.seller_id, i.seller_name_snapshot])).entries()];
    const charge = o.payments.find((p) => p.kind === 'charge' && p.status === 'succeeded');
    const refunds = o.payments.filter((p) => p.kind === 'refund');
    mount(el, html`<div class="wrap page">
      <a href="#/orders" class="small muted">${raw(icon('back', 14, 'style="display:inline;vertical-align:-2px"'))} All orders</a>
      <div class="section-head" style="margin-top:10px"><div><h1>Order <span class="num">${o.order_number}</span></h1><p class="muted" style="margin-top:6px">Placed ${dateTime(o.created_at)}</p></div>${badge(ORDER_STATUS[o.status])}</div>
      ${o.status === 'pending_payment' ? steps(2) : ''}
      <div class="checkout">
        <div class="stack" style="--gap:20px">
          ${o.status === 'pending_payment' ? html`<section class="panel" id="pay">
            <div class="panel-head"><h2 class="h3">Pay for your order</h2><span class="timer" id="timer">${raw(icon('clock', 18))}<span>--:--</span></span></div>
            <p class="muted small" style="margin-bottom:14px">Your records are held until the timer runs out. Card details go to the payment processor and are never stored by SoundStop.</p>
            ${o.stripe_enabled ? html`<button class="btn dark lg block" data-stripe>${raw(icon('card'))}Pay ${money(o.total_cents)} with Stripe</button><p class="small muted" style="text-align:center;margin:10px 0">or use a test card below</p>` : ''}
            <form id="card" novalidate class="form-grid">
              <div class="field span-6"><label for="cn">Card number</label><input class="input num" id="cn" name="number" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242" maxlength="23"></div>
              <div class="field span-2"><label for="em">Month</label><input class="input" id="em" name="exp_month" inputmode="numeric" placeholder="MM" maxlength="2" autocomplete="cc-exp-month"></div>
              <div class="field span-2"><label for="ey">Year</label><input class="input" id="ey" name="exp_year" inputmode="numeric" placeholder="YYYY" maxlength="4" autocomplete="cc-exp-year"></div>
              <div class="field span-2"><label for="cvc">Security code</label><input class="input" id="cvc" name="cvc" inputmode="numeric" placeholder="123" maxlength="4" autocomplete="cc-csc"></div>
              <div class="span-6" id="pay-error"></div>
              <button class="btn primary lg span-6" type="submit">Pay ${money(o.total_cents)}</button>
            </form>
            <details style="margin-top:16px"><summary class="small" style="cursor:pointer;font-weight:650">Test cards for the demo processor</summary>
              <div class="testcards" style="margin-top:10px">${(config?.payments?.test_cards || []).map((c) => html`<button type="button" data-card="${c.number}"><span class="num">${c.number.replace(/(\d{4})/g, '$1 ').trim()}</span><span class="${c.outcome === 'approved' ? '' : 'muted'}">${c.outcome.replace(/_/g, ' ')}</span></button>`)}</div></details>
          </section>` : ''}
          <section class="panel">
            <h2 class="h3">Tracking</h2>
            <div class="track" role="progressbar" aria-valuemin="0" aria-valuemax="${tl.length}" aria-valuenow="${doneCount}" aria-label="Order progress"><span style="width:${(doneCount / tl.length) * 100}%"></span></div>
            <ol class="timeline">${tl.map((s) => html`<li class="${s.state}"><span class="mark">${s.state === 'done' ? raw(icon('check', 13)) : s.state === 'bad' ? raw(icon('x', 13)) : ''}</span>
              <div><div class="label">${s.label}</div>${s.detail ? html`<div class="detail">${s.detail}</div>` : ''}</div><span class="when">${s.time ? dateTime(s.time) : ''}</span></li>`)}</ol>
          </section>
          <section class="panel"><h2 class="h3" style="margin-bottom:4px">Items</h2>
            ${sellers.map(([sid, name]) => html`<div class="seller-group"><header><a href="#/seller/${sid}"><b>${name}</b></a></header>
              ${o.items.filter((i) => i.seller_id === sid).map((i) => html`<div class="cart-line">${thumb(i)}
                <div><b>${i.title_snapshot}</b><div class="small muted">${i.artist_snapshot} · ${FORMAT_LABEL[i.format_snapshot]} · ${i.condition_snapshot} · Qty ${i.quantity}</div>
                  <div class="row" style="--gap:8px;margin-top:6px">${badge(ITEM_STATUS[i.status])}
                    ${i.tracking_url ? html`<a class="small" href="${i.tracking_url}" target="_blank" rel="noopener">${i.carrier} ${i.tracking_number}</a>` : ''}
                    ${i.status === 'shipped' && o.buyer_id === store.state.user.id ? html`<button class="btn sm" data-delivered="${i.id}">I received it</button>` : ''}</div>
                  ${i.cancel_reason ? html`<div class="small muted" style="margin-top:4px">${i.cancel_reason}</div>` : ''}</div>
                <span class="money">${money(i.unit_price_cents * i.quantity)}</span></div>`)}
              ${(() => { const r = reviews.find((x) => x.seller_id === sid); if (!r) return ''; return r.review_id ? html`<p class="small muted" style="padding:10px 0">${raw(icon('check', 14, 'style="display:inline;vertical-align:-2px"'))} You reviewed ${name}.</p>`
                : r.can_review ? html`<div style="padding:12px 0"><button class="btn sm" data-review="${sid}" data-name="${name}">${raw(icon('star', 15))}Review ${name}</button></div>` : html`<p class="small muted" style="padding:10px 0">${r.reason}</p>`; })()}
            </div>`)}
          </section>
        </div>
        <aside class="summary stack" style="--gap:16px">
          <div class="panel"><h2 class="h3" style="margin-bottom:12px">Summary</h2>
            <div class="totals"><div><span>Items</span><span>${money(o.subtotal_cents)}</span></div><div><span>Shipping</span><span>${o.shipping_cents ? money(o.shipping_cents) : 'Free'}</span></div>
              <div><span>Tax (${o.ship_to.state}, ${o.tax_rate_pct}%)</span><span>${money(o.tax_cents)}</span></div><div class="grand"><span>Total</span><span>${money(o.total_cents)}</span></div>
              ${refunds.map((r) => html`<div style="color:var(--ok)"><span>Refunded</span><span>−${money(r.amount_cents)}</span></div>`)}</div>
            ${charge ? html`<p class="small muted" style="margin-top:10px">Paid ${charge.card_brand ? `with ${charge.card_brand} ending ${charge.card_last4}` : `through ${charge.provider}`} on ${date(charge.created_at)}</p>` : ''}
          </div>
          <div class="panel"><h2 class="h3" style="margin-bottom:8px">Shipping to</h2><p>${o.ship_to.full_name}<br>${o.ship_to.line1}${o.ship_to.line2 ? `, ${o.ship_to.line2}` : ''}<br>${o.ship_to.city}, ${o.ship_to.state} ${o.ship_to.postal_code}</p></div>
          ${o.can_cancel ? html`<div class="panel"><p class="small muted" style="margin-bottom:10px">${o.status === 'pending_payment' ? 'Changed your mind? Cancel and the records go back on sale.' : `You can cancel until ${dateTime(o.cancel_deadline)} as long as nothing has shipped. You will be refunded in full.`}</p><button class="btn danger block" data-cancel>Cancel order</button></div>`
            : o.cancel_blocked_reason ? html`<p class="small muted">${o.cancel_blocked_reason}</p>` : ''}
        </aside>
      </div></div>`);
    startTimer();
  };

  function startTimer() {
    clearInterval(timer);
    const o = data.order;
    if (o.status !== 'pending_payment' || !o.payment_due_at) return;
    const t = $('#timer span', el);
    const tick = async () => {
      const left = Math.max(0, new Date(o.payment_due_at) - Date.now());
      if (t) t.textContent = `${String(Math.floor(left / 60000)).padStart(2, '0')}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')} left`;
      if (left <= 0) { clearInterval(timer); data = await api(`/orders/${params.id}`); if (isCurrent()) draw(); }
    };
    tick();
    timer = setInterval(tick, 1000);
  }

  const refresh = async () => { data = await api(`/orders/${params.id}`); draw(); store.refreshCounts(); };
  draw();
  if (query.pay && data.order.status === 'pending_payment') setTimeout(() => $('#cn', el)?.focus(), 100);

  el.addEventListener('input', (e) => {
    if (e.target.name === 'number') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
  });
  el.addEventListener('submit', async (e) => {
    if (e.target.id !== 'card') return;
    e.preventDefault();
    const form = e.target;
    const btn = form.querySelector('[type=submit]');
    const v = formData(form);
    $('#pay-error', el).innerHTML = '';
    await withBusy(btn, async () => {
      try {
        const out = await api(`/orders/${params.id}/pay`, { method: 'POST', body: { ...v, number: v.number.replace(/\s/g, '') } });
        data.order = out.order;
        toast('Payment approved. The sellers have been told to ship.', { type: 'ok' });
        await refresh();
      } catch (err) {
        if (!showFieldErrors(form, err)) mount($('#pay-error', el), notice(err.message, err.status === 503 ? 'warn' : 'danger'));
        if (err.code === 'conflict') await refresh();
      }
    }).catch(() => {});
  });
  el.addEventListener('click', async (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.card) {
      const f = $('#card', el);
      f.number.value = t.dataset.card.replace(/(\d{4})(?=\d)/g, '$1 ');
      f.exp_month.value = '12'; f.exp_year.value = String(new Date().getFullYear() + 3); f.cvc.value = '123';
      f.querySelector('[type=submit]').focus();
    } else if (t.matches('[data-stripe]')) {
      await withBusy(t, async () => { const { url } = await api(`/orders/${params.id}/stripe-session`, { method: 'POST' }); location.href = url; });
    } else if (t.matches('[data-cancel]')) {
      const ok = await confirmDialog({ title: 'Cancel this order?', message: data.order.status === 'paid' ? `You will be refunded ${money(data.order.total_cents)} and the records go back on sale.` : 'The records will go back on sale.', confirmLabel: 'Cancel order', danger: true });
      if (ok) await withBusy(t, async () => { await api(`/orders/${params.id}/cancel`, { method: 'POST', body: {} }); toast('Order cancelled.', { type: 'ok' }); await refresh(); });
    } else if (t.dataset.delivered) {
      await withBusy(t, async () => { await api(`/orders/${params.id}/items/${t.dataset.delivered}/delivered`, { method: 'POST' }); toast('Marked as delivered. You can now review the seller.', { type: 'ok' }); await refresh(); });
    } else if (t.dataset.review) {
      await openDialog({
        title: `Review ${t.dataset.name}`,
        submitLabel: 'Post review',
        body: String(html`<div class="stack" style="--gap:14px"><div class="field"><span class="label-text">Rating</span>
          <div class="star-input" role="group" aria-label="Rating">${[1, 2, 3, 4, 5].map((n) => html`<button type="button" data-star="${n}" aria-label="${n} star${n > 1 ? 's' : ''}" aria-pressed="false">${raw(icon('star', 26, 'fill="currentColor"'))}</button>`)}</div></div>
          <div class="field"><label for="rv">What was it like buying from this seller?</label><textarea class="textarea" id="rv" name="comment" maxlength="1500" placeholder="Grading accuracy, packaging, shipping speed"></textarea></div></div>`),
        onSubmit: async (form) => {
          const rating = form.querySelectorAll('[data-star][aria-pressed=true]').length;
          if (!rating) { toast('Choose a star rating.', { type: 'error' }); return false; }
          try {
            await api('/reviews', { method: 'POST', body: { order_id: Number(params.id), seller_id: Number(t.dataset.review), rating, comment: form.comment.value } });
            toast('Review posted. Thanks for helping other collectors.', { type: 'ok' });
            await refresh();
          } catch (err) { if (!showFieldErrors(form, err)) toast(err.message, { type: 'error' }); return false; }
        },
      });
    }
  });
  // Star picker inside the review dialog (dialog is outside `el`).
  const onStar = (e) => {
    const b = e.target.closest('[data-star]');
    if (!b) return;
    const n = Number(b.dataset.star);
    b.parentElement.querySelectorAll('[data-star]').forEach((s) => s.setAttribute('aria-pressed', String(Number(s.dataset.star) <= n)));
  };
  document.addEventListener('click', onStar);
  return () => { clearInterval(timer); document.removeEventListener('click', onStar); };
}
void go; void stars;
