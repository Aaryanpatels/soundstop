// SoundStop REST API: route table, input validation and authorization.
// Every response is JSON with a `success` flag (team convention from the midterm).
// Role matrix:
//   visitor  – browse/search catalog, listing detail, seller pages, reviews, policies
//   buyer    – + cart, checkout, orders, reviews (purchase-verified), want list, notifications
//   seller   – + listings CRUD (own), fulfillment, dashboard, review replies
//   admin    – + moderation (listings, users, reviews), policies, analytics, audit log
import { z } from 'zod';
import { Router } from './router.js';
import { unauthorized, forbidden, created, noContent, badRequest } from './http.js';
import { FORMATS, GRADES } from './pricing.js';
import { TEST_CARDS, verifyStripeSignature } from './services/payments.js';
import * as accounts from './services/accounts.js';
import * as catalog from './services/catalog.js';
import * as commerce from './services/commerce.js';
import * as community from './services/community.js';
import * as admin from './services/admin.js';
import { runJobs } from './jobs.js';

// ── Schemas ─────────────────────────────────────────────────────────────────
const id = z.coerce.number().int().positive();
const state = z.string().trim().regex(/^[A-Za-z]{2}$/, 'Use a two-letter state code');
const csv = (inner) => z.preprocess((v) => (v == null || v === '' ? undefined : Array.isArray(v) ? v : String(v).split(',')), z.array(inner).optional());
const cents = z.coerce.number().int().min(0).max(100_000_000);
const text = (max) => z.string().trim().max(max);

const S = {
  register: z.object({
    email: z.string().trim().email('Enter a valid email address').max(254),
    password: z.string().min(8, 'Password must be at least 8 characters').max(128)
      .regex(/[A-Za-z]/, 'Password needs a letter').regex(/\d/, 'Password needs a number'),
    display_name: text(60).min(2, 'Name must be at least 2 characters'),
  }),
  login: z.object({ email: z.string().trim().email('Enter a valid email address'), password: z.string().min(1, 'Enter your password') }),
  firebase: z.object({ idToken: z.string().min(20), display_name: text(60).optional() }),
  profile: z.object({ display_name: text(60).min(2) }),
  address: z.object({
    full_name: text(80).min(2, 'Enter the recipient name'),
    line1: text(120).min(3, 'Enter a street address'),
    line2: text(120).optional().nullable(),
    city: text(80).min(2, 'Enter a city'),
    state,
    postal_code: z.string().trim().regex(/^\d{5}(-\d{4})?$/, 'Enter a 5-digit ZIP code'),
    is_default: z.boolean().optional(),
  }),
  seller: z.object({
    shop_name: text(60).min(3, 'Shop name must be at least 3 characters'),
    bio: text(600).optional().nullable(),
    ships_from_state: state,
    handling_days: z.coerce.number().int().min(1).max(10).optional(),
  }),
  sellerPatch: z.object({ bio: text(600).optional().nullable(), ships_from_state: state.optional(), handling_days: z.coerce.number().int().min(1).max(10).optional() }),
  search: z.object({
    q: text(120).optional(),
    format: csv(z.enum(FORMATS)),
    genre: csv(z.string().max(40)),
    min_condition: z.enum(GRADES).optional(),
    min_price: cents.optional(), max_price: cents.optional(),
    year_from: z.coerce.number().int().min(1900).max(2100).optional(),
    year_to: z.coerce.number().int().min(1900).max(2100).optional(),
    seller_id: id.optional(),
    artist: text(120).optional(),
    sort: z.enum(['relevance', 'newest', 'price_asc', 'price_desc', 'year_asc', 'year_desc', 'artist']).optional(),
    limit: z.coerce.number().int().min(1).max(60).default(20),
    offset: z.coerce.number().int().min(0).max(10_000).default(0),
  }),
  product: z.object({
    title: text(200).min(1, 'Enter the release title'),
    artist: text(200).min(1, 'Enter the artist'),
    format: z.enum(FORMATS, { message: 'Format must be vinyl, cd or cassette' }),
    media_condition: z.enum(GRADES, { message: 'Choose a media grade' }),
    sleeve_condition: z.enum(GRADES).optional().nullable(),
    release_year: z.coerce.number().int().min(1900).max(new Date().getFullYear() + 1).optional().nullable(),
    label: text(120).optional().nullable(),
    catalog_number: text(60).optional().nullable(),
    barcode: z.string().trim().regex(/^\d{8,14}$/, 'Barcode must be 8–14 digits').optional().nullable().or(z.literal('')),
    mbid: z.string().uuid().optional().nullable(),
    description: text(2000).optional().nullable(),
    cover_url: z.string().url().max(500).regex(/^https:\/\//, 'Cover image must be an https link').optional().nullable().or(z.literal('')),
    price_cents: z.coerce.number().int('Price must be in whole cents').positive('Price must be more than $0'),
    quantity: z.coerce.number().int().min(1, 'Quantity must be at least 1').max(999),
    genres: z.array(z.string().max(40)).max(5).optional(),
  }),
  cartAdd: z.object({ product_id: id, quantity: z.coerce.number().int().min(1).max(999).default(1) }),
  cartQty: z.object({ quantity: z.coerce.number().int().min(1).max(999) }),
  checkout: z.object({
    address_id: id.optional(),
    address: z.lazy(() => S.address.omit({ is_default: true })).optional(),
    save_address: z.boolean().optional(),
  }).refine((v) => v.address_id || v.address, { message: 'Choose a shipping address' }),
  quote: z.object({ address_id: id.optional(), state: state.optional() }),
  card: z.object({
    number: z.string().trim().regex(/^[\d ]{12,23}$/, 'Enter the card number'),
    exp_month: z.coerce.number().int().min(1).max(12),
    exp_year: z.coerce.number().int().min(2000).max(2100),
    cvc: z.string().trim().regex(/^\d{3,4}$/, 'Enter the 3 or 4 digit security code'),
    name: text(80).optional(),
  }),
  ship: z.object({ carrier: z.enum(['USPS', 'UPS', 'FedEx', 'DHL']), tracking_number: z.string().trim().min(8).max(40) }),
  reason: z.object({ reason: text(500).min(5, 'Give a reason of at least 5 characters') }),
  optReason: z.object({ reason: text(500).optional() }),
  review: z.object({ order_id: id, seller_id: id, rating: z.coerce.number().int().min(1).max(5), comment: text(1500) }),
  reply: z.object({ reply: text(1000).min(2) }),
  want: z.object({ query: text(120).min(2), format: z.enum(FORMATS).optional().nullable(), max_price_cents: cents.optional().nullable() }),
  userStatus: z.object({ status: z.enum(['active', 'suspended']), reason: text(500).optional() }),
  verify: z.object({ verified: z.boolean() }),
  policy: z.object({ value: z.any(), reason: text(300).optional() }),
  category: z.object({ name: text(40).min(2), parent_id: id.optional().nullable() }),
  lookup: z.object({ barcode: z.string().regex(/^\d{8,14}$/).optional(), artist: text(120).optional(), title: text(200).optional() }),
};

const clean = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]));

export function createApi(deps) {
  const r = new Router();
  const { db, tokens, config } = deps;

  // ── Middleware ──
  const authenticate = async (ctx) => {
    ctx.deps = deps;
    const h = ctx.headers?.authorization || ctx.headers?.Authorization;
    if (!h?.startsWith('Bearer ')) return;
    let payload;
    try { payload = await tokens.verify(h.slice(7)); } catch { throw unauthorized('Your session has expired. Sign in again.'); }
    const user = await accounts.loadUser(db, Number(payload.sub));
    if (!user) throw unauthorized('Your session has expired. Sign in again.');
    if (user.status === 'suspended') throw forbidden(`This account is suspended: ${user.suspended_reason || 'contact support'}.`);
    ctx.user = user;
  };
  const auth = (ctx) => { if (!ctx.user) throw unauthorized(); };
  const seller = (ctx) => { auth(ctx); if (!ctx.user.seller_id) throw forbidden('Create a seller profile first.'); };
  const adminOnly = (ctx) => { auth(ctx); if (ctx.user.role !== 'admin') throw forbidden('Admins only.'); };
  const body = (schema) => (ctx) => { ctx.input = schema.parse(ctx.body ?? {}); };
  const query = (schema) => (ctx) => { ctx.input = schema.parse(ctx.query ?? {}); };
  const pid = (ctx) => id.parse(ctx.params.id);

  // ── System ──
  r.get('/api/health', async () => {
    await db.query('SELECT 1');
    return { success: true, status: 'ok', database: db.kind, time: new Date().toISOString() };
  });
  r.get('/api/config', async () => ({
    success: true,
    payments: { stripe: !!deps.stripe, test_cards: Object.entries(TEST_CARDS).map(([number, o]) => ({ number, outcome: o.ok ? 'approved' : o.code })) },
    firebase: config.firebaseWeb || null,
    lookup: { musicbrainz: config.musicbrainz !== false },
    preview: !!config.preview,
  }));

  // ── Auth & account ──
  r.post('/api/auth/register', body(S.register), async (ctx) => created({ success: true, ...(await accounts.register(deps, ctx.input)) }));
  r.post('/api/auth/login', body(S.login), async (ctx) => ({ success: true, ...(await accounts.login(deps, ctx.input)) }));
  r.post('/api/auth/firebase', body(S.firebase), async (ctx) => ({ success: true, ...(await accounts.firebaseLogin(deps, ctx.input)) }));
  r.get('/api/me', auth, async (ctx) => ({ success: true, user: accounts.publicUser(ctx.user) }));
  r.patch('/api/me', auth, body(S.profile), async (ctx) => ({ success: true, user: await accounts.updateProfile(deps, ctx.user.id, ctx.input) }));
  r.get('/api/me/addresses', auth, async (ctx) => ({ success: true, addresses: await accounts.listAddresses(deps, ctx.user.id) }));
  r.post('/api/me/addresses', auth, body(S.address), async (ctx) => created({ success: true, address: await accounts.addAddress(deps, ctx.user.id, ctx.input) }));
  r.delete('/api/me/addresses/:id', auth, async (ctx) => { await accounts.deleteAddress(deps, ctx.user.id, pid(ctx)); return noContent(); });

  // ── Team's original user/seller endpoints (kept for API compatibility) ──
  r.get('/api/users/:id', auth, async (ctx) => {
    const target = pid(ctx);
    if (target !== ctx.user.id && ctx.user.role !== 'admin') throw forbidden('You can only view your own account.');
    const u = await accounts.loadUser(db, target);
    if (!u) throw badRequest('User not found.');
    return { success: true, user: accounts.publicUser(u) };
  });
  r.post('/api/sellers', auth, body(S.seller), async (ctx) => created({ success: true, ...(await accounts.becomeSeller(deps, ctx.user, ctx.input)) }));
  r.get('/api/sellers/:id', async (ctx) => ({ success: true, seller: await accounts.getSellerPublic(deps, pid(ctx)) }));
  r.patch('/api/sellers/me', seller, body(S.sellerPatch), async (ctx) => { await accounts.updateSeller(deps, ctx.user.seller_id, ctx.input); return { success: true }; });
  r.get('/api/sellers/:id/reviews', async (ctx) => ({ success: true, reviews: await community.sellerReviews(deps, pid(ctx), ctx.query) }));

  // ── Catalog (public) ──
  r.get('/api/products', query(S.search), async (ctx) => ({ success: true, ...(await catalog.searchProducts(deps, ctx.input)) }));
  r.get('/api/products/facets', async () => ({ success: true, ...(await catalog.facets(deps)) }));
  r.get('/api/products/:id', async (ctx) => ({ success: true, product: await catalog.getProduct(deps, pid(ctx), ctx.user) }));
  r.get('/api/categories', async () => ({ success: true, categories: await catalog.listCategories(deps) }));
  r.post('/api/categories', adminOnly, body(S.category), async (ctx) => created({ success: true, category: await catalog.createCategory(deps, ctx.input) }));
  r.get('/api/policies', async (ctx) => ({ success: true, policies: await admin.listPolicies(deps, { q: ctx.query?.q }) }));

  // ── Seller: listings ──
  r.post('/api/products', seller, body(S.product), async (ctx) => created({ success: true, ...(await catalog.createProduct(deps, ctx.user, clean(ctx.input))) }));
  r.put('/api/products/:id', seller, body(S.product.partial().extend({ status: z.enum(['active', 'inactive']).optional() })),
    async (ctx) => ({ success: true, ...(await catalog.updateProduct(deps, ctx.user, pid(ctx), clean(ctx.input))) }));
  r.delete('/api/products/:id', auth, async (ctx) => {
    if (ctx.user.role === 'admin' && !ctx.user.seller_id) {
      const { reason } = S.reason.parse(ctx.body ?? {});
      await admin.removeListing(deps, ctx.user, pid(ctx), reason);
      return noContent();
    }
    seller(ctx);
    return { success: true, ...(await catalog.deleteProduct(deps, ctx.user, pid(ctx))) };
  });
  r.get('/api/seller/listings', seller, async (ctx) => ({ success: true, listings: await catalog.sellerListings(deps, ctx.user.seller_id, ctx.query) }));
  r.get('/api/seller/orders', seller, async (ctx) => ({ success: true, items: await commerce.sellerOrders(deps, ctx.user, ctx.query) }));
  r.post('/api/seller/order-items/:id/ship', seller, body(S.ship), async (ctx) => ({ success: true, ...(await commerce.shipItem(deps, ctx.user, pid(ctx), ctx.input)) }));
  r.post('/api/seller/order-items/:id/cancel', seller, body(S.reason), async (ctx) => ({ success: true, ...(await commerce.sellerCancelItem(deps, ctx.user, pid(ctx), ctx.input.reason)) }));
  r.get('/api/seller/dashboard', seller, async (ctx) => ({ success: true, ...(await admin.sellerDashboard(deps, ctx.user)) }));
  r.post('/api/seller/reviews/:id/reply', seller, body(S.reply), async (ctx) => { await community.replyToReview(deps, ctx.user, pid(ctx), ctx.input.reply); return { success: true }; });
  r.get('/api/lookup/release', seller, query(S.lookup), async (ctx) => {
    if (!deps.musicbrainz) throw badRequest('Release lookup is not available here. Fill in the details by hand.');
    return { success: true, ...(await deps.musicbrainz(ctx.input)) };
  });

  // ── Buyer: cart, checkout, orders ──
  r.get('/api/cart', auth, async (ctx) => ({ success: true, cart: await commerce.getCart(deps, ctx.user) }));
  r.post('/api/cart/items', auth, body(S.cartAdd), async (ctx) => ({ success: true, cart: await commerce.addToCart(deps, ctx.user, ctx.input) }));
  r.patch('/api/cart/items/:id', auth, body(S.cartQty), async (ctx) => ({ success: true, cart: await commerce.updateCartItem(deps, ctx.user, pid(ctx), ctx.input.quantity) }));
  r.delete('/api/cart/items/:id', auth, async (ctx) => ({ success: true, cart: await commerce.removeCartItem(deps, ctx.user, pid(ctx)) }));
  r.post('/api/checkout/quote', auth, body(S.quote), async (ctx) => ({ success: true, quote: await commerce.quoteCheckout(deps, ctx.user, ctx.input) }));
  r.post('/api/orders', auth, body(S.checkout), async (ctx) => created({ success: true, order: await commerce.placeOrder(deps, ctx.user, ctx.input) }));
  r.get('/api/orders', auth, async (ctx) => ({ success: true, orders: await commerce.listOrders(deps, ctx.user) }));
  r.get('/api/orders/:id', auth, async (ctx) => {
    const order = await commerce.getOrder(deps, ctx.user, pid(ctx));
    const reviews = order.buyer_id === ctx.user.id ? await community.reviewEligibility(deps, ctx.user.id, order.id) : [];
    return { success: true, order, reviews };
  });
  r.post('/api/orders/:id/pay', auth, body(S.card), async (ctx) => ({ success: true, order: await commerce.payOrder(deps, ctx.user, pid(ctx), ctx.input) }));
  r.post('/api/orders/:id/stripe-session', auth, async (ctx) => ({ success: true, ...(await commerce.startStripeCheckout(deps, ctx.user, pid(ctx), config.publicUrl)) }));
  r.post('/api/orders/:id/stripe-confirm', auth, body(z.object({ session_id: z.string().min(5) })), async (ctx) => ({ success: true, order: await commerce.confirmStripeSession(deps, ctx.user, pid(ctx), ctx.input.session_id) }));
  r.post('/api/orders/:id/cancel', auth, body(S.optReason), async (ctx) => ({ success: true, order: await commerce.cancelOrder(deps, ctx.user, pid(ctx), ctx.input.reason || 'Cancelled by buyer') }));
  r.post('/api/orders/:id/items/:item/delivered', auth, async (ctx) => ({ success: true, order: await commerce.confirmDelivery(deps, ctx.user, pid(ctx), id.parse(ctx.params.item)) }));
  r.post('/api/reviews', auth, body(S.review), async (ctx) => created({ success: true, review: await community.createReview(deps, ctx.user, ctx.input) }));

  r.get('/api/want-list', auth, async (ctx) => ({ success: true, wants: await community.listWants(deps, ctx.user.id) }));
  r.post('/api/want-list', auth, body(S.want), async (ctx) => created({ success: true, want: await community.addWant(deps, ctx.user.id, ctx.input) }));
  r.delete('/api/want-list/:id', auth, async (ctx) => { await community.deleteWant(deps, ctx.user.id, pid(ctx)); return noContent(); });
  r.get('/api/notifications', auth, async (ctx) => ({ success: true, ...(await community.listNotifications(deps, ctx.user.id)) }));
  r.post('/api/notifications/read', auth, body(z.object({ ids: z.array(id).optional() })), async (ctx) => { await community.markNotificationsRead(deps, ctx.user.id, ctx.input.ids); return { success: true }; });

  // ── Payments webhook (Stripe → SoundStop) ──
  r.post('/api/webhooks/stripe', async (ctx) => {
    if (!(await verifyStripeSignature(ctx.rawBody, ctx.headers['stripe-signature'], config.stripeWebhookSecret))) throw badRequest('Invalid Stripe signature.');
    return { success: true, ...(await commerce.handleStripeEvent(deps, JSON.parse(ctx.rawBody))) };
  });

  // ── Admin ──
  r.get('/api/admin/dashboard', adminOnly, async () => ({ success: true, ...(await admin.adminDashboard(deps)) }));
  r.get('/api/admin/listings', adminOnly, async (ctx) => ({ success: true, ...(await admin.adminListings(deps, { ...ctx.query, flagged: ctx.query?.flagged === 'true' })) }));
  r.post('/api/admin/listings/:id/remove', adminOnly, body(S.reason), async (ctx) => ({ success: true, ...(await admin.removeListing(deps, ctx.user, pid(ctx), ctx.input.reason)) }));
  r.post('/api/admin/listings/:id/restore', adminOnly, body(S.optReason), async (ctx) => ({ success: true, ...(await admin.restoreListing(deps, ctx.user, pid(ctx), ctx.input.reason)) }));
  r.post('/api/admin/listings/:id/approve', adminOnly, async (ctx) => ({ success: true, ...(await admin.approveListing(deps, ctx.user, pid(ctx))) }));
  r.get('/api/admin/users', adminOnly, async (ctx) => ({ success: true, users: await admin.adminUsers(deps, ctx.query || {}) }));
  r.post('/api/admin/users/:id/status', adminOnly, body(S.userStatus), async (ctx) => ({ success: true, ...(await admin.setUserStatus(deps, ctx.user, pid(ctx), ctx.input)) }));
  r.post('/api/admin/sellers/:id/verify', adminOnly, body(S.verify), async (ctx) => ({ success: true, ...(await admin.verifySeller(deps, ctx.user, pid(ctx), ctx.input.verified)) }));
  r.post('/api/admin/reviews/:id/hide', adminOnly, body(S.reason), async (ctx) => { await admin.hideReview(deps, ctx.user, pid(ctx), ctx.input.reason); return { success: true }; });
  r.get('/api/admin/policies', adminOnly, async () => ({ success: true, policies: await admin.listPolicies(deps) }));
  r.put('/api/admin/policies/:key', adminOnly, body(S.policy), async (ctx) => ({ success: true, policy: await admin.updatePolicy(deps, ctx.user, ctx.params.key, ctx.input.value, ctx.input.reason) }));
  r.get('/api/admin/audit', adminOnly, async () => ({ success: true, actions: await admin.auditLog(deps) }));
  r.post('/api/admin/jobs/run', adminOnly, async () => ({ success: true, result: await runJobs(deps) }));

  return {
    router: r,
    handle: (ctx) => r.handle(ctx, { before: [authenticate], onError: deps.onError }),
  };
}
