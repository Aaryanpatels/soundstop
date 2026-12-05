// Business policies: every rule the marketplace enforces is a row in
// business_policies, so admins can tune the business without a deploy
// (course requirement: "adjust policies based on operating conditions").
import { badRequest, notFound } from './http.js';

export const POLICY_DEFAULTS = [
  // ── Fees ──
  { key: 'commission_rate_pct', category: 'Fees', value_type: 'number', value: 8, constraints: { min: 0, max: 30 },
    label: 'Seller commission',
    description: 'Percentage of each item price that SoundStop keeps as its fee when a sale is paid. Shipping and tax are not commissioned. The seller payout is the item price minus this commission.' },

  // ── Checkout ──
  { key: 'payment_window_minutes', category: 'Checkout', value_type: 'integer', value: 15, constraints: { min: 5, max: 1440 },
    label: 'Payment window',
    description: 'Stock is held for a buyer as soon as an order is placed. If payment is not completed within this many minutes, the order expires automatically and the records go back on sale.' },
  { key: 'cart_item_max_qty', category: 'Checkout', value_type: 'integer', value: 3, constraints: { min: 1, max: 50 },
    label: 'Maximum copies per listing',
    description: 'The most copies of a single listing one buyer can put in a cart or order at once. Protects rare releases from being bought up by resellers.' },
  { key: 'cart_item_ttl_days', category: 'Checkout', value_type: 'integer', value: 14, constraints: { min: 1, max: 90 },
    label: 'Cart item lifetime',
    description: 'Items left in a cart longer than this many days are removed automatically. Adding an item to a cart does not reserve it; stock is only held once an order is placed.' },

  // ── Shipping and tax ──
  { key: 'shipping_rates_cents', category: 'Shipping', value_type: 'json',
    value: { vinyl: { first: 599, additional: 150 }, cd: { first: 399, additional: 100 }, cassette: { first: 349, additional: 75 } },
    constraints: { shape: 'shipping' },
    label: 'Shipping rates by format',
    description: 'Shipping is charged per seller. The first item in a seller package costs the "first" rate for its format and each extra item costs the "additional" rate. Vinyl ships in rigid mailers and costs more than CDs and cassettes.' },
  { key: 'free_shipping_threshold_cents', category: 'Shipping', value_type: 'money', value: 7500, constraints: { min: 0, max: 100000 },
    label: 'Free shipping threshold',
    description: 'When the items bought from one seller in an order add up to at least this amount, shipping from that seller is free. Set to 0 to turn free shipping off.' },
  { key: 'tax_rates_pct', category: 'Tax', value_type: 'json',
    value: { NJ: 6.625, NY: 8.875, CA: 7.25, TX: 6.25, PA: 6, MA: 6.25, IL: 6.25, WA: 6.5, FL: 6, GA: 4, OR: 0, DE: 0, MT: 0, NH: 0, default: 5 },
    constraints: { shape: 'tax' },
    label: 'Sales tax by state',
    description: 'Sales tax is calculated on item subtotal plus shipping, using the rate for the state in the shipping address. States not listed use the default rate. Oregon, Delaware, Montana and New Hampshire charge no sales tax.' },

  // ── Fulfillment ──
  { key: 'seller_ship_deadline_days', category: 'Fulfillment', value_type: 'integer', value: 3, constraints: { min: 1, max: 14 },
    label: 'Shipping deadline',
    description: 'Sellers must mark an item shipped, with a valid carrier tracking number, within this many days of payment. Late items are highlighted in the seller dashboard and the admin overview.' },
  { key: 'auto_deliver_after_minutes', category: 'Fulfillment', value_type: 'integer', value: 3, constraints: { min: 1, max: 20160 },
    label: 'Delivery confirmation',
    description: 'Shipped items are marked delivered automatically after this many minutes if the buyer has not confirmed delivery first. Set low for demos; a real deployment would use carrier tracking webhooks.' },
  { key: 'cancel_window_hours', category: 'Fulfillment', value_type: 'integer', value: 24, constraints: { min: 0, max: 168 },
    label: 'Buyer cancellation window',
    description: 'A buyer can cancel a paid order for a full refund within this many hours of paying, as long as no item has shipped yet. After that, only the seller can cancel an item.' },

  // ── Listings ──
  { key: 'min_price_cents', category: 'Listings', value_type: 'money', value: 100, constraints: { min: 1, max: 10000 },
    label: 'Minimum listing price',
    description: 'Listings cannot be priced below this amount.' },
  { key: 'max_price_cents', category: 'Listings', value_type: 'money', value: 500000, constraints: { min: 1000, max: 10000000 },
    label: 'Maximum listing price',
    description: 'Listings cannot be priced above this amount.' },
  { key: 'price_outlier_multiplier', category: 'Listings', value_type: 'number', value: 4, constraints: { min: 1.5, max: 50 },
    label: 'Price outlier check',
    description: 'A new or edited listing priced more than this many times the median price of the same release and format on SoundStop is held for admin review before it appears in search. Helps catch typos and scams.' },
  { key: 'new_seller_min_sales', category: 'Listings', value_type: 'integer', value: 3, constraints: { min: 0, max: 100 },
    label: 'New seller period',
    description: 'Sellers with fewer completed sales than this are treated as new sellers.' },
  { key: 'new_seller_review_threshold_cents', category: 'Listings', value_type: 'money', value: 25000, constraints: { min: 0, max: 10000000 },
    label: 'New seller price review',
    description: 'Listings from new sellers priced at or above this amount are held for admin review before going live.' },
  { key: 'max_active_listings_unverified', category: 'Listings', value_type: 'integer', value: 60, constraints: { min: 1, max: 10000 },
    label: 'Listing limit for unverified sellers',
    description: 'Unverified sellers can have at most this many active listings. Admins verify sellers after reviewing their sales history.' },
  { key: 'low_stock_threshold', category: 'Listings', value_type: 'integer', value: 2, constraints: { min: 0, max: 20 },
    label: 'Low stock notice',
    description: 'Listings with this many copies or fewer show an "only a few left" notice to buyers.' },

  // ── Reviews ──
  { key: 'review_window_days', category: 'Reviews', value_type: 'integer', value: 60, constraints: { min: 1, max: 365 },
    label: 'Review window',
    description: 'Buyers can review a seller only after an item from that seller is delivered, and only within this many days of delivery. One review per seller per order.' },
  { key: 'review_min_length', category: 'Reviews', value_type: 'integer', value: 10, constraints: { min: 0, max: 500 },
    label: 'Minimum review length',
    description: 'Written reviews must be at least this many characters so other buyers learn something useful.' },
];

const DEFAULT_MAP = Object.fromEntries(POLICY_DEFAULTS.map((p) => [p.key, p]));

export async function seedPolicies(db) {
  for (const p of POLICY_DEFAULTS) {
    await db.query(
      `INSERT INTO business_policies (key, category, label, description, value_type, value, constraints)
       VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (key) DO NOTHING`,
      [p.key, p.category, p.label, p.description, p.value_type, JSON.stringify(p.value), JSON.stringify(p.constraints)],
    );
  }
}

/** Policy store with a short in-memory cache (policies change rarely). */
export function createPolicyStore(db, { ttlMs = 5000 } = {}) {
  let cache = null;
  let loadedAt = 0;
  async function all() {
    if (cache && Date.now() - loadedAt < ttlMs) return cache;
    const { rows } = await db.query('SELECT key, value FROM business_policies');
    cache = Object.fromEntries(POLICY_DEFAULTS.map((p) => [p.key, p.value]));
    for (const r of rows) cache[r.key] = r.value;
    loadedAt = Date.now();
    return cache;
  }
  return {
    all,
    get: async (key) => (await all())[key],
    invalidate: () => { cache = null; },
  };
}

/** Validate a proposed policy value against its type and constraints. */
export function validatePolicyValue(key, value) {
  const def = DEFAULT_MAP[key];
  if (!def) throw notFound('Policy');
  const c = def.constraints || {};
  const num = (v) => typeof v === 'number' && Number.isFinite(v);
  switch (def.value_type) {
    case 'integer':
    case 'money':
      if (!Number.isInteger(value)) throw badRequest(`${def.label} must be a whole number.`);
      break;
    case 'number':
      if (!num(value)) throw badRequest(`${def.label} must be a number.`);
      break;
    case 'boolean':
      if (typeof value !== 'boolean') throw badRequest(`${def.label} must be true or false.`);
      return value;
    case 'json':
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw badRequest(`${def.label} must be an object.`);
      if (c.shape === 'shipping') {
        for (const f of ['vinyl', 'cd', 'cassette']) {
          const r = value[f];
          if (!r || !Number.isInteger(r.first) || !Number.isInteger(r.additional) || r.first < 0 || r.additional < 0 || r.first > 10000 || r.additional > 10000)
            throw badRequest(`Shipping rates need whole-cent "first" and "additional" values (0–10000) for ${f}.`);
        }
      }
      if (c.shape === 'tax') {
        if (!('default' in value)) throw badRequest('Tax rates need a "default" rate.');
        for (const [state, rate] of Object.entries(value)) {
          if (state !== 'default' && !/^[A-Z]{2}$/.test(state)) throw badRequest(`"${state}" is not a two-letter state code.`);
          if (!num(rate) || rate < 0 || rate > 15) throw badRequest(`Tax rate for ${state} must be between 0 and 15.`);
        }
      }
      return value;
  }
  if (num(c.min) && value < c.min) throw badRequest(`${def.label} must be at least ${c.min}.`);
  if (num(c.max) && value > c.max) throw badRequest(`${def.label} must be at most ${c.max}.`);
  return value;
}
