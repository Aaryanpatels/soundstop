// End-to-end API tests: each `describe` maps to requirements in docs/REQUIREMENTS.md.
import { describe, it, expect, beforeAll } from 'vitest';
import { setup, CARD_OK, card, buyableProduct } from './helpers.js';
import { runJobs } from '../server/core/jobs.js';

let t;
beforeAll(async () => { t = await setup(); });

describe('System and catalog (REQ-1, REQ-2)', () => {
  it('reports health with the database type', async () => {
    const res = await t.request().get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, status: 'ok', database: 'pglite' });
  });

  it('lists active, in-stock products 20 per page by default', async () => {
    const res = await t.request().get('/api/products');
    expect(res.status).toBe(200);
    expect(res.body.products.length).toBe(20);
    expect(res.body.total).toBeGreaterThan(20);
    expect(res.body.products.every((p) => p.status === 'active' && p.quantity > 0)).toBe(true);
    const page2 = await t.request().get('/api/products?limit=20&offset=20');
    expect(page2.body.products[0].id).not.toBe(res.body.products[0].id);
  });

  it('supports prefix text search across artist and title', async () => {
    const res = await t.request().get('/api/products?q=miles%20dav');
    expect(res.status).toBe(200);
    expect(res.body.products.length).toBeGreaterThan(0);
    expect(res.body.products.every((p) => /miles davis/i.test(p.artist))).toBe(true);
  });

  it('filters by format, minimum grade and price range', async () => {
    const res = await t.request().get('/api/products?format=vinyl&min_condition=NM&max_price=5000');
    expect(res.status).toBe(200);
    for (const p of res.body.products) {
      expect(p.format).toBe('vinyl');
      expect(['M', 'NM']).toContain(p.media_condition);
      expect(p.price_cents).toBeLessThanOrEqual(5000);
    }
  });

  it('rejects invalid filter values with 400 and field details', async () => {
    const res = await t.request().get('/api/products?format=8track');
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.details[0].field).toBe('format.0');
  });

  it('shows other copies of the same release on the listing page', async () => {
    const { rows } = await t.db.query(`SELECT lower(artist) a, lower(title) ti FROM products WHERE status='active' AND quantity>0 GROUP BY 1,2 HAVING count(*) > 1 LIMIT 1`);
    const { rows: p } = await t.db.query(`SELECT id FROM products WHERE lower(artist)=$1 AND lower(title)=$2 AND status='active' AND quantity>0 LIMIT 1`, [rows[0].a, rows[0].ti]);
    const res = await t.request().get(`/api/products/${p[0].id}`);
    expect(res.status).toBe(200);
    expect(res.body.product.other_copies.length).toBeGreaterThan(0);
    expect(res.body.product.seller).toHaveProperty('rating_avg');
  });

  it('hides listings that are pending review or removed from visitors', async () => {
    const { rows } = await t.db.query(`SELECT id FROM products WHERE status IN ('pending_review','removed')`);
    for (const r of rows) expect((await t.request().get(`/api/products/${r.id}`)).status).toBe(404);
  });
});

describe('Accounts and roles (REQ-3, REQ-4)', () => {
  it('validates registration input', async () => {
    const res = await t.request().post('/api/auth/register').send({ email: 'nope', password: 'short', display_name: 'A' });
    expect(res.status).toBe(400);
    const fields = res.body.error.details.map((d) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['email', 'password', 'display_name']));
  });

  it('registers, rejects duplicates, and signs in', async () => {
    const body = { email: 'newbie@example.com', password: 'Vinyl2025', display_name: 'New Collector' };
    const res = await t.request().post('/api/auth/register').send(body);
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('buyer');
    expect((await t.request().post('/api/auth/register').send(body)).status).toBe(409);
    expect((await t.request().post('/api/auth/login').send({ email: body.email, password: 'wrong-pass1' })).status).toBe(401);
  });

  it('requires sign-in for the cart and blocks buyers from seller and admin routes', async () => {
    expect((await t.request().get('/api/cart')).status).toBe(401);
    const buyer = t.as(await t.login('theo@soundstop.test'));
    expect((await buyer.post('/api/products', {})).status).toBe(403);
    expect((await buyer.get('/api/admin/dashboard')).status).toBe(403);
  });

  it('lets a buyer open a seller profile with a unique shop name', async () => {
    const buyer = t.as(await t.login('ben@soundstop.test'));
    expect((await buyer.post('/api/sellers', { shop_name: 'Needle Drop Records', ships_from_state: 'NJ' })).status).toBe(409);
    const res = await buyer.post('/api/sellers', { shop_name: 'Ben’s Basement', ships_from_state: 'nj' });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('seller');
    expect(res.body.user.seller_id).toBeTruthy();
  });
});

describe('Seller listings and listing policies (REQ-5, REQ-6, REQ-15)', () => {
  let seller;
  beforeAll(async () => { seller = t.as(await t.login('groove@soundstop.test')); });
  const base = { artist: 'Test Artist', title: 'Test Album', format: 'vinyl', media_condition: 'VG+', price_cents: 2500, quantity: 2 };

  it('creates a listing that appears in search', async () => {
    const res = await seller.post('/api/products', { ...base, genres: ['rock'] });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('active');
    const search = await t.request().get('/api/products?q=test%20album');
    expect(search.body.products.map((p) => p.id)).toContain(res.body.id);
  });

  it('rejects a duplicate listing and points to the existing one', async () => {
    const res = await seller.post('/api/products', base);
    expect(res.status).toBe(409);
    expect(res.body.error.details.existing_id).toBeTruthy();
  });

  it('enforces the minimum price policy', async () => {
    const res = await seller.post('/api/products', { ...base, title: 'Cheap', price_cents: 50 });
    expect(res.status).toBe(422);
    expect(res.body.error.details.policy).toBe('min_price_cents');
  });

  it('holds price outliers for admin review', async () => {
    const { rows } = await t.db.query(`SELECT artist, title, format FROM products WHERE status='active' GROUP BY artist, title, format HAVING count(*) >= 2 LIMIT 1`);
    const r = rows[0];
    const res = await seller.post('/api/products', { ...base, artist: r.artist, title: r.title, format: r.format, media_condition: 'G', price_cents: 400000 });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('pending_review');
    expect(res.body.flag_reason).toMatch(/median/);
  });

  it('only lets sellers edit their own listings', async () => {
    const other = t.as(await t.login('bluenote@soundstop.test'));
    const { rows } = await t.db.query(`SELECT p.id FROM products p JOIN seller_profiles s ON s.id = p.seller_id WHERE s.shop_name = 'Needle Drop Records' LIMIT 1`);
    expect((await other.put(`/api/products/${rows[0].id}`, { price_cents: 100 })).status).toBe(403);
  });

  it('deactivates instead of deleting a listing that has order history', async () => {
    const { rows } = await t.db.query(`SELECT DISTINCT oi.product_id FROM order_items oi JOIN seller_profiles s ON s.id = oi.seller_id WHERE s.shop_name = 'Needle Drop Records' AND oi.product_id IS NOT NULL LIMIT 1`);
    const res = await seller.delete(`/api/products/${rows[0].product_id}`);
    expect(res.status).toBe(200);
    expect(res.body.deactivated).toBe(true);
  });

  it('looks up release data from MusicBrainz for sellers', async () => {
    const t2 = await setup({ musicbrainz: async (q) => ({ query: q.barcode, candidates: [{ mbid: 'x', title: 'Rumours', artist: 'Fleetwood Mac' }] }) });
    const s2 = t2.as(await t2.login('groove@soundstop.test'));
    const res = await s2.get('/api/lookup/release?barcode=075992731322');
    expect(res.status).toBe(200);
    expect(res.body.candidates[0].title).toBe('Rumours');
    await t2.db.close();
  });
});

describe('Cart, checkout and payment (REQ-7, REQ-8, REQ-9)', () => {
  let buyer;
  beforeAll(async () => { buyer = t.as(await t.login('maya@soundstop.test')); });

  it('enforces the per-listing quantity limit', async () => {
    const p = await buyableProduct(t.db, { minQty: 1 });
    const res = await buyer.post('/api/cart/items', { product_id: p.id, quantity: 99 });
    expect([409, 422]).toContain(res.status);
  });

  it('prevents buying your own listing', async () => {
    const seller = t.as(await t.login('groove@soundstop.test'));
    const { rows } = await t.db.query(`SELECT p.id FROM products p JOIN seller_profiles s ON s.id = p.seller_id WHERE s.shop_name='Needle Drop Records' AND p.status='active' AND p.quantity>0 LIMIT 1`);
    expect((await seller.post('/api/cart/items', { product_id: rows[0].id, quantity: 1 })).status).toBe(403);
  });

  it('quotes shipping per seller and state sales tax', async () => {
    const p = await buyableProduct(t.db);
    await buyer.post('/api/cart/items', { product_id: p.id, quantity: 1 });
    const nj = await buyer.post('/api/checkout/quote', { state: 'NJ' });
    const or = await buyer.post('/api/checkout/quote', { state: 'OR' });
    expect(nj.body.quote.tax_rate_pct).toBe(6.625);
    expect(or.body.quote.tax_cents).toBe(0);
    expect(nj.body.quote.total_cents).toBe(nj.body.quote.subtotal_cents + nj.body.quote.shipping_cents + nj.body.quote.tax_cents);
  });

  it('places an order, holds stock, handles declines and outages, then accepts payment', async () => {
    const { rows: before } = await t.db.query(`SELECT ci.product_id, p.quantity FROM cart_items ci JOIN carts c ON c.id = ci.cart_id JOIN users u ON u.id = c.user_id JOIN products p ON p.id = ci.product_id WHERE u.email='maya@soundstop.test' AND c.status='active'`);
    const { body: { addresses } } = await buyer.get('/api/me/addresses');
    const placed = await buyer.post('/api/orders', { address_id: addresses[0].id });
    expect(placed.status).toBe(201);
    const order = placed.body.order;
    expect(order.status).toBe('pending_payment');
    const { rows: after } = await t.db.query('SELECT quantity FROM products WHERE id = $1', [before[0].product_id]);
    expect(after[0].quantity).toBe(before[0].quantity - 1);

    const declined = await buyer.post(`/api/orders/${order.id}/pay`, card('4000000000000002'));
    expect(declined.status).toBe(402);
    expect(declined.body.error.code).toBe('card_declined');
    const outage = await buyer.post(`/api/orders/${order.id}/pay`, card('4000000000000119'));
    expect(outage.status).toBe(503);
    const bad = await buyer.post(`/api/orders/${order.id}/pay`, card('4242424242424241'));
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('invalid_number');

    const ok = await buyer.post(`/api/orders/${order.id}/pay`, CARD_OK);
    expect(ok.status).toBe(200);
    expect(ok.body.order.status).toBe('paid');
    expect(ok.body.order.payments.filter((p) => p.status === 'failed').length).toBe(2);
    const { rows: stored } = await t.db.query('SELECT card_last4 FROM payments WHERE order_id = $1', [order.id]);
    expect(stored.every((r) => !r.card_last4 || r.card_last4.length === 4)).toBe(true);
    expect((await buyer.post(`/api/orders/${order.id}/pay`, CARD_OK)).status).toBe(409);
  });

  it('never oversells the last copy when two buyers check out', async () => {
    const { rows } = await t.db.query(`SELECT p.id FROM products p WHERE p.status='active' AND p.quantity = 1 LIMIT 1`);
    const id = rows[0].id;
    const a = t.as(await t.login('ana@soundstop.test'));
    const b = t.as(await t.login('kwame@soundstop.test'));
    expect((await a.post('/api/cart/items', { product_id: id, quantity: 1 })).status).toBe(200);
    expect((await b.post('/api/cart/items', { product_id: id, quantity: 1 })).status).toBe(200);
    const addrA = (await a.get('/api/me/addresses')).body.addresses[0].id;
    const addrB = (await b.get('/api/me/addresses')).body.addresses[0].id;
    const [ra, rb] = await Promise.all([a.post('/api/orders', { address_id: addrA }), b.post('/api/orders', { address_id: addrB })]);
    expect([ra.status, rb.status].sort()).toEqual([201, 409].sort((x, y) => x - y));
    const { rows: left } = await t.db.query('SELECT quantity, status FROM products WHERE id = $1', [id]);
    expect(left[0]).toEqual({ quantity: 0, status: 'sold_out' });
  });

  it('expires unpaid orders and releases stock (scheduled job)', async () => {
    const buyer2 = t.as(await t.login('lucy@soundstop.test'));
    const p = await buyableProduct(t.db, { minQty: 1 });
    await buyer2.post('/api/cart/items', { product_id: p.id, quantity: 1 });
    const addr = (await buyer2.get('/api/me/addresses')).body.addresses[0].id;
    const { body } = await buyer2.post('/api/orders', { address_id: addr });
    await t.db.query(`UPDATE orders SET payment_due_at = now() - interval '1 minute' WHERE id = $1`, [body.order.id]);
    const r = await runJobs(t.deps);
    expect(r.expired).toBeGreaterThanOrEqual(1);
    const { rows } = await t.db.query('SELECT quantity FROM products WHERE id = $1', [p.id]);
    expect(rows[0].quantity).toBe(p.quantity);
    expect((await buyer2.get(`/api/orders/${body.order.id}`)).body.order.status).toBe('expired');
  });
});

describe('Fulfillment, delivery and reviews (REQ-10, REQ-11, REQ-12)', () => {
  let buyer, order, sellerToken;
  beforeAll(async () => {
    buyer = t.as(await t.login('grace@soundstop.test'));
    const { rows } = await t.db.query(`SELECT p.id, u.email FROM products p JOIN seller_profiles s ON s.id = p.seller_id JOIN users u ON u.id = s.user_id
      WHERE p.status='active' AND p.quantity > 0 AND u.email <> 'grace@soundstop.test' AND u.email <> 'fresh@soundstop.test' LIMIT 1`);
    sellerToken = await t.login(rows[0].email);
    await buyer.post('/api/cart/items', { product_id: rows[0].id, quantity: 1 });
    const addr = (await buyer.get('/api/me/addresses')).body.addresses[0].id;
    order = (await buyer.post('/api/orders', { address_id: addr })).body.order;
    await buyer.post(`/api/orders/${order.id}/pay`, CARD_OK);
  });

  it('blocks reviews before delivery', async () => {
    const res = await buyer.post('/api/reviews', { order_id: order.id, seller_id: order.items[0].seller_id, rating: 5, comment: 'Great record, fast shipping.' });
    expect(res.status).toBe(422);
  });

  it('validates tracking numbers and marks items shipped', async () => {
    const seller = t.as(sellerToken);
    const itemId = order.items[0].id;
    expect((await seller.post(`/api/seller/order-items/${itemId}/ship`, { carrier: 'UPS', tracking_number: '12345678' })).status).toBe(400);
    const ok = await seller.post(`/api/seller/order-items/${itemId}/ship`, { carrier: 'UPS', tracking_number: '1Z999AA10123456784' });
    expect(ok.status).toBe(200);
    const o = (await buyer.get(`/api/orders/${order.id}`)).body.order;
    expect(o.status).toBe('in_fulfillment');
    expect(o.can_cancel).toBe(false);
    expect((await buyer.post(`/api/orders/${order.id}/cancel`)).status).toBe(422);
  });

  it('lets the buyer confirm delivery, then review once', async () => {
    const res = await buyer.post(`/api/orders/${order.id}/items/${order.items[0].id}/delivered`);
    expect(res.body.order.status).toBe('completed');
    const review = { order_id: order.id, seller_id: order.items[0].seller_id, rating: 5, comment: 'Exactly as graded and packed well.' };
    expect((await buyer.post('/api/reviews', { ...review, comment: 'ok' })).status).toBe(422);
    expect((await buyer.post('/api/reviews', review)).status).toBe(201);
    expect((await buyer.post('/api/reviews', review)).status).toBe(409);
    const other = t.as(await t.login('omar@soundstop.test'));
    expect((await other.post('/api/reviews', review)).status).toBe(403);
  });

  it('auto-delivers shipped items after the configured transit time', async () => {
    // Earlier job runs may already have delivered the seeded shipments, so put one item in transit.
    const { rows } = await t.db.query(`SELECT oi.id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status IN ('paid','in_fulfillment') AND oi.status = 'pending' LIMIT 1`);
    await t.db.query(`UPDATE order_items SET status = 'shipped', carrier = 'USPS', tracking_number = '9400111899223345678901', shipped_at = now() - interval '1 day' WHERE id = $1`, [rows[0].id]);
    const r = await runJobs(t.deps);
    expect(r.delivered).toBeGreaterThanOrEqual(1);
    const { rows: after } = await t.db.query('SELECT status FROM order_items WHERE id = $1', [rows[0].id]);
    expect(after[0].status).toBe('delivered');
  });
});

describe('Cancellation and refunds (REQ-13)', () => {
  it('refunds a paid order cancelled inside the window and restocks it', async () => {
    const buyer = t.as(await t.login('diego@soundstop.test'));
    const p = await buyableProduct(t.db);
    await buyer.post('/api/cart/items', { product_id: p.id, quantity: 1 });
    const addr = (await buyer.get('/api/me/addresses')).body.addresses[0].id;
    const order = (await buyer.post('/api/orders', { address_id: addr })).body.order;
    await buyer.post(`/api/orders/${order.id}/pay`, CARD_OK);
    const res = await buyer.post(`/api/orders/${order.id}/cancel`, {});
    expect(res.status).toBe(200);
    expect(res.body.order.status).toBe('cancelled');
    const refund = res.body.order.payments.find((x) => x.kind === 'refund');
    expect(refund.amount_cents).toBe(order.total_cents);
    const { rows } = await t.db.query('SELECT quantity FROM products WHERE id = $1', [p.id]);
    expect(rows[0].quantity).toBe(p.quantity);
  });
});

describe('Admin moderation, policies and analytics (REQ-14, REQ-16, REQ-17, REQ-18)', () => {
  let admin;
  beforeAll(async () => { admin = t.as(await t.login('admin@soundstop.test', 'Admin1234')); });

  it('requires a reason to remove a listing and hides it from search', async () => {
    const p = await buyableProduct(t.db);
    expect((await admin.post(`/api/admin/listings/${p.id}/remove`, { reason: '' })).status).toBe(400);
    const res = await admin.post(`/api/admin/listings/${p.id}/remove`, { reason: 'Counterfeit pressing reported by buyers.' });
    expect(res.status).toBe(200);
    expect((await t.request().get(`/api/products/${p.id}`)).status).toBe(404);
    const { rows } = await t.db.query(`SELECT * FROM moderation_actions WHERE target_id = $1 AND action = 'remove'`, [String(p.id)]);
    expect(rows[0].reason).toMatch(/Counterfeit/);
    const { rows: n } = await t.db.query(`SELECT 1 FROM notifications WHERE type = 'listing_removed'`);
    expect(n.length).toBeGreaterThan(0);
  });

  it('approves listings held for review', async () => {
    const { rows } = await t.db.query(`SELECT id FROM products WHERE status = 'pending_review' LIMIT 1`);
    const res = await admin.post(`/api/admin/listings/${rows[0].id}/approve`);
    expect(res.body.status).toBe('active');
  });

  it('validates and applies policy changes immediately', async () => {
    expect((await admin.put('/api/admin/policies/commission_rate_pct', { value: 90 })).status).toBe(400);
    expect((await admin.put('/api/admin/policies/tax_rates_pct', { value: { NJ: 6 } })).status).toBe(400);
    const res = await admin.put('/api/admin/policies/commission_rate_pct', { value: 10, reason: 'Test' });
    expect(res.status).toBe(200);
    const pub = await t.request().get('/api/policies');
    expect(pub.body.policies.find((p) => p.key === 'commission_rate_pct').value).toBe(10);
    await admin.put('/api/admin/policies/commission_rate_pct', { value: 8 });
  });

  it('suspends users, blocking sign-in and hiding their listings', async () => {
    const { rows } = await t.db.query(`SELECT u.id, s.id AS sid FROM users u JOIN seller_profiles s ON s.user_id = u.id WHERE u.email = 'secondspin@soundstop.test'`);
    expect((await admin.post(`/api/admin/users/${rows[0].id}/status`, { status: 'suspended' })).status).toBe(400);
    expect((await admin.post(`/api/admin/users/${rows[0].id}/status`, { status: 'suspended', reason: 'Repeated grading complaints' })).status).toBe(200);
    expect((await t.request().post('/api/auth/login').send({ email: 'secondspin@soundstop.test', password: 'Demo1234' })).status).toBe(403);
    const list = await t.request().get(`/api/products?seller_id=${rows[0].sid}`);
    expect(list.body.total).toBe(0);
    await admin.post(`/api/admin/users/${rows[0].id}/status`, { status: 'active' });
  });

  it('serves marketplace analytics', async () => {
    const res = await admin.get('/api/admin/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.daily.length).toBe(30);
    expect(res.body.kpi).toHaveProperty('gmv');
  });

  it('searches policy text and highlights matches', async () => {
    const res = await t.request().get('/api/policies?q=refund');
    expect(res.body.policies.length).toBeGreaterThan(0);
    expect(res.body.policies[0].highlight).toMatch(/<mark>/);
  });
});

describe('Want list automation (REQ-19)', () => {
  it('notifies a buyer when a matching record is listed', async () => {
    const buyer = t.as(await t.login('nora@soundstop.test'));
    await buyer.post('/api/want-list', { query: 'Unicorn Session Tapes', format: 'cassette' });
    const seller = t.as(await t.login('tapes@soundstop.test'));
    const res = await seller.post('/api/products', { artist: 'The Unicorns', title: 'Unicorn Session Tapes', format: 'cassette', media_condition: 'VG', price_cents: 1200, quantity: 1 });
    expect(res.status).toBe(201);
    const n = await buyer.get('/api/notifications');
    expect(n.body.notifications.some((x) => x.type === 'want_list_match')).toBe(true);
  });
});
