// Deterministic synthetic data generator (isomorphic: Node and browser preview).
//
// The data model behind the numbers (documented for the course's
// "explain why your synthetic data is realistic" requirement):
//  - Format mix by listing: vinyl ~55%, CD ~30%, cassette ~15% (cassettes skewed to Tape Deck Finds).
//  - Media grade: skewed toward VG+ and NM (sellers rarely list worse than G+),
//    weights M 4%, NM 26%, VG+ 34%, VG 20%, G+ 10%, G 5%, F 1%.
//  - Price = format base × rarity multiplier × grade multiplier × log-normal noise (σ≈0.18).
//  - Quantity per listing: 1 + Poisson(λ=0.5), more for sealed reissues.
//  - Orders: Poisson arrivals ≈ 2.2/day over 60 days, 1–3 lines each, items mostly
//    from one seller. Older orders are delivered; recent ones are paid or shipped.
//  - Ratings: skewed positive (mean ≈ 4.5), as on real marketplaces.
import { hashPassword } from '../core/auth.js';
import { seedPolicies, POLICY_DEFAULTS } from '../core/policies.js';
import { quoteOrder } from '../core/pricing.js';
import { RELEASES, GENRES, SELLERS, BUYERS, REVIEW_TEXT } from './data.js';

function rng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: (arr) => arr[Math.floor(next() * arr.length)],
    weighted: (pairs) => {
      const total = pairs.reduce((s, [, w]) => s + w, 0);
      let r = next() * total;
      for (const [v, w] of pairs) { if ((r -= w) <= 0) return v; }
      return pairs[pairs.length - 1][0];
    },
    normal: () => Math.sqrt(-2 * Math.log(next() || 1e-9)) * Math.cos(2 * Math.PI * next()),
    poisson: (lambda) => { let k = 0, p = 1; const L = Math.exp(-lambda); do { k++; p *= next(); } while (p > L); return k - 1; },
  };
}

const GRADE_W = [['M', 4], ['NM', 26], ['VG+', 34], ['VG', 20], ['G+', 10], ['G', 5], ['F', 1]];
const GRADE_MULT = { M: 1.5, NM: 1.25, 'VG+': 1, VG: 0.75, 'G+': 0.55, G: 0.4, F: 0.25, P: 0.15 };
const FORMAT_BASE = { vinyl: 2400, cd: 900, cassette: 800 };
const RARITY_MULT = { 1: 1, 2: 1.3, 3: 1.8, 4: 3.2, 5: 6 };
const slug = (s) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');

const DESCRIPTIONS = {
  vinyl: ['Play-graded, not just visually graded. Cleaned on a vacuum machine.', 'Light sleeve wear, vinyl is glossy with a few faint marks that do not affect play.',
    'Original inner sleeve included. Spine is readable.', 'Sealed reissue, 180g pressing.', 'Plays through cleanly. Small seam split on the bottom edge of the jacket.'],
  cd: ['Disc has no scratches. Booklet and tray card included.', 'Jewel case replaced. Plays perfectly.', 'Light scuffs on the disc; tested and plays without skipping.', 'Original pressing with obi strip.'],
  cassette: ['Test-played end to end on a three-head deck. No warble.', 'J-card has light shelf wear. Tape plays clean.', 'Case replaced, original J-card. Pads intact.'],
};

export async function seedIfEmpty(db, opts = {}) {
  const { rows } = await db.query('SELECT count(*)::int AS n FROM users');
  if (rows[0].n > 0) return false;
  await seed(db, opts);
  return true;
}

export async function seed(db, { log = () => {}, now = new Date() } = {}) {
  const r = rng(20251203);
  const DAY = 864e5;
  const ago = (days) => new Date(now.getTime() - days * DAY);
  const policies = Object.fromEntries(POLICY_DEFAULTS.map((p) => [p.key, p.value]));

  await db.tx(async (tx) => {
    await seedPolicies(tx);

    // Categories (genres)
    const genreId = {};
    for (const g of GENRES) {
      const { rows } = await tx.query('INSERT INTO categories (name, slug) VALUES ($1,$2) RETURNING id', [g, slug(g)]);
      genreId[g] = rows[0].id;
    }

    // Users. One shared demo hash keeps seeding fast.
    const demoHash = await hashPassword('Demo1234', 20000);
    const adminHash = await hashPassword('Admin1234', 20000);
    await tx.query(`INSERT INTO users (email, password_hash, display_name, role, created_at) VALUES ('admin@soundstop.test',$1,'Avery Admin','admin',$2)`, [adminHash, ago(200)]);

    const sellerIds = [];
    for (const [i, s] of SELLERS.entries()) {
      const created = ago(i === SELLERS.length - 1 ? 3 : 180 - i * 15);
      const { rows: u } = await tx.query(
        `INSERT INTO users (email, password_hash, display_name, role, created_at) VALUES ($1,$2,$3,'seller',$4) RETURNING id`, [s.email, demoHash, s.name, created]);
      const { rows: sp } = await tx.query(
        `INSERT INTO seller_profiles (user_id, shop_name, bio, ships_from_state, handling_days, verified, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [u[0].id, s.shop, s.bio, s.state, s.handling, s.verified, created]);
      sellerIds.push({ id: sp[0].id, userId: u[0].id, ...s });
    }

    const buyers = [];
    for (const [i, [email, name, st, city, zip, line1]] of BUYERS.entries()) {
      const { rows: u } = await tx.query(
        `INSERT INTO users (email, password_hash, display_name, created_at) VALUES ($1,$2,$3,$4) RETURNING id`, [email, demoHash, name, ago(150 - i * 8)]);
      await tx.query(`INSERT INTO addresses (user_id, full_name, line1, city, state, postal_code, is_default) VALUES ($1,$2,$3,$4,$5,$6,true)`,
        [u[0].id, name, line1, city, st, zip]);
      buyers.push({ id: u[0].id, name, ship: { full_name: name, line1, line2: null, city, state: st, postal_code: zip, country: 'US' } });
    }

    // Listings
    const products = [];
    const fresh = sellerIds[sellerIds.length - 1];
    const established = sellerIds.slice(0, -1);
    for (const rel of RELEASES) {
      const [artist, title, year, label, cat, genres, rarity] = rel;
      const copies = 1 + r.poisson(rarity <= 2 ? 1.4 : 0.9);
      for (let c = 0; c < copies; c++) {
        const seller = r.next() < 0.08 ? fresh : r.pick(established);
        let format = seller.shop === 'Tape Deck Finds'
          ? r.weighted([['cassette', 70], ['cd', 20], ['vinyl', 10]])
          : seller.shop === 'Second Spin Audio'
            ? r.weighted([['cd', 55], ['vinyl', 40], ['cassette', 5]])
            : r.weighted([['vinyl', 62], ['cd', 28], ['cassette', 10]]);
        if (year < 1982 && format === 'cd' && r.next() < 0.5) format = 'vinyl'; // CDs of old albums are reissues
        const sealed = (year >= 2010 || seller === fresh) && r.next() < 0.6;
        const grade = sealed ? 'M' : r.weighted(GRADE_W);
        const sleeve = format === 'vinyl' ? (sealed ? 'M' : r.weighted(GRADE_W)) : null;
        const noise = Math.exp(r.normal() * 0.18);
        const price = Math.max(300, Math.round((FORMAT_BASE[format] * RARITY_MULT[rarity] * GRADE_MULT[grade] * noise) / 50) * 50 - 1);
        const qty = sealed ? 1 + r.poisson(2) : 1 + r.poisson(0.5);
        const created = ago(r.int(1, 120) + r.next());
        const desc = sealed ? 'Factory sealed.' : r.pick(DESCRIPTIONS[format]);
        const yearOut = format === 'cd' && year < 1984 ? null : year;
        const { rows } = await tx.query(
          `INSERT INTO products (seller_id, title, artist, format, media_condition, sleeve_condition, release_year, label, catalog_number,
             description, price_cents, quantity, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$13) RETURNING id`,
          [seller.id, title, artist, format, grade, sleeve, yearOut ?? year, label, format === 'vinyl' ? cat : null, desc, price, qty, created]);
        for (const g of genres) await tx.query('INSERT INTO product_categories VALUES ($1,$2)', [rows[0].id, genreId[g]]);
        products.push({ id: rows[0].id, seller, title, artist, format, grade, price, qty, created });
      }
    }
    log(`${products.length} listings from ${RELEASES.length} releases`);

    // Moderation examples: one outlier held for review, one removed counterfeit.
    const rumours = products.find((p) => p.title === 'Rumours' && p.format === 'vinyl');
    const { rows: held } = await tx.query(
      `INSERT INTO products (seller_id, title, artist, format, media_condition, sleeve_condition, release_year, label, description, price_cents, quantity, status, flag_reason, created_at)
       VALUES ($1,'Rumours','Fleetwood Mac','vinyl','VG','VG',1977,'Warner Bros.','Rare first press!!! Do not miss.',  45000, 1, 'pending_review', $2, $3) RETURNING id`,
      [fresh.id, `Price is ${(45000 / (rumours?.price || 2500)).toFixed(1)}× the median of other copies.`, ago(0.5)]);
    await tx.query('INSERT INTO product_categories VALUES ($1,$2)', [held[0].id, genreId.Rock]);
    const { rows: removed } = await tx.query(
      `INSERT INTO products (seller_id, title, artist, format, media_condition, release_year, description, price_cents, quantity, status, removal_reason, created_at)
       VALUES ($1,'Blonde','Frank Ocean','vinyl','M',2016,'Sealed. Ships fast.', 18999, 6, 'removed', 'Counterfeit: unofficial pressing with no label or catalog number.', $2) RETURNING id`,
      [established[6].id, ago(9)]);

    const { rows: admin } = await tx.query(`SELECT id FROM users WHERE role = 'admin'`);
    await tx.query(`INSERT INTO moderation_actions (admin_id, target_type, target_id, action, reason, created_at) VALUES ($1,'product',$2,'remove',$3,$4)`,
      [admin[0].id, String(removed[0].id), 'Counterfeit: unofficial pressing with no label or catalog number.', ago(8)]);

    // Order history
    const live = products.filter((p) => p.seller !== fresh);
    let orderCount = 0;
    const stock = new Map(products.map((p) => [p.id, p.qty]));
    for (let d = 60; d >= 0; d--) {
      const n = r.poisson(2.2);
      for (let k = 0; k < n; k++) {
        const buyer = r.pick(buyers);
        const placed = new Date(ago(d).getTime() - r.next() * DAY * 0.9);
        if (placed > now) continue;
        const first = r.pick(live);
        const pool = live.filter((p) => p.seller === first.seller && p.id !== first.id);
        const lines = [first];
        const extra = r.weighted([[0, 70], [1, 22], [2, 8]]);
        for (let e = 0; e < extra && pool.length; e++) lines.push(r.pick(pool));
        const uniq = [...new Map(lines.map((l) => [l.id, l])).values()].filter((l) => (stock.get(l.id) || 0) > 0 && l.created < placed);
        if (!uniq.length) continue;
        uniq.forEach((l) => stock.set(l.id, stock.get(l.id) - 1));
        const q = quoteOrder(uniq.map((l) => ({ seller_id: l.seller.id, format: l.format, quantity: 1, unit_price_cents: l.price })), policies, buyer.ship.state);
        const age = (now - placed) / DAY;
        const shipped = age > r.int(1, 3);
        const delivered = age > 5 + r.next() * 2;
        const cancelled = r.next() < 0.04 && !shipped;
        const status = cancelled ? 'cancelled' : delivered ? 'completed' : shipped ? 'in_fulfillment' : 'paid';
        orderCount++;
        const num = `SS-${(placed.getTime()).toString(36).toUpperCase().slice(-5)}${String(orderCount).padStart(3, '0')}`;
        const { rows: o } = await tx.query(
          `INSERT INTO orders (order_number, buyer_id, status, subtotal_cents, shipping_cents, tax_cents, total_cents, tax_rate_pct, ship_to, paid_at, cancelled_at, cancel_reason, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$10,$10) RETURNING id`,
          [num, buyer.id, status, q.subtotal_cents, q.shipping_cents, q.tax_cents, q.total_cents, q.tax_rate_pct, JSON.stringify(buyer.ship), placed,
            cancelled ? new Date(placed.getTime() + 3600e3) : null, cancelled ? 'Cancelled by buyer' : null]);
        const oid = o[0].id;
        await tx.query(`INSERT INTO payments (order_id, provider, provider_ref, amount_cents, status, card_brand, card_last4, created_at) VALUES ($1,'simulated',$2,$3,'succeeded','Visa','4242',$4)`,
          [oid, `sim_ch_seed${oid}`, q.total_cents, placed]);
        await tx.query(`INSERT INTO order_events (order_id, type, message, created_at) VALUES ($1,'placed','Order placed.',$2), ($1,'paid',$3,$2)`,
          [oid, placed, `Payment of $${(q.total_cents / 100).toFixed(2)} received (Visa ending 4242).`]);
        const shipAt = new Date(placed.getTime() + DAY * (0.5 + r.next() * 1.5));
        const delAt = new Date(shipAt.getTime() + DAY * (2 + r.next() * 3));
        const tracking = `9400${String(r.int(1e8, 9e8))}${String(r.int(1e8, 9e8))}${r.int(10, 99)}`;
        let first2 = true;
        for (const [idx, l] of uniq.entries()) {
          const itemStatus = cancelled ? 'cancelled' : delivered ? 'delivered' : shipped ? 'shipped' : 'pending';
          const { rows: oi } = await tx.query(
            `INSERT INTO order_items (order_id, product_id, seller_id, title_snapshot, artist_snapshot, format_snapshot, condition_snapshot, seller_name_snapshot,
               unit_price_cents, quantity, shipping_cents, commission_cents, status, carrier, tracking_number, shipped_at, delivered_at, cancelled_at, cancel_reason)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,1,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
            [oid, l.id, l.seller.id, l.title, l.artist, l.format, l.grade, l.seller.shop, l.price, first2 ? q.shipping_by_seller[l.seller.id] : 0, q.commission_cents[idx],
              itemStatus, shipped && !cancelled ? 'USPS' : null, shipped && !cancelled ? tracking : null, shipped && !cancelled ? shipAt : null,
              delivered && !cancelled ? delAt : null, cancelled ? placed : null, cancelled ? 'Cancelled by buyer' : null]);
          first2 = false;
          if (shipped && !cancelled) await tx.query(`INSERT INTO order_events (order_id, order_item_id, type, message, created_at) VALUES ($1,$2,'shipped',$3,$4)`,
            [oid, oi[0].id, `${l.artist} – ${l.title} shipped by ${l.seller.shop} via USPS (${tracking}).`, shipAt]);
          if (delivered && !cancelled) await tx.query(`INSERT INTO order_events (order_id, order_item_id, type, message, created_at) VALUES ($1,$2,'delivered',$3,$4)`,
            [oid, oi[0].id, `${l.artist} – ${l.title}: Delivered.`, delAt]);
        }
        if (cancelled) {
          uniq.forEach((l) => stock.set(l.id, stock.get(l.id) + 1));
          await tx.query(`INSERT INTO payments (order_id, provider, kind, provider_ref, amount_cents, status, card_brand, card_last4, created_at) VALUES ($1,'simulated','refund',$2,$3,'refunded','Visa','4242',$4)`,
            [oid, `sim_re_seed${oid}`, q.total_cents, new Date(placed.getTime() + 3600e3)]);
          await tx.query(`INSERT INTO order_events (order_id, type, message, created_at) VALUES ($1,'cancelled','Order cancelled: Cancelled by buyer.',$2)`, [oid, new Date(placed.getTime() + 3600e3)]);
        }
        if (delivered && !cancelled && r.next() < 0.62) {
          const rating = r.weighted([[5, 62], [4, 26], [3, 7], [2, 3], [1, 2]]);
          await tx.query(`INSERT INTO reviews (order_id, seller_id, buyer_id, rating, comment, seller_reply, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
            [oid, first.seller.id, buyer.id, rating, r.pick(REVIEW_TEXT[rating]),
              rating <= 3 && r.next() < 0.7 ? 'Sorry about that. We have changed our packaging, and refunded the difference.' : null,
              new Date(delAt.getTime() + DAY * r.next() * 3)]);
        }
      }
    }
    // Apply sold stock back to listings.
    for (const p of products) {
      const left = stock.get(p.id);
      if (left !== p.qty) await tx.query(`UPDATE products SET quantity = $2, status = CASE WHEN $2 = 0 THEN 'sold_out'::listing_status ELSE status END WHERE id = $1`, [p.id, left]);
    }
    log(`${orderCount} orders`);

    // A want list and welcome notifications for the demo buyer.
    const maya = buyers[0];
    await tx.query(`INSERT INTO want_list (user_id, query, format, max_price_cents) VALUES ($1,'Coltrane','vinyl',6000), ($1,'Portishead Dummy',NULL,NULL)`, [maya.id]);
    await tx.query(`INSERT INTO notifications (user_id, type, title, body, link, created_at) VALUES ($1,'welcome','Welcome to SoundStop','Save searches to your want list and we will tell you when a copy is listed.','#/account',$2)`, [maya.id, ago(1)]);
  });
}
