export const money = (c) => (c == null ? '—' : (c / 100).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
export const moneyShort = (c) => (c >= 100000 ? `$${(c / 100000).toFixed(1)}k` : money(c).replace(/\.00$/, ''));
export const FORMAT_LABEL = { vinyl: 'Vinyl', cd: 'CD', cassette: 'Cassette' };
export const GRADES = ['M', 'NM', 'VG+', 'VG', 'G+', 'G', 'F', 'P'];
export const GRADE_LABEL = { M: 'Mint', NM: 'Near Mint', 'VG+': 'Very Good Plus', VG: 'Very Good', 'G+': 'Good Plus', G: 'Good', F: 'Fair', P: 'Poor' };
export const GRADE_HINT = {
  M: 'Unplayed, often still sealed.',
  NM: 'Looks and plays like new. No marks that affect sound.',
  'VG+': 'Light signs of handling. Plays with minimal surface noise.',
  VG: 'Light scratches and some surface noise, mostly between tracks.',
  'G+': 'Noticeable noise and wear, but plays through without skipping.',
  G: 'Heavy wear. Plays through with constant noise.',
  F: 'Plays with skips or heavy distortion.',
  P: 'Barely playable. For the artwork or a placeholder.',
};
const dtf = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const dtt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export const date = (d) => (d ? dtf.format(new Date(d)) : '—');
export const dateTime = (d) => (d ? dtt.format(new Date(d)) : '—');
export function ago(d) {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} d ago`;
  return date(d);
}
export const SLEEVE_HINT = {
  M: 'Sealed or untouched.', NM: 'Crisp corners and spine, no writing or splits.', 'VG+': 'Light shelf wear or a small ring mark.',
  VG: 'Visible ring wear, light creases or a small seam split.', 'G+': 'Obvious wear, seam splits or writing.', G: 'Heavy wear, tape or large splits.',
  F: 'Badly damaged but complete.', P: 'Torn or missing pieces.',
};
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export const ORDER_STATUS = {
  pending_payment: ['Awaiting payment', 'warn'],
  paid: ['Paid, preparing', 'info'],
  in_fulfillment: ['On its way', 'info'],
  completed: ['Delivered', 'ok'],
  cancelled: ['Cancelled', ''],
  expired: ['Expired', ''],
};
export const ITEM_STATUS = { pending: ['To ship', 'warn'], shipped: ['Shipped', 'info'], delivered: ['Delivered', 'ok'], cancelled: ['Cancelled', ''] };
export const LISTING_STATUS = { active: ['Live', 'ok'], pending_review: ['In review', 'warn'], sold_out: ['Sold out', ''], inactive: ['Hidden', ''], removed: ['Removed', 'danger'] };
export const initials = (s) => String(s || '?').split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase();
