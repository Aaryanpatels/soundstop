// Catalog: search & filtering, listing detail with copy comparison, and
// seller listing management with policy checks (price bounds, outlier review,
// new-seller review, listing caps, duplicate detection).
import { badRequest, conflict, forbidden, notFound, policyViolation } from '../http.js';
import { GRADES, median } from '../pricing.js';
import { notify } from './community.js';

const PRODUCT_COLUMNS = `
  p.id, p.title, p.artist, p.format, p.media_condition, p.sleeve_condition, p.release_year,
  p.label, p.catalog_number, p.barcode, p.mbid, p.description, p.cover_url, p.price_cents,
  p.quantity, p.status, p.created_at, p.updated_at,
  s.id AS seller_id, s.shop_name AS seller_name, s.verified AS seller_verified, s.ships_from_state,
  coalesce((SELECT array_agg(c.name ORDER BY c.name) FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = p.id), '{}') AS genres`;

const SORTS = {
  relevance: null, // computed when q present, else newest
  newest: 'p.created_at DESC, p.id DESC',
  price_asc: 'p.price_cents ASC, p.id',
  price_desc: 'p.price_cents DESC, p.id',
  year_asc: 'p.release_year ASC NULLS LAST, p.id',
  year_desc: 'p.release_year DESC NULLS LAST, p.id',
  artist: 'lower(p.artist), lower(p.title), p.id',
};

/** Turn free text into a prefix-matching tsquery: "pink flo" -> pink:* & flo:* */
export function toPrefixQuery(q) {
  const tokens = String(q || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return tokens.slice(0, 8).map((t) => `${t}:*`).join(' & ');
}

export async function searchProducts({ db }, f) {
  const where = [`p.status = 'active'`, `p.quantity > 0`, `u.status = 'active'`];
  const vals = [];
  const add = (v) => { vals.push(v); return `$${vals.length}`; };
  let rank = null;

  if (f.q) {
    const tsq = toPrefixQuery(f.q);
    const digits = f.q.replace(/\D/g, '');
    if (tsq) {
      const ph = add(tsq);
      const barcodeClause = digits.length >= 8 ? ` OR p.barcode = ${add(digits)}` : '';
      where.push(`(p.search @@ to_tsquery('simple', ${ph})${barcodeClause})`);
      rank = `ts_rank(p.search, to_tsquery('simple', ${ph}))`;
    }
  }
  if (f.format?.length) where.push(`p.format::text = ANY(${add(f.format)}::text[])`);
  if (f.genre?.length) where.push(`EXISTS (SELECT 1 FROM product_categories pc JOIN categories c ON c.id = pc.category_id WHERE pc.product_id = p.id AND c.slug = ANY(${add(f.genre)}))`);
  if (f.min_condition) where.push(`array_position(${add(GRADES)}::text[], p.media_condition::text) <= ${add(GRADES.indexOf(f.min_condition) + 1)}`);
  if (f.min_price != null) where.push(`p.price_cents >= ${add(f.min_price)}`);
  if (f.max_price != null) where.push(`p.price_cents <= ${add(f.max_price)}`);
  if (f.year_from != null) where.push(`p.release_year >= ${add(f.year_from)}`);
  if (f.year_to != null) where.push(`p.release_year <= ${add(f.year_to)}`);
  if (f.seller_id) where.push(`p.seller_id = ${add(f.seller_id)}`);
  if (f.artist) where.push(`lower(p.artist) = lower(${add(f.artist)})`);

  const order = f.sort === 'relevance' || (!f.sort && rank)
    ? (rank ? `${rank} DESC, p.created_at DESC` : SORTS.newest)
    : SORTS[f.sort] || SORTS.newest;

  const limit = f.limit ?? 20;
  const offset = f.offset ?? 0;
  const sql = `
    SELECT ${PRODUCT_COLUMNS}, count(*) OVER()::int AS total
    FROM products p JOIN seller_profiles s ON s.id = p.seller_id JOIN users u ON u.id = s.user_id
    WHERE ${where.join(' AND ')}
    ORDER BY ${order}
    LIMIT ${add(limit)} OFFSET ${add(offset)}`;
  const { rows } = await db.query(sql, vals);
  const total = rows[0]?.total ?? (offset > 0 ? (await countOnly(db, where, vals.slice(0, -2))) : 0);
  rows.forEach((r) => delete r.total);
  return { count: rows.length, total, limit, offset, products: rows };
}

async function countOnly(db, where, vals) {
  const { rows } = await db.query(
    `SELECT count(*)::int AS n FROM products p JOIN seller_profiles s ON s.id = p.seller_id JOIN users u ON u.id = s.user_id WHERE ${where.join(' AND ')}`, vals);
  return rows[0].n;
}

export async function facets({ db }) {
  const [{ rows: genres }, { rows: formats }, { rows: years }] = await Promise.all([
    db.query(`SELECT c.name, c.slug, count(p.id)::int AS n FROM categories c
              LEFT JOIN product_categories pc ON pc.category_id = c.id
              LEFT JOIN products p ON p.id = pc.product_id AND p.status = 'active' AND p.quantity > 0
              WHERE c.is_active GROUP BY c.id ORDER BY c.name`),
    db.query(`SELECT format, count(*)::int AS n FROM products WHERE status = 'active' AND quantity > 0 GROUP BY format`),
    db.query(`SELECT min(release_year) AS min, max(release_year) AS max, min(price_cents) AS min_price, max(price_cents) AS max_price FROM products WHERE status = 'active'`),
  ]);
  return { genres, formats, ranges: years[0] };
}

export async function getProduct({ db, policies }, id, viewer) {
  const { rows } = await db.query(
    `SELECT ${PRODUCT_COLUMNS}, p.flag_reason, p.removal_reason, u.status AS seller_user_status, s.handling_days
     FROM products p JOIN seller_profiles s ON s.id = p.seller_id JOIN users u ON u.id = s.user_id WHERE p.id = $1`, [id]);
  const p = rows[0];
  if (!p) throw notFound('Listing');
  const isOwner = viewer?.seller_id === p.seller_id;
  const isAdmin = viewer?.role === 'admin';
  const publicVisible = ['active', 'sold_out'].includes(p.status) && p.seller_user_status === 'active';
  if (!publicVisible && !isOwner && !isAdmin) throw notFound('Listing');
  if (!isOwner && !isAdmin) { delete p.flag_reason; delete p.removal_reason; }
  delete p.seller_user_status;

  const pol = await policies.all();
  const [{ rows: copies }, { rows: seller }] = await Promise.all([
    // Other copies of the same release: the core "compare two copies" use case.
    db.query(
      `SELECT p.id, p.format, p.media_condition, p.sleeve_condition, p.price_cents, p.quantity, p.release_year, p.label,
              s.id AS seller_id, s.shop_name AS seller_name, s.verified AS seller_verified,
              (SELECT round(avg(rating)::numeric, 1)::float FROM reviews r WHERE r.seller_id = s.id AND NOT r.is_hidden) AS seller_rating
       FROM products p JOIN seller_profiles s ON s.id = p.seller_id JOIN users u ON u.id = s.user_id
       WHERE lower(p.artist) = lower($1) AND lower(p.title) = lower($2) AND p.id <> $3
         AND p.status = 'active' AND p.quantity > 0 AND u.status = 'active'
       ORDER BY array_position($4::text[], p.media_condition::text), p.price_cents LIMIT 12`,
      [p.artist, p.title, p.id, GRADES]),
    db.query(
      `SELECT (SELECT round(avg(rating)::numeric, 2)::float FROM reviews r WHERE r.seller_id = $1 AND NOT r.is_hidden) AS rating_avg,
              (SELECT count(*)::int FROM reviews r WHERE r.seller_id = $1 AND NOT r.is_hidden) AS rating_count,
              (SELECT coalesce(sum(quantity),0)::int FROM order_items WHERE seller_id = $1 AND status = 'delivered') AS sales_count`, [p.seller_id]),
  ]);
  const prices = [p.price_cents, ...copies.filter((c) => c.format === p.format).map((c) => c.price_cents)];
  const rate = pol.shipping_rates_cents[p.format];
  return {
    ...p,
    seller: { id: p.seller_id, shop_name: p.seller_name, verified: p.seller_verified, ships_from_state: p.ships_from_state, handling_days: p.handling_days, ...seller[0] },
    low_stock: p.quantity > 0 && p.quantity <= pol.low_stock_threshold,
    max_per_order: pol.cart_item_max_qty,
    shipping: { first_cents: rate.first, additional_cents: rate.additional, free_threshold_cents: pol.free_shipping_threshold_cents },
    market: { median_cents: median(prices), copies: prices.length },
    other_copies: copies,
  };
}

// ── Seller listing management ───────────────────────────────────────────────

async function sellerStanding(db, sellerId) {
  const { rows } = await db.query(
    `SELECT s.verified,
       (SELECT coalesce(sum(quantity),0)::int FROM order_items WHERE seller_id = s.id AND status = 'delivered') AS sales,
       (SELECT count(*)::int FROM products WHERE seller_id = s.id AND status IN ('active','pending_review')) AS live
     FROM seller_profiles s WHERE s.id = $1`, [sellerId]);
  return rows[0];
}

/**
 * Apply listing policies. Returns { status, flag_reason } for the listing,
 * or throws a policy violation the seller sees verbatim.
 */
async function evaluateListing(db, pol, sellerId, l, excludeId = null) {
  if (l.price_cents < pol.min_price_cents) throw policyViolation(`Price must be at least $${(pol.min_price_cents / 100).toFixed(2)}.`, 'min_price_cents');
  if (l.price_cents > pol.max_price_cents) throw policyViolation(`Price must be at most $${(pol.max_price_cents / 100).toFixed(2)}.`, 'max_price_cents');

  const { rows: same } = await db.query(
    `SELECT price_cents FROM products WHERE lower(artist) = lower($1) AND lower(title) = lower($2) AND format = $3
       AND status IN ('active','sold_out') AND ($4::int IS NULL OR id <> $4)`,
    [l.artist, l.title, l.format, excludeId]);
  const med = median(same.map((r) => r.price_cents));
  if (med && same.length >= 2 && l.price_cents > med * pol.price_outlier_multiplier) {
    return { status: 'pending_review', flag_reason: `Price is ${(l.price_cents / med).toFixed(1)}× the median of ${same.length} other copies ($${(med / 100).toFixed(2)}).` };
  }
  const st = await sellerStanding(db, sellerId);
  if (!st.verified && st.sales < pol.new_seller_min_sales && l.price_cents >= pol.new_seller_review_threshold_cents) {
    return { status: 'pending_review', flag_reason: `New seller (${st.sales} completed sales) listing at or above $${(pol.new_seller_review_threshold_cents / 100).toFixed(2)}.` };
  }
  return { status: 'active', flag_reason: null };
}

async function setGenres(db, productId, genres = []) {
  await db.query('DELETE FROM product_categories WHERE product_id = $1', [productId]);
  if (!genres.length) return;
  const { rows } = await db.query('SELECT id FROM categories WHERE slug = ANY($1) OR lower(name) = ANY($2)', [genres, genres.map((g) => g.toLowerCase())]);
  for (const r of rows) await db.query('INSERT INTO product_categories (product_id, category_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [productId, r.id]);
}

export async function createProduct(deps, seller, l) {
  const { db, policies } = deps;
  const pol = await policies.all();
  const st = await sellerStanding(db, seller.seller_id);
  if (!st.verified && st.live >= pol.max_active_listings_unverified) {
    throw policyViolation(`Unverified sellers can have up to ${pol.max_active_listings_unverified} live listings. Ask an admin to verify your shop.`, 'max_active_listings_unverified');
  }
  const dup = await db.query(
    `SELECT id FROM products WHERE seller_id = $1 AND lower(artist) = lower($2) AND lower(title) = lower($3)
       AND format = $4 AND media_condition = $5 AND coalesce(sleeve_condition::text,'') = coalesce($6,'') AND status IN ('active','sold_out','pending_review')`,
    [seller.seller_id, l.artist, l.title, l.format, l.media_condition, l.sleeve_condition || null]);
  if (dup.rows.length) {
    throw conflict('You already list this release in the same format and condition. Increase the quantity on that listing instead.', { existing_id: dup.rows[0].id });
  }
  const verdict = await evaluateListing(db, pol, seller.seller_id, l);
  const id = await db.tx(async (tx) => {
    const { rows } = await tx.query(
      `INSERT INTO products (seller_id, title, artist, format, media_condition, sleeve_condition, release_year, label,
         catalog_number, barcode, mbid, description, cover_url, price_cents, quantity, status, flag_reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
      [seller.seller_id, l.title.trim(), l.artist.trim(), l.format, l.media_condition, l.sleeve_condition || null, l.release_year || null,
        l.label || null, l.catalog_number || null, l.barcode || null, l.mbid || null, l.description || null, l.cover_url || null,
        l.price_cents, l.quantity, verdict.status, verdict.flag_reason]);
    await setGenres(tx, rows[0].id, l.genres);
    if (l.cover_url) await tx.query('INSERT INTO product_images (product_id, url, is_primary) VALUES ($1,$2,true)', [rows[0].id, l.cover_url]);
    return rows[0].id;
  });
  if (verdict.status === 'active') await matchWantLists(deps, id);
  return { id, status: verdict.status, flag_reason: verdict.flag_reason };
}

async function ownProduct(db, user, id) {
  const { rows } = await db.query('SELECT * FROM products WHERE id = $1', [id]);
  const p = rows[0];
  if (!p) throw notFound('Listing');
  if (p.seller_id !== user.seller_id) throw forbidden('You can only change your own listings.');
  return p;
}

export async function updateProduct(deps, user, id, patch) {
  const { db, policies } = deps;
  const p = await ownProduct(db, user, id);
  if (p.status === 'removed') throw forbidden('An admin removed this listing, so it cannot be edited.');
  const next = { ...p, ...patch };
  let status = p.status;
  let flag = p.flag_reason;
  const priceOrIdentityChanged = ['price_cents', 'artist', 'title', 'format'].some((k) => patch[k] !== undefined && patch[k] !== p[k]);
  if (priceOrIdentityChanged) {
    const verdict = await evaluateListing(db, await policies.all(), p.seller_id, next, p.id);
    if (verdict.status === 'pending_review') { status = 'pending_review'; flag = verdict.flag_reason; }
    else if (p.status === 'pending_review' && !p.flag_reason?.startsWith('Admin')) { status = 'active'; flag = null; }
  }
  if (patch.status === 'inactive' || patch.status === 'active') {
    if (patch.status === 'active' && p.status === 'pending_review') throw policyViolation('This listing is waiting for admin review.', 'price_outlier_multiplier');
    status = patch.status;
  }
  if (next.quantity === 0 && status === 'active') status = 'sold_out';
  if (next.quantity > 0 && status === 'sold_out') status = 'active';

  const cols = ['title', 'artist', 'format', 'media_condition', 'sleeve_condition', 'release_year', 'label', 'catalog_number', 'barcode', 'description', 'cover_url', 'price_cents', 'quantity'];
  const sets = []; const vals = [];
  for (const c of cols) if (patch[c] !== undefined) { vals.push(patch[c]); sets.push(`${c} = $${vals.length}`); }
  vals.push(status); sets.push(`status = $${vals.length}`);
  vals.push(flag); sets.push(`flag_reason = $${vals.length}`);
  vals.push(id);
  await db.tx(async (tx) => {
    await tx.query(`UPDATE products SET ${sets.join(', ')}, updated_at = now() WHERE id = $${vals.length}`, vals);
    if (patch.genres) await setGenres(tx, id, patch.genres);
  });
  if (status === 'active' && p.status !== 'active') await matchWantLists(deps, id);
  return { id, status, flag_reason: flag };
}

/** Sellers delete listings; once a listing has order history it is deactivated instead. */
export async function deleteProduct({ db }, user, id) {
  const p = await ownProduct(db, user, id);
  const { rows } = await db.query('SELECT 1 FROM order_items WHERE product_id = $1 LIMIT 1', [id]);
  if (rows.length) {
    await db.query(`UPDATE products SET status = 'inactive', updated_at = now() WHERE id = $1`, [id]);
    await db.query('DELETE FROM cart_items WHERE product_id = $1', [id]);
    return { deleted: false, deactivated: true, message: 'This listing has order history, so it was deactivated instead of deleted.' };
  }
  await db.query('DELETE FROM products WHERE id = $1', [p.id]);
  return { deleted: true };
}

export async function sellerListings({ db }, sellerId, { status, q } = {}) {
  const vals = [sellerId];
  let where = 'p.seller_id = $1';
  if (status) { vals.push(status); where += ` AND p.status = $${vals.length}`; }
  if (q) { vals.push(`%${q}%`); where += ` AND (p.title ILIKE $${vals.length} OR p.artist ILIKE $${vals.length})`; }
  const { rows } = await db.query(
    `SELECT ${PRODUCT_COLUMNS}, p.flag_reason, p.removal_reason,
       (SELECT coalesce(sum(oi.quantity),0)::int FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.product_id = p.id AND o.status NOT IN ('cancelled','expired','pending_payment') AND oi.status <> 'cancelled') AS sold
     FROM products p JOIN seller_profiles s ON s.id = p.seller_id WHERE ${where} ORDER BY p.updated_at DESC`, vals);
  return rows;
}

export async function listCategories({ db }) {
  const { rows } = await db.query('SELECT id, name, slug, parent_id FROM categories WHERE is_active ORDER BY name');
  return rows;
}

export async function createCategory({ db }, { name, parent_id }) {
  const slug = name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
  if (!slug) throw badRequest('Category name needs letters or numbers.');
  const exists = await db.query('SELECT 1 FROM categories WHERE lower(name) = lower($1) OR slug = $2', [name, slug]);
  if (exists.rows.length) throw conflict('That category already exists.');
  if (parent_id) {
    const parent = await db.query('SELECT 1 FROM categories WHERE id = $1', [parent_id]);
    if (!parent.rows.length) throw notFound('Parent category');
  }
  const { rows } = await db.query('INSERT INTO categories (name, slug, parent_id) VALUES ($1,$2,$3) RETURNING *', [name.trim(), slug, parent_id || null]);
  return rows[0];
}

/** Notify buyers whose want list matches a newly live listing (automation). */
export async function matchWantLists({ db }, productId) {
  const { rows } = await db.query(
    `SELECT w.id, w.user_id, w.query, p.title, p.artist, p.format, p.price_cents
     FROM want_list w JOIN products p ON p.id = $1
     JOIN seller_profiles s ON s.id = p.seller_id
     WHERE p.status = 'active' AND w.user_id <> s.user_id
       AND p.search @@ to_tsquery('simple', regexp_replace(trim(regexp_replace(lower(w.query), '[^[:alnum:]]+', ' ', 'g')), ' +', ':* & ', 'g') || ':*')
       AND (w.format IS NULL OR w.format = p.format)
       AND (w.max_price_cents IS NULL OR p.price_cents <= w.max_price_cents)`, [productId]);
  for (const m of rows) {
    await notify(db, m.user_id, {
      type: 'want_list_match',
      title: `Found on your want list: ${m.artist} – ${m.title}`,
      body: `A ${m.format} copy was just listed for $${(m.price_cents / 100).toFixed(2)}. It matched "${m.query}".`,
      link: `#/record/${productId}`,
    });
    await db.query('UPDATE want_list SET last_matched_at = now() WHERE id = $1', [m.id]);
  }
  return rows.length;
}
