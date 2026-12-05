// Pure pricing and validation rules. No database access, so they are easy to
// unit-test and are reused by checkout, order quotes and the admin simulator.

export const FORMATS = ['vinyl', 'cd', 'cassette'];
// Goldmine grading standard, best to worst. Chosen to settle the open question
// from the midterm report about which condition labels buyers and sellers see.
export const GRADES = ['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P'];
export const GRADE_LABELS = {
  M: 'Mint', NM: 'Near Mint', 'VG+': 'Very Good Plus', VG: 'Very Good',
  'G+': 'Good Plus', G: 'Good', F: 'Fair', P: 'Poor',
};
export const gradeRank = (g) => GRADES.indexOf(g); // lower is better

/**
 * Shipping per seller package.
 * items: [{ format, quantity, unit_price_cents }] for ONE seller.
 * The most expensive-to-ship format pays the "first" rate; every other copy
 * pays its own "additional" rate. Free above the per-seller threshold.
 */
export function shippingForSeller(items, rates, freeThresholdCents) {
  if (!items.length) return 0;
  const subtotal = items.reduce((s, i) => s + i.unit_price_cents * i.quantity, 0);
  if (freeThresholdCents > 0 && subtotal >= freeThresholdCents) return 0;
  const copies = items.flatMap((i) => Array(i.quantity).fill(i.format));
  copies.sort((a, b) => rates[b].first - rates[a].first);
  return copies.reduce((sum, f, idx) => sum + (idx === 0 ? rates[f].first : rates[f].additional), 0);
}

export function taxRateFor(state, taxRates) {
  const s = String(state || '').toUpperCase();
  return Object.prototype.hasOwnProperty.call(taxRates, s) ? taxRates[s] : taxRates.default ?? 0;
}

/** Round half away from zero to whole cents. */
export const roundCents = (x) => Math.sign(x) * Math.round(Math.abs(x));

/**
 * Full order quote. lines: [{ seller_id, format, quantity, unit_price_cents }]
 * Returns per-seller shipping, per-line commission and totals.
 */
export function quoteOrder(lines, policies, shipState) {
  const bySeller = new Map();
  for (const l of lines) {
    if (!bySeller.has(l.seller_id)) bySeller.set(l.seller_id, []);
    bySeller.get(l.seller_id).push(l);
  }
  const shippingBySeller = {};
  let shipping = 0;
  for (const [sid, items] of bySeller) {
    const s = shippingForSeller(items, policies.shipping_rates_cents, policies.free_shipping_threshold_cents);
    shippingBySeller[sid] = s;
    shipping += s;
  }
  const subtotal = lines.reduce((s, l) => s + l.unit_price_cents * l.quantity, 0);
  const taxRate = taxRateFor(shipState, policies.tax_rates_pct);
  const tax = roundCents(((subtotal + shipping) * taxRate) / 100);
  const commissionPct = policies.commission_rate_pct;
  const commissions = lines.map((l) => roundCents((l.unit_price_cents * l.quantity * commissionPct) / 100));
  return {
    subtotal_cents: subtotal,
    shipping_cents: shipping,
    tax_cents: tax,
    tax_rate_pct: taxRate,
    total_cents: subtotal + shipping + tax,
    shipping_by_seller: shippingBySeller,
    commission_cents: commissions,
  };
}

/** Carrier tracking-number formats (simplified public patterns). */
export const CARRIERS = {
  USPS: /^(94|93|92|95)\d{18,20}$/,
  UPS: /^1Z[0-9A-Z]{16}$/,
  FedEx: /^(\d{12}|\d{15})$/,
  DHL: /^\d{10}$/,
};
export function validateTracking(carrier, tracking) {
  const re = CARRIERS[carrier];
  if (!re) return `Carrier must be one of ${Object.keys(CARRIERS).join(', ')}.`;
  const t = String(tracking || '').replace(/\s+/g, '').toUpperCase();
  if (!re.test(t)) return `That does not look like a ${carrier} tracking number.`;
  return null;
}
export const trackingUrl = (carrier, t) => ({
  USPS: `https://tools.usps.com/go/TrackConfirmAction?tLabels=${t}`,
  UPS: `https://www.ups.com/track?tracknum=${t}`,
  FedEx: `https://www.fedex.com/fedextrack/?trknbr=${t}`,
  DHL: `https://www.dhl.com/us-en/home/tracking.html?tracking-id=${t}`,
})[carrier] || null;

export function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** UPC-A / EAN-13 checksum validation for barcodes typed by sellers. */
export function isValidBarcode(code) {
  const d = String(code || '').replace(/\D/g, '');
  if (![12, 13].includes(d.length)) return false;
  const digits = d.padStart(13, '0').split('').map(Number);
  const check = digits.pop();
  const sum = digits.reduce((s, n, i) => s + n * (i % 2 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}
