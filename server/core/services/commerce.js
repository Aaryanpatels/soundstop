// Cart, checkout, payment, order lifecycle and seller fulfillment.
import { badRequest, conflict, forbidden, notFound, policyViolation, HttpError } from '../http.js';
import { quoteOrder, validateTracking, trackingUrl } from '../pricing.js';
import { simulatedCharge } from './payments.js';
import { notify } from './community.js';

const money = (c) => `$${(c / 100).toFixed(2)}`;

// ── Cart ────────────────────────────────────────────────────────────────────

async function activeCartId(db, userId, create = true) {
  const { rows } = await db.query(`SELECT id FROM carts WHERE user_id = $1 AND status = 'active'`, [userId]);
  if (rows[0]) return rows[0].id;
  if (!create) return null;
  const ins = await db.query(`INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING id`, [userId]);
  return ins.rows[0]?.id ?? (await activeCartId(db, userId, false));
}

/** Cart with live availability checks; each problem is explained per line. */
export async function getCart({ db, policies }, user) {
  const pol = await policies.all();
  const cartId = await activeCartId(db, user.id, false);
  if (!cartId) return emptyCart();
  const { rows } = await db.query(
    `SELECT ci.id, ci.product_id, ci.quantity, ci.price_cents_at_add, ci.added_at,
            p.title, p.artist, p.format, p.media_condition, p.sleeve_condition, p.price_cents, p.quantity AS stock,
            p.status, p.cover_url, p.release_year, s.id AS seller_id, s.shop_name AS seller_name, s.user_id AS seller_user_id, u.status AS seller_status
     FROM cart_items ci JOIN products p ON p.id = ci.product_id
     JOIN seller_profiles s ON s.id = p.seller_id JOIN users u ON u.id = s.user_id
     WHERE ci.cart_id = $1 ORDER BY s.shop_name, ci.added_at`, [cartId]);
  const items = rows.map((r) => {
    const issues = [];
    let available = true;
    if (r.status !== 'active' || r.seller_status !== 'active') { issues.push('No longer available.'); available = false; }
    else if (r.stock < r.quantity) {
      if (r.stock === 0) { issues.push('Sold out.'); available = false; }
      else issues.push(`Only ${r.stock} left; quantity will be reduced at checkout.`);
    }
    if (r.price_cents !== r.price_cents_at_add) issues.push(`Price changed from ${money(r.price_cents_at_add)} to ${money(r.price_cents)}.`);
    const { seller_user_id, seller_status, ...rest } = r;
    return { ...rest, available, issues, line_total_cents: r.price_cents * Math.min(r.quantity, r.stock) };
  });
  const ok = items.filter((i) => i.available);
  const quote = quoteOrder(ok.map((i) => ({ seller_id: i.seller_id, format: i.format, quantity: Math.min(i.quantity, i.stock), unit_price_cents: i.price_cents })), pol, null);
  const sellers = [...new Map(items.map((i) => [i.seller_id, { seller_id: i.seller_id, seller_name: i.seller_name }])).values()].map((s) => {
    const sub = ok.filter((i) => i.seller_id === s.seller_id).reduce((a, i) => a + i.line_total_cents, 0);
    return {
      ...s,
      subtotal_cents: sub,
      shipping_cents: quote.shipping_by_seller[s.seller_id] ?? 0,
      free_shipping_gap_cents: pol.free_shipping_threshold_cents > 0 ? Math.max(0, pol.free_shipping_threshold_cents - sub) : null,
    };
  });
  return {
    id: cartId,
    items,
    sellers,
    item_count: items.reduce((a, i) => a + i.quantity, 0),
    subtotal_cents: quote.subtotal_cents,
    shipping_cents: quote.shipping_cents,
    estimated_total_cents: quote.subtotal_cents + quote.shipping_cents,
    max_per_listing: pol.cart_item_max_qty,
  };
}
const emptyCart = () => ({ id: null, items: [], sellers: [], item_count: 0, subtotal_cents: 0, shipping_cents: 0, estimated_total_cents: 0 });

export async function addToCart(deps, user, { product_id, quantity }) {
  const { db, policies } = deps;
  const pol = await policies.all();
  const { rows } = await db.query(
    `SELECT p.*, s.user_id AS seller_user_id FROM products p JOIN seller_profiles s ON s.id = p.seller_id WHERE p.id = $1`, [product_id]);
  const p = rows[0];
  if (!p || !['active', 'sold_out'].includes(p.status)) throw notFound('Listing');
  if (p.seller_user_id === user.id) throw forbidden('You cannot buy your own listing.');
  if (p.status === 'sold_out' || p.quantity === 0) throw conflict('This record just sold out.');
  const cartId = await activeCartId(db, user.id);
  const { rows: existing } = await db.query('SELECT quantity FROM cart_items WHERE cart_id = $1 AND product_id = $2', [cartId, product_id]);
  const newQty = (existing[0]?.quantity || 0) + quantity;
  if (newQty > pol.cart_item_max_qty) throw policyViolation(`You can buy up to ${pol.cart_item_max_qty} copies of one listing.`, 'cart_item_max_qty');
  if (newQty > p.quantity) throw conflict(`Only ${p.quantity} ${p.quantity === 1 ? 'copy is' : 'copies are'} available.`);
  await db.query(
    `INSERT INTO cart_items (cart_id, product_id, quantity, price_cents_at_add) VALUES ($1,$2,$3,$4)
     ON CONFLICT (cart_id, product_id) DO UPDATE SET quantity = $3, price_cents_at_add = $4, added_at = now()`,
    [cartId, product_id, newQty, p.price_cents]);
  await db.query('UPDATE carts SET updated_at = now() WHERE id = $1', [cartId]);
  return getCart(deps, user);
}

export async function updateCartItem(deps, user, itemId, quantity) {
  const { db, policies } = deps;
  const pol = await policies.all();
  const cartId = await activeCartId(db, user.id, false);
  const { rows } = await db.query(
    `SELECT ci.id, p.quantity AS stock FROM cart_items ci JOIN products p ON p.id = ci.product_id WHERE ci.id = $1 AND ci.cart_id = $2`, [itemId, cartId]);
  if (!rows[0]) throw notFound('Cart item');
  if (quantity > pol.cart_item_max_qty) throw policyViolation(`You can buy up to ${pol.cart_item_max_qty} copies of one listing.`, 'cart_item_max_qty');
  if (quantity > rows[0].stock) throw conflict(`Only ${rows[0].stock} available.`);
  await db.query('UPDATE cart_items SET quantity = $1 WHERE id = $2', [quantity, itemId]);
  return getCart(deps, user);
}

export async function removeCartItem(deps, user, itemId) {
  const cartId = await activeCartId(deps.db, user.id, false);
  await deps.db.query('DELETE FROM cart_items WHERE id = $1 AND cart_id = $2', [itemId, cartId]);
  return getCart(deps, user);
}

// ── Checkout ────────────────────────────────────────────────────────────────

async function resolveAddress(db, userId, { address_id, address }) {
  if (address_id) {
    const { rows } = await db.query('SELECT * FROM addresses WHERE id = $1 AND user_id = $2', [address_id, userId]);
    if (!rows[0]) throw notFound('Address');
    const a = rows[0];
    return { full_name: a.full_name, line1: a.line1, line2: a.line2, city: a.city, state: a.state, postal_code: a.postal_code, country: a.country };
  }
  if (address) return { ...address, state: address.state.toUpperCase(), country: 'US' };
  throw badRequest('Choose a shipping address.');
}

export async function quoteCheckout(deps, user, { address_id, address, state }) {
  const cart = await getCart(deps, user);
  const pol = await deps.policies.all();
  const shipState = state || (address_id || address ? (await resolveAddress(deps.db, user.id, { address_id, address })).state : null);
  const lines = cart.items.filter((i) => i.available).map((i) => ({ seller_id: i.seller_id, format: i.format, quantity: Math.min(i.quantity, i.stock), unit_price_cents: i.price_cents }));
  const q = quoteOrder(lines, pol, shipState);
  return { ...q, state: shipState, payment_window_minutes: pol.payment_window_minutes };
}

function orderNumber() {
  const t = Date.now().toString(36).toUpperCase().slice(-5);
  const r = Math.random().toString(36).toUpperCase().slice(2, 5);
  return `SS-${t}${r}`;
}

/**
 * Place an order from the cart. In one transaction: re-validate every line,
 * atomically decrement stock (no overselling under concurrency), snapshot
 * items, and hold the stock until the payment window closes.
 */
export async function placeOrder(deps, user, { address_id, address, save_address }) {
  const { db, policies } = deps;
  const pol = await policies.all();
  const shipTo = await resolveAddress(db, user.id, { address_id, address });
  const cartId = await activeCartId(db, user.id, false);
  if (!cartId) throw badRequest('Your cart is empty.');

  const order = await db.tx(async (tx) => {
    const { rows: items } = await tx.query(
      `SELECT ci.product_id, ci.quantity, p.title, p.artist, p.format, p.media_condition, p.price_cents,
              s.id AS seller_id, s.shop_name, s.user_id AS seller_user_id
       FROM cart_items ci JOIN products p ON p.id = ci.product_id JOIN seller_profiles s ON s.id = p.seller_id
       JOIN users u ON u.id = s.user_id
       WHERE ci.cart_id = $1 AND p.status = 'active' AND u.status = 'active' ORDER BY ci.id`, [cartId]);
    if (!items.length) {
      const { rows: any } = await tx.query('SELECT count(*)::int AS n FROM cart_items WHERE cart_id = $1', [cartId]);
      if (any[0].n > 0) throw new HttpError(409, 'stock_changed', 'Everything in your cart sold out or became unavailable. Review your cart and try again.');
      throw badRequest('Your cart is empty.');
    }
    if (items.some((i) => i.seller_user_id === user.id)) throw forbidden('You cannot buy your own listing.');

    const lines = [];
    const shortages = [];
    for (const i of items) {
      // Conditional decrement: succeeds only if enough stock remains right now.
      const { rows } = await tx.query(
        `UPDATE products SET quantity = quantity - $1,
           status = CASE WHEN quantity - $1 = 0 THEN 'sold_out'::listing_status ELSE status END, updated_at = now()
         WHERE id = $2 AND status = 'active' AND quantity >= $1 RETURNING quantity`, [i.quantity, i.product_id]);
      if (!rows.length) { shortages.push(`${i.artist} – ${i.title}`); continue; }
      lines.push(i);
    }
    if (shortages.length) {
      throw new HttpError(409, 'stock_changed', `Some records sold out while you were checking out: ${shortages.join(', ')}. Review your cart and try again.`, { items: shortages });
    }
    const q = quoteOrder(lines.map((l) => ({ seller_id: l.seller_id, format: l.format, quantity: l.quantity, unit_price_cents: l.price_cents })), pol, shipTo.state);
    const due = new Date(Date.now() + pol.payment_window_minutes * 60000);
    const { rows: o } = await tx.query(
      `INSERT INTO orders (order_number, buyer_id, subtotal_cents, shipping_cents, tax_cents, total_cents, tax_rate_pct, ship_to, payment_due_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [orderNumber(), user.id, q.subtotal_cents, q.shipping_cents, q.tax_cents, q.total_cents, q.tax_rate_pct, JSON.stringify(shipTo), due]);
    // Allocate each seller's shipping to their first line so per-seller payouts are exact.
    const shippingAssigned = new Set();
    for (let idx = 0; idx < lines.length; idx++) {
      const l = lines[idx];
      const ship = shippingAssigned.has(l.seller_id) ? 0 : q.shipping_by_seller[l.seller_id];
      shippingAssigned.add(l.seller_id);
      await tx.query(
        `INSERT INTO order_items (order_id, product_id, seller_id, title_snapshot, artist_snapshot, format_snapshot, condition_snapshot,
           seller_name_snapshot, unit_price_cents, quantity, shipping_cents, commission_cents)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [o[0].id, l.product_id, l.seller_id, l.title, l.artist, l.format, l.media_condition, l.shop_name, l.price_cents, l.quantity, ship, q.commission_cents[idx]]);
    }
    await tx.query(`INSERT INTO order_events (order_id, type, message) VALUES ($1,'placed',$2)`,
      [o[0].id, `Order placed. Stock is held until ${due.toISOString()}.`]);
    await tx.query(`DELETE FROM cart_items WHERE cart_id = $1 AND product_id = ANY($2)`, [cartId, lines.map((l) => l.product_id)]);
    if (save_address && address) {
      await tx.query(`INSERT INTO addresses (user_id, full_name, line1, line2, city, state, postal_code, is_default)
        VALUES ($1,$2,$3,$4,$5,$6,$7, NOT EXISTS (SELECT 1 FROM addresses WHERE user_id = $1))`,
        [user.id, shipTo.full_name, shipTo.line1, shipTo.line2 || null, shipTo.city, shipTo.state, shipTo.postal_code]);
    }
    return o[0];
  });
  return getOrder(deps, user, order.id);
}

async function markPaid(deps, orderId, { provider, ref, brand, last4, amount }) {
  const { db } = deps;
  const done = await db.tx(async (tx) => {
    const { rows } = await tx.query(
      `UPDATE orders SET status = 'paid', paid_at = now(), payment_due_at = NULL, updated_at = now()
       WHERE id = $1 AND status = 'pending_payment' RETURNING *`, [orderId]);
    if (!rows.length) return null; // already paid (idempotent for webhooks)
    await tx.query(`INSERT INTO payments (order_id, provider, provider_ref, amount_cents, status, card_brand, card_last4)
      VALUES ($1,$2,$3,$4,'succeeded',$5,$6)`, [orderId, provider, ref, amount, brand || null, last4 || null]);
    await tx.query(`INSERT INTO order_events (order_id, type, message) VALUES ($1,'paid',$2)`,
      [orderId, `Payment of ${money(amount)} received${brand ? ` (${brand} ending ${last4})` : ''}.`]);
    return rows[0];
  });
  if (done) {
    const { rows: sellers } = await db.query(
      `SELECT s.user_id, string_agg(oi.artist_snapshot || ' – ' || oi.title_snapshot, ', ') AS items
       FROM order_items oi JOIN seller_profiles s ON s.id = oi.seller_id WHERE oi.order_id = $1 GROUP BY s.user_id`, [orderId]);
    const pol = await deps.policies.all();
    for (const s of sellers) {
      await notify(db, s.user_id, { type: 'sale', title: `New sale on order ${done.order_number}`, body: `${s.items}. Ship within ${pol.seller_ship_deadline_days} days.`, link: '#/sell/orders' });
    }
    await notify(db, done.buyer_id, { type: 'order_paid', title: `Order ${done.order_number} confirmed`, body: 'Sellers have been told to ship your records.', link: `#/orders/${orderId}` });
  }
  return done;
}

export async function payOrder(deps, user, orderId, card) {
  const { db } = deps;
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1', [orderId]);
  const o = rows[0];
  if (!o || o.buyer_id !== user.id) throw notFound('Order');
  if (o.status !== 'pending_payment') throw conflict(o.status === 'expired' ? 'The payment window closed and this order expired. Add the records to your cart again.' : 'This order is already paid or closed.');
  if (new Date(o.payment_due_at) < new Date()) {
    await expireOrder(deps, o.id);
    throw conflict('The payment window closed and this order expired. Add the records to your cart again.');
  }
  const result = simulatedCharge(card, o.total_cents);
  // Card details that fail local checks never reach the processor, so no payment attempt is recorded.
  if (!result.ok && ['invalid_number', 'invalid_cvc'].includes(result.code)) {
    throw new HttpError(422, result.code, result.message, { field: result.code === 'invalid_cvc' ? 'cvc' : 'number' });
  }
  if (!result.ok) {
    await db.query(`INSERT INTO payments (order_id, provider, amount_cents, status, card_brand, card_last4, failure_reason)
      VALUES ($1,'simulated',$2,'failed',$3,$4,$5)`, [o.id, o.total_cents, result.brand || null, result.last4 || null, result.code]);
    await db.query(`INSERT INTO order_events (order_id, type, message) VALUES ($1,'payment_failed',$2)`, [o.id, `Payment failed: ${result.message}`]);
    const status = result.code === 'processor_unavailable' ? 503 : 402;
    throw new HttpError(status, result.code, result.message, { order_id: o.id, payment_due_at: o.payment_due_at });
  }
  await markPaid(deps, o.id, { provider: 'simulated', ref: result.ref, brand: result.brand, last4: result.last4, amount: o.total_cents });
  return getOrder(deps, user, o.id);
}

export async function startStripeCheckout(deps, user, orderId, baseUrl) {
  if (!deps.stripe) throw badRequest('Stripe is not configured on this server. Use the built-in test card form.');
  const o = await getOrder(deps, user, orderId);
  if (o.status !== 'pending_payment') throw conflict('This order is already paid or closed.');
  const session = await deps.stripe.createCheckoutSession(o, baseUrl);
  await deps.db.query(`INSERT INTO payments (order_id, provider, provider_ref, amount_cents, status) VALUES ($1,'stripe',$2,$3,'pending')`, [o.id, session.id, o.total_cents]);
  return { url: session.url, session_id: session.id };
}

export async function confirmStripeSession(deps, user, orderId, sessionId) {
  if (!deps.stripe) throw badRequest('Stripe is not configured.');
  const s = await deps.stripe.retrieveSession(sessionId);
  if (String(s.client_reference_id) !== String(orderId)) throw badRequest('That payment session belongs to another order.');
  if (s.payment_status === 'paid') {
    await markPaid(deps, Number(orderId), { provider: 'stripe', ref: s.payment_intent, amount: s.amount_total });
  }
  return getOrder(deps, user, orderId);
}

/** Stripe webhook (idempotent via stripe_webhook_events). */
export async function handleStripeEvent(deps, event) {
  const ins = await deps.db.query('INSERT INTO stripe_webhook_events (id, type, payload) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING RETURNING id',
    [event.id, event.type, JSON.stringify(event)]);
  if (!ins.rows.length) return { duplicate: true };
  if (event.type === 'checkout.session.completed' && event.data.object.payment_status === 'paid') {
    const s = event.data.object;
    await markPaid(deps, Number(s.client_reference_id), { provider: 'stripe', ref: s.payment_intent, amount: s.amount_total });
  }
  return { received: true };
}

// ── Orders (buyer) ──────────────────────────────────────────────────────────

function deriveStatus(items, current) {
  if (['pending_payment', 'expired'].includes(current)) return current;
  const live = items.filter((i) => i.status !== 'cancelled');
  if (!live.length) return 'cancelled';
  if (live.every((i) => i.status === 'delivered')) return 'completed';
  if (live.some((i) => i.status === 'shipped' || i.status === 'delivered')) return 'in_fulfillment';
  return 'paid';
}

export async function refreshOrderStatus(db, orderId) {
  const { rows: o } = await db.query('SELECT status FROM orders WHERE id = $1', [orderId]);
  const { rows: items } = await db.query('SELECT status FROM order_items WHERE order_id = $1', [orderId]);
  const next = deriveStatus(items, o[0].status);
  if (next !== o[0].status) {
    await db.query(`UPDATE orders SET status = $1, updated_at = now() ${next === 'cancelled' ? ', cancelled_at = now()' : ''} WHERE id = $2`, [next, orderId]);
  }
  return next;
}

export async function listOrders({ db }, user) {
  const { rows } = await db.query(
    `SELECT o.id, o.order_number, o.status, o.total_cents, o.created_at, o.paid_at, o.payment_due_at,
       (SELECT count(*)::int FROM order_items WHERE order_id = o.id) AS item_count,
       (SELECT json_agg(json_build_object('title', title_snapshot, 'artist', artist_snapshot, 'format', format_snapshot, 'status', status) ORDER BY id)
          FROM order_items WHERE order_id = o.id) AS items
     FROM orders o WHERE o.buyer_id = $1 ORDER BY o.created_at DESC`, [user.id]);
  return rows;
}

export async function getOrder(deps, user, orderId) {
  const { db, policies } = deps;
  const { rows } = await db.query('SELECT * FROM orders WHERE id = $1', [orderId]);
  const o = rows[0];
  const isSellerOnOrder = user.seller_id && (await db.query('SELECT 1 FROM order_items WHERE order_id = $1 AND seller_id = $2', [orderId, user.seller_id])).rows.length;
  if (!o || (o.buyer_id !== user.id && user.role !== 'admin' && !isSellerOnOrder)) throw notFound('Order');
  const pol = await policies.all();
  const [{ rows: items }, { rows: events }, { rows: payments }] = await Promise.all([
    db.query(`SELECT oi.*, p.cover_url FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1 ORDER BY oi.id`, [orderId]),
    db.query('SELECT * FROM order_events WHERE order_id = $1 ORDER BY created_at, id', [orderId]),
    db.query('SELECT id, provider, kind, amount_cents, status, card_brand, card_last4, failure_reason, created_at FROM payments WHERE order_id = $1 ORDER BY id', [orderId]),
  ]);
  items.forEach((i) => { i.tracking_url = i.tracking_number ? trackingUrl(i.carrier, i.tracking_number) : null; });
  const anyShipped = items.some((i) => ['shipped', 'delivered'].includes(i.status));
  const cancelDeadline = o.paid_at ? new Date(new Date(o.paid_at).getTime() + pol.cancel_window_hours * 3600e3) : null;
  const canCancel = o.buyer_id === user.id && (o.status === 'pending_payment' || (o.status === 'paid' && !anyShipped && cancelDeadline > new Date()));
  return {
    ...o,
    items,
    events,
    payments,
    can_cancel: canCancel,
    cancel_deadline: cancelDeadline,
    cancel_blocked_reason: canCancel ? null
      : anyShipped ? 'An item has already shipped, so the order can no longer be cancelled.'
      : o.status === 'paid' ? `The ${pol.cancel_window_hours}-hour cancellation window has closed. Contact the seller.` : null,
    stripe_enabled: !!deps.stripe,
  };
}

async function refund(deps, orderId, amount, reason) {
  if (amount <= 0) return;
  const { db } = deps;
  const { rows } = await db.query(`SELECT * FROM payments WHERE order_id = $1 AND kind = 'charge' AND status = 'succeeded' ORDER BY id DESC LIMIT 1`, [orderId]);
  const charge = rows[0];
  if (!charge) return;
  let ref = `sim_re_${Date.now().toString(36)}`;
  if (charge.provider === 'stripe' && deps.stripe) ref = (await deps.stripe.refund(charge.provider_ref, amount)).id;
  await db.query(`INSERT INTO payments (order_id, provider, kind, provider_ref, amount_cents, status, card_brand, card_last4)
    VALUES ($1,$2,'refund',$3,$4,'refunded',$5,$6)`, [orderId, charge.provider, ref, amount, charge.card_brand, charge.card_last4]);
  await db.query(`INSERT INTO order_events (order_id, type, message) VALUES ($1,'refund',$2)`, [orderId, `Refunded ${money(amount)}: ${reason}`]);
}

async function restock(db, productId, qty) {
  if (!productId) return;
  await db.query(
    `UPDATE products SET quantity = quantity + $1,
       status = CASE WHEN status = 'sold_out' THEN 'active'::listing_status ELSE status END, updated_at = now() WHERE id = $2`, [qty, productId]);
}

export async function cancelOrder(deps, user, orderId, reason = 'Cancelled by buyer') {
  const o = await getOrder(deps, user, orderId);
  if (o.buyer_id !== user.id) throw forbidden('Only the buyer can cancel this order.');
  if (!o.can_cancel) throw policyViolation(o.cancel_blocked_reason || 'This order can no longer be cancelled.', 'cancel_window_hours');
  const wasPaid = o.status === 'paid';
  await deps.db.tx(async (tx) => {
    for (const i of o.items) if (i.status === 'pending') await restock(tx, i.product_id, i.quantity);
    await tx.query(`UPDATE order_items SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2 WHERE order_id = $1 AND status = 'pending'`, [orderId, reason]);
    await tx.query(`UPDATE orders SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2, payment_due_at = NULL, updated_at = now() WHERE id = $1`, [orderId, reason]);
    await tx.query(`INSERT INTO order_events (order_id, type, message) VALUES ($1,'cancelled',$2)`, [orderId, `Order cancelled: ${reason}.`]);
    if (wasPaid) await refund({ ...deps, db: tx }, orderId, o.total_cents, 'order cancelled');
  });
  if (wasPaid) {
    const sellers = [...new Set(o.items.map((i) => i.seller_id))];
    for (const sid of sellers) {
      const { rows } = await deps.db.query('SELECT user_id FROM seller_profiles WHERE id = $1', [sid]);
      await notify(deps.db, rows[0].user_id, { type: 'order_cancelled', title: `Order ${o.order_number} was cancelled by the buyer`, body: 'Do not ship it. The stock is back on sale.', link: '#/sell/orders' });
    }
  }
  return getOrder(deps, user, orderId);
}

export async function expireOrder(deps, orderId) {
  const { db } = deps;
  return db.tx(async (tx) => {
    const { rows } = await tx.query(`UPDATE orders SET status = 'expired', cancelled_at = now(), cancel_reason = 'Payment not completed in time', payment_due_at = NULL, updated_at = now()
      WHERE id = $1 AND status = 'pending_payment' RETURNING buyer_id, order_number`, [orderId]);
    if (!rows.length) return false;
    const { rows: items } = await tx.query(`SELECT product_id, quantity FROM order_items WHERE order_id = $1`, [orderId]);
    for (const i of items) await restock(tx, i.product_id, i.quantity);
    await tx.query(`UPDATE order_items SET status = 'cancelled', cancelled_at = now(), cancel_reason = 'Payment window expired' WHERE order_id = $1`, [orderId]);
    await tx.query(`INSERT INTO order_events (order_id, type, message) VALUES ($1,'expired','Payment window closed. The records went back on sale.')`, [orderId]);
    await notify(tx, rows[0].buyer_id, { type: 'order_expired', title: `Order ${rows[0].order_number} expired`, body: 'Payment was not completed in time, so the records went back on sale.', link: `#/orders/${orderId}` });
    return true;
  });
}

export async function confirmDelivery(deps, user, orderId, itemId) {
  const { db } = deps;
  const { rows } = await db.query(
    `SELECT oi.*, o.buyer_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = $1 AND oi.order_id = $2`, [itemId, orderId]);
  const i = rows[0];
  if (!i || i.buyer_id !== user.id) throw notFound('Order item');
  if (i.status !== 'shipped') throw conflict('Only shipped items can be marked delivered.');
  await deliverItem(db, i, 'Buyer confirmed delivery.');
  return getOrder(deps, user, orderId);
}

export async function deliverItem(db, item, message) {
  await db.query(`UPDATE order_items SET status = 'delivered', delivered_at = now() WHERE id = $1 AND status = 'shipped'`, [item.id]);
  await db.query(`INSERT INTO order_events (order_id, order_item_id, type, message) VALUES ($1,$2,'delivered',$3)`,
    [item.order_id, item.id, `${item.artist_snapshot} – ${item.title_snapshot}: ${message}`]);
  await refreshOrderStatus(db, item.order_id);
}

// ── Fulfillment (seller) ────────────────────────────────────────────────────

export async function sellerOrders({ db, policies }, seller, { status } = {}) {
  const pol = await policies.all();
  const vals = [seller.seller_id];
  let filter = '';
  if (status) { vals.push(status); filter = `AND oi.status = $${vals.length}`; }
  const { rows } = await db.query(
    `SELECT oi.*, o.order_number, o.paid_at, o.ship_to, o.status AS order_status, u.display_name AS buyer_name
     FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN users u ON u.id = o.buyer_id
     WHERE oi.seller_id = $1 AND o.status NOT IN ('pending_payment','expired') ${filter}
     ORDER BY (oi.status = 'pending') DESC, o.paid_at DESC NULLS LAST`, vals);
  const deadlineMs = pol.seller_ship_deadline_days * 864e5;
  return rows.map((r) => {
    const due = r.paid_at ? new Date(new Date(r.paid_at).getTime() + deadlineMs) : null;
    return {
      ...r,
      ship_by: due,
      overdue: r.status === 'pending' && due && due < new Date(),
      payout_cents: r.unit_price_cents * r.quantity + r.shipping_cents - r.commission_cents,
      tracking_url: r.tracking_number ? trackingUrl(r.carrier, r.tracking_number) : null,
    };
  });
}

export async function shipItem(deps, seller, itemId, { carrier, tracking_number }) {
  const { db } = deps;
  const err = validateTracking(carrier, tracking_number);
  if (err) throw badRequest(err);
  const { rows } = await db.query(
    `SELECT oi.*, o.buyer_id, o.order_number, o.status AS order_status FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = $1`, [itemId]);
  const i = rows[0];
  if (!i || i.seller_id !== seller.seller_id) throw notFound('Order item');
  if (i.status !== 'pending' || !['paid', 'in_fulfillment'].includes(i.order_status)) throw conflict('This item is not waiting to be shipped.');
  const t = tracking_number.replace(/\s+/g, '').toUpperCase();
  await db.tx(async (tx) => {
    // Ship every pending item of this seller in the same order in one package.
    const { rows: shipped } = await tx.query(
      `UPDATE order_items SET status = 'shipped', carrier = $1, tracking_number = $2, shipped_at = now()
       WHERE order_id = $3 AND seller_id = $4 AND status = 'pending' RETURNING id, artist_snapshot, title_snapshot`, [carrier, t, i.order_id, seller.seller_id]);
    for (const s of shipped) {
      await tx.query(`INSERT INTO order_events (order_id, order_item_id, type, message) VALUES ($1,$2,'shipped',$3)`,
        [i.order_id, s.id, `${s.artist_snapshot} – ${s.title_snapshot} shipped by ${seller.shop_name} via ${carrier} (${t}).`]);
    }
    await refreshOrderStatus(tx, i.order_id);
  });
  await notify(db, i.buyer_id, { type: 'shipped', title: `Your records from ${seller.shop_name} shipped`, body: `${carrier} tracking ${t}`, link: `#/orders/${i.order_id}` });
  return { ok: true };
}

export async function sellerCancelItem(deps, seller, itemId, reason) {
  const { db } = deps;
  const { rows } = await db.query(
    `SELECT oi.*, o.buyer_id, o.order_number FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.id = $1`, [itemId]);
  const i = rows[0];
  if (!i || i.seller_id !== seller.seller_id) throw notFound('Order item');
  if (i.status !== 'pending') throw conflict('Only items that have not shipped can be cancelled.');
  await db.tx(async (tx) => {
    await tx.query(`UPDATE order_items SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2 WHERE id = $1`, [itemId, reason]);
    // Refund item + its share of shipping + proportional tax.
    const { rows: o } = await tx.query('SELECT tax_rate_pct FROM orders WHERE id = $1', [i.order_id]);
    const base = i.unit_price_cents * i.quantity + i.shipping_cents;
    const amount = base + Math.round((base * o[0].tax_rate_pct) / 100);
    await tx.query(`INSERT INTO order_events (order_id, order_item_id, type, message) VALUES ($1,$2,'item_cancelled',$3)`,
      [i.order_id, i.id, `${seller.shop_name} cancelled ${i.artist_snapshot} – ${i.title_snapshot}: ${reason}`]);
    await refund({ ...deps, db: tx }, i.order_id, amount, `${i.artist_snapshot} – ${i.title_snapshot} cancelled by seller`);
    await refreshOrderStatus(tx, i.order_id);
  });
  await notify(db, i.buyer_id, { type: 'item_cancelled', title: `${seller.shop_name} cancelled an item on ${i.order_number}`, body: `${reason}. You have been refunded.`, link: `#/orders/${i.order_id}` });
  return { ok: true };
}
