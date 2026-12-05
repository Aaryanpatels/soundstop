// Payment processing — a participating third-party actor.
//  - "simulated": a deterministic card processor that mimics Stripe's test cards,
//    including declines and an outage, so every exception path can be demoed.
//  - "stripe": real Stripe Checkout in test mode when STRIPE_SECRET_KEY is set.
// Card numbers never touch the database: only brand and last four digits.
import { HttpError } from '../http.js';

export function luhnValid(num) {
  const d = String(num).replace(/\D/g, '');
  if (d.length < 12 || d.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < d.length; i++) {
    let n = Number(d[d.length - 1 - i]);
    if (i % 2) { n *= 2; if (n > 9) n -= 9; }
    sum += n;
  }
  return sum % 10 === 0;
}

export function cardBrand(num) {
  const d = String(num).replace(/\D/g, '');
  if (/^4/.test(d)) return 'Visa';
  if (/^(5[1-5]|2[2-7])/.test(d)) return 'Mastercard';
  if (/^3[47]/.test(d)) return 'Amex';
  if (/^6(011|5)/.test(d)) return 'Discover';
  return 'Card';
}

/** Outcomes keyed by card number, mirroring https://docs.stripe.com/testing */
export const TEST_CARDS = {
  '4242424242424242': { ok: true },
  '5555555555554444': { ok: true },
  '4000000000000002': { ok: false, code: 'card_declined', message: 'Your card was declined. Try a different card.' },
  '4000000000009995': { ok: false, code: 'insufficient_funds', message: 'Your card has insufficient funds. Try a different card.' },
  '4000000000000069': { ok: false, code: 'expired_card', message: 'Your card has expired.' },
  '4000000000000119': { ok: false, code: 'processor_unavailable', message: 'The payment processor is not responding. Your order is saved and stock is held; try again in a minute.' },
};

export function simulatedCharge({ number, exp_month, exp_year, cvc }, amountCents, now = new Date()) {
  const digits = String(number).replace(/\D/g, '');
  if (!luhnValid(digits)) return { ok: false, code: 'invalid_number', message: 'That card number is not valid.' };
  const expEnd = new Date(exp_year, exp_month, 1); // first day after expiry month
  if (!(exp_month >= 1 && exp_month <= 12) || expEnd <= now) return { ok: false, code: 'expired_card', message: 'Your card has expired.' };
  const brand = cardBrand(digits);
  if (!/^\d{3,4}$/.test(String(cvc)) || (brand === 'Amex' ? String(cvc).length !== 4 : String(cvc).length !== 3)) {
    return { ok: false, code: 'invalid_cvc', message: 'The security code is not valid.' };
  }
  const outcome = TEST_CARDS[digits] || { ok: true }; // any other valid number succeeds
  return {
    ...outcome,
    brand,
    last4: digits.slice(-4),
    ref: outcome.ok ? `sim_ch_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}` : null,
    amount: amountCents,
  };
}

/** Minimal Stripe REST client (no SDK needed). */
export function createStripe(secretKey, fetchImpl = globalThis.fetch) {
  if (!secretKey) return null;
  const form = (obj, prefix = '') => Object.entries(obj).flatMap(([k, v]) => {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v && typeof v === 'object') return form(v, key);
    return [[key, String(v)]];
  });
  async function call(method, path, body) {
    const res = await fetchImpl(`https://api.stripe.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body ? new URLSearchParams(form(body)).toString() : undefined,
    });
    const json = await res.json();
    if (!res.ok) throw new HttpError(502, 'payment_provider_error', json.error?.message || 'Stripe rejected the request.');
    return json;
  }
  return {
    createCheckoutSession: (order, baseUrl) => call('POST', '/checkout/sessions', {
      mode: 'payment',
      client_reference_id: String(order.id),
      success_url: `${baseUrl}/#/orders/${order.id}?stripe_session={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/#/orders/${order.id}`,
      expires_at: Math.floor(Math.max(new Date(order.payment_due_at).getTime(), Date.now() + 31 * 60 * 1000) / 1000),
      line_items: { 0: { quantity: 1, price_data: { currency: 'usd', unit_amount: order.total_cents, product_data: { name: `SoundStop order ${order.order_number}` } } } },
      metadata: { order_id: String(order.id) },
    }),
    retrieveSession: (id) => call('GET', `/checkout/sessions/${encodeURIComponent(id)}`),
    refund: (paymentIntent, amount) => call('POST', '/refunds', { payment_intent: paymentIntent, amount }),
  };
}

/** Verify a Stripe webhook signature (t=...,v1=...) with HMAC-SHA256 via Web Crypto. */
export async function verifyStripeSignature(rawBody, header, secret, toleranceSec = 300) {
  if (!header || !secret) return false;
  const parts = Object.fromEntries(header.split(',').map((kv) => kv.split('=')));
  if (!parts.t || !parts.v1) return false;
  if (Math.abs(Date.now() / 1000 - Number(parts.t)) > toleranceSec) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(`${parts.t}.${rawBody}`));
  const hex = [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex.length === parts.v1.length && [...hex].every((c, i) => c === parts.v1[i]);
}
