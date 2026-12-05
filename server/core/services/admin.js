// Admin moderation, policy management and marketplace analytics.
import { badRequest, conflict, notFound, forbidden } from '../http.js';
import { validatePolicyValue } from '../policies.js';
import { notify } from './community.js';
import { matchWantLists } from './catalog.js';

async function log(db, adminId, target_type, target_id, action, reason) {
  await db.query('INSERT INTO moderation_actions (admin_id, target_type, target_id, action, reason) VALUES ($1,$2,$3,$4,$5)',
    [adminId, target_type, String(target_id), action, reason || null]);
}

export async function adminListings({ db }, { q, status, flagged, limit = 50, offset = 0 }) {
  const vals = []; const where = ['true'];
  if (q) { vals.push(`%${q}%`); where.push(`(p.title ILIKE $${vals.length} OR p.artist ILIKE $${vals.length} OR s.shop_name ILIKE $${vals.length})`); }
  if (status) { vals.push(status); where.push(`p.status = $${vals.length}`); }
  if (flagged) where.push(`p.status = 'pending_review'`);
  vals.push(limit, offset);
  const { rows } = await db.query(
    `SELECT p.id, p.title, p.artist, p.format, p.media_condition, p.price_cents, p.quantity, p.status, p.flag_reason,
            p.removal_reason, p.created_at, p.cover_url, s.id AS seller_id, s.shop_name AS seller_name, s.verified AS seller_verified,
            count(*) OVER()::int AS total
     FROM products p JOIN seller_profiles s ON s.id = p.seller_id
     WHERE ${where.join(' AND ')} ORDER BY (p.status = 'pending_review') DESC, p.created_at DESC
     LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
  const total = rows[0]?.total ?? 0;
  rows.forEach((r) => delete r.total);
  return { total, listings: rows };
}

async function productWithSeller(db, id) {
  const { rows } = await db.query(
    `SELECT p.*, s.user_id AS seller_user_id, s.shop_name FROM products p JOIN seller_profiles s ON s.id = p.seller_id WHERE p.id = $1`, [id]);
  if (!rows[0]) throw notFound('Listing');
  return rows[0];
}

/** Remove a listing: hidden from buyers, kept for order history, reason saved and sent to the seller. */
export async function removeListing({ db }, admin, id, reason) {
  const p = await productWithSeller(db, id);
  if (p.status === 'removed') throw conflict('This listing is already removed.');
  await db.tx(async (tx) => {
    await tx.query(`UPDATE products SET status = 'removed', removal_reason = $2, updated_at = now() WHERE id = $1`, [id, reason]);
    await tx.query('DELETE FROM cart_items WHERE product_id = $1', [id]);
    await log(tx, admin.id, 'product', id, 'remove', reason);
    await notify(tx, p.seller_user_id, { type: 'listing_removed', title: `Your listing "${p.artist} – ${p.title}" was removed`, body: `Reason: ${reason}`, link: '#/sell/listings' });
  });
  return { id, status: 'removed' };
}

export async function restoreListing({ db }, admin, id, reason) {
  const p = await productWithSeller(db, id);
  if (p.status !== 'removed') throw conflict('Only removed listings can be restored.');
  const status = p.quantity > 0 ? 'active' : 'sold_out';
  await db.query(`UPDATE products SET status = $2, removal_reason = NULL, updated_at = now() WHERE id = $1`, [id, status]);
  await log(db, admin.id, 'product', id, 'restore', reason);
  await notify(db, p.seller_user_id, { type: 'listing_restored', title: `Your listing "${p.artist} – ${p.title}" was restored`, body: reason || null, link: '#/sell/listings' });
  return { id, status };
}

export async function approveListing(deps, admin, id) {
  const { db } = deps;
  const p = await productWithSeller(db, id);
  if (p.status !== 'pending_review') throw conflict('This listing is not waiting for review.');
  await db.query(`UPDATE products SET status = $2, flag_reason = NULL, updated_at = now() WHERE id = $1`, [id, p.quantity > 0 ? 'active' : 'sold_out']);
  await log(db, admin.id, 'product', id, 'approve', p.flag_reason);
  await notify(db, p.seller_user_id, { type: 'listing_approved', title: `"${p.artist} – ${p.title}" passed review and is live`, link: `#/record/${id}` });
  await matchWantLists(deps, id);
  return { id, status: 'active' };
}

export async function adminUsers({ db }, { q, role, status }) {
  const vals = []; const where = ['true'];
  if (q) { vals.push(`%${q}%`); where.push(`(u.email ILIKE $${vals.length} OR u.display_name ILIKE $${vals.length} OR s.shop_name ILIKE $${vals.length})`); }
  if (role) { vals.push(role); where.push(`u.role = $${vals.length}`); }
  if (status) { vals.push(status); where.push(`u.status = $${vals.length}`); }
  const { rows } = await db.query(
    `SELECT u.id, u.email, u.display_name, u.role, u.status, u.suspended_reason, u.created_at, u.last_login_at,
            s.id AS seller_id, s.shop_name, s.verified,
            (SELECT count(*)::int FROM orders o WHERE o.buyer_id = u.id AND o.status NOT IN ('pending_payment','expired')) AS orders,
            (SELECT count(*)::int FROM products p WHERE p.seller_id = s.id AND p.status = 'active') AS active_listings
     FROM users u LEFT JOIN seller_profiles s ON s.user_id = u.id WHERE ${where.join(' AND ')} ORDER BY u.created_at DESC LIMIT 200`, vals);
  return rows;
}

export async function setUserStatus({ db }, admin, userId, { status, reason }) {
  if (userId === admin.id) throw forbidden('You cannot suspend your own account.');
  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
  const u = rows[0];
  if (!u) throw notFound('User');
  if (u.role === 'admin') throw forbidden('Admins cannot be suspended here.');
  if (u.status === status) throw conflict(`This account is already ${status}.`);
  if (status === 'suspended' && !reason) throw badRequest('Give a reason for the suspension.');
  await db.tx(async (tx) => {
    await tx.query('UPDATE users SET status = $2, suspended_reason = $3 WHERE id = $1', [userId, status, status === 'suspended' ? reason : null]);
    if (status === 'suspended') {
      // Release stock held by the suspended user's unpaid orders and empty their cart.
      await tx.query(`DELETE FROM cart_items WHERE cart_id IN (SELECT id FROM carts WHERE user_id = $1)`, [userId]);
    }
    await log(tx, admin.id, 'user', userId, status === 'suspended' ? 'suspend' : 'reinstate', reason);
  });
  return { id: userId, status };
}

export async function verifySeller({ db }, admin, sellerId, verified) {
  const { rows } = await db.query('UPDATE seller_profiles SET verified = $2 WHERE id = $1 RETURNING user_id, shop_name', [sellerId, verified]);
  if (!rows[0]) throw notFound('Seller');
  await log(db, admin.id, 'user', rows[0].user_id, verified ? 'verify_seller' : 'unverify_seller', rows[0].shop_name);
  if (verified) await notify(db, rows[0].user_id, { type: 'verified', title: `${rows[0].shop_name} is now a verified seller`, body: 'Listing limits and new-seller price reviews no longer apply.', link: '#/sell' });
  return { seller_id: sellerId, verified };
}

export async function hideReview({ db }, admin, reviewId, reason) {
  const { rows } = await db.query('UPDATE reviews SET is_hidden = true WHERE id = $1 RETURNING id', [reviewId]);
  if (!rows[0]) throw notFound('Review');
  await log(db, admin.id, 'review', reviewId, 'hide', reason);
}

export async function listPolicies({ db }, { q } = {}) {
  if (q) {
    const tokens = String(q).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    if (!tokens.length) return [];
    const tsq = tokens.map((t) => `${t}:*`).join(' | ');
    const { rows } = await db.query(
      `SELECT key, category, label, description, value_type, value, constraints, updated_at,
              ts_headline('english', description, to_tsquery('english', $1), 'StartSel=<mark>,StopSel=</mark>,HighlightAll=true') AS highlight
       FROM business_policies WHERE search @@ to_tsquery('english', $1)
       ORDER BY ts_rank(search, to_tsquery('english', $1)) DESC`, [tsq]);
    return rows;
  }
  const { rows } = await db.query('SELECT key, category, label, description, value_type, value, constraints, updated_at FROM business_policies ORDER BY category, label');
  return rows;
}

export async function updatePolicy({ db, policies }, admin, key, value, reason) {
  const clean = validatePolicyValue(key, value);
  const { rows: before } = await db.query('SELECT value FROM business_policies WHERE key = $1', [key]);
  if (!before[0]) throw notFound('Policy');
  await db.query('UPDATE business_policies SET value = $2, updated_at = now(), updated_by = $3 WHERE key = $1', [key, JSON.stringify(clean), admin.id]);
  await log(db, admin.id, 'policy', key, 'update', `${JSON.stringify(before[0].value)} → ${JSON.stringify(clean)}${reason ? ` (${reason})` : ''}`);
  policies.invalidate();
  return { key, value: clean };
}

export async function auditLog({ db }) {
  const { rows } = await db.query(
    `SELECT m.*, u.display_name AS admin_name FROM moderation_actions m LEFT JOIN users u ON u.id = m.admin_id ORDER BY m.created_at DESC LIMIT 100`);
  return rows;
}

// ── Analytics ───────────────────────────────────────────────────────────────

const PAID = `o.status IN ('paid','in_fulfillment','completed')`;

export async function adminDashboard({ db, policies }) {
  const pol = await policies.all();
  const q = (sql, v = []) => db.query(sql, v).then((r) => r.rows);
  const [kpi, prev, daily, byFormat, byStatus, topSellers, late, genres] = await Promise.all([
    q(`SELECT coalesce(sum(oi.unit_price_cents * oi.quantity),0)::int AS gmv, coalesce(sum(oi.commission_cents),0)::int AS revenue,
              count(DISTINCT o.id)::int AS orders, count(DISTINCT o.buyer_id)::int AS buyers
       FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE ${PAID} AND oi.status <> 'cancelled' AND o.paid_at > now() - interval '30 days'`),
    q(`SELECT coalesce(sum(oi.unit_price_cents * oi.quantity),0)::int AS gmv, count(DISTINCT o.id)::int AS orders
       FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE ${PAID} AND oi.status <> 'cancelled'
         AND o.paid_at BETWEEN now() - interval '60 days' AND now() - interval '30 days'`),
    q(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
              coalesce((SELECT sum(oi.unit_price_cents * oi.quantity) FROM orders o JOIN order_items oi ON oi.order_id = o.id
                        WHERE ${PAID} AND oi.status <> 'cancelled' AND o.paid_at::date = d::date), 0)::int AS gmv
       FROM generate_series(now()::date - 29, now()::date, interval '1 day') d ORDER BY d`),
    q(`SELECT oi.format_snapshot AS format, sum(oi.quantity)::int AS units, sum(oi.unit_price_cents * oi.quantity)::int AS gmv
       FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE ${PAID} AND oi.status <> 'cancelled' GROUP BY 1 ORDER BY 3 DESC`),
    q(`SELECT status, count(*)::int AS n FROM orders GROUP BY status`),
    q(`SELECT s.id, s.shop_name, s.verified, sum(oi.unit_price_cents * oi.quantity)::int AS gmv, sum(oi.quantity)::int AS units,
              (SELECT round(avg(rating)::numeric,1)::float FROM reviews r WHERE r.seller_id = s.id AND NOT r.is_hidden) AS rating
       FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN seller_profiles s ON s.id = oi.seller_id
       WHERE ${PAID} AND oi.status <> 'cancelled' GROUP BY s.id ORDER BY gmv DESC LIMIT 5`),
    q(`SELECT count(*)::int AS n FROM order_items oi JOIN orders o ON o.id = oi.order_id
       WHERE oi.status = 'pending' AND ${PAID} AND o.paid_at < now() - ($1 || ' days')::interval`, [String(pol.seller_ship_deadline_days)]),
    q(`SELECT c.name, sum(oi.quantity)::int AS units FROM orders o JOIN order_items oi ON oi.order_id = o.id
       JOIN product_categories pc ON pc.product_id = oi.product_id JOIN categories c ON c.id = pc.category_id
       WHERE ${PAID} AND oi.status <> 'cancelled' GROUP BY c.name ORDER BY units DESC LIMIT 8`),
  ]);
  const { rows: listings } = await db.query(`SELECT status, count(*)::int AS n FROM products GROUP BY status`);
  const { rows: users } = await db.query(`SELECT role, count(*)::int AS n FROM users WHERE status = 'active' GROUP BY role`);
  return {
    kpi: { ...kpi[0], prev_gmv: prev[0].gmv, prev_orders: prev[0].orders, late_shipments: late[0].n, take_rate_pct: pol.commission_rate_pct },
    daily, by_format: byFormat, orders_by_status: byStatus, top_sellers: topSellers, top_genres: genres,
    listings_by_status: listings, users_by_role: users,
  };
}

export async function sellerDashboard({ db, policies }, seller) {
  const pol = await policies.all();
  const q = (sql, v) => db.query(sql, v).then((r) => r.rows);
  const sid = seller.seller_id;
  const [kpi, daily, top, toShip, inv] = await Promise.all([
    q(`SELECT coalesce(sum(oi.unit_price_cents * oi.quantity),0)::int AS gross,
              coalesce(sum(oi.unit_price_cents * oi.quantity + oi.shipping_cents - oi.commission_cents),0)::int AS payout,
              coalesce(sum(oi.commission_cents),0)::int AS fees, coalesce(sum(oi.quantity),0)::int AS units
       FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.seller_id = $1 AND ${PAID} AND oi.status <> 'cancelled'
         AND o.paid_at > now() - interval '30 days'`, [sid]),
    q(`SELECT to_char(d, 'YYYY-MM-DD') AS day,
              coalesce((SELECT sum(oi.unit_price_cents * oi.quantity) FROM order_items oi JOIN orders o ON o.id = oi.order_id
                        WHERE oi.seller_id = $1 AND ${PAID} AND oi.status <> 'cancelled' AND o.paid_at::date = d::date), 0)::int AS gross
       FROM generate_series(now()::date - 29, now()::date, interval '1 day') d ORDER BY d`, [sid]),
    q(`SELECT oi.artist_snapshot AS artist, oi.title_snapshot AS title, oi.format_snapshot AS format, sum(oi.quantity)::int AS units,
              sum(oi.unit_price_cents * oi.quantity)::int AS gross
       FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.seller_id = $1 AND ${PAID} AND oi.status <> 'cancelled'
       GROUP BY 1,2,3 ORDER BY gross DESC LIMIT 5`, [sid]),
    q(`SELECT count(*)::int AS pending,
              count(*) FILTER (WHERE o.paid_at < now() - ($2 || ' days')::interval)::int AS overdue
       FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.seller_id = $1 AND oi.status = 'pending' AND ${PAID}`, [sid, String(pol.seller_ship_deadline_days)]),
    q(`SELECT status, count(*)::int AS n, coalesce(sum(quantity),0)::int AS copies, coalesce(sum(price_cents * quantity),0)::int AS value
       FROM products WHERE seller_id = $1 GROUP BY status`, [sid]),
  ]);
  const { rows: rating } = await db.query(
    `SELECT round(avg(rating)::numeric,2)::float AS avg, count(*)::int AS n FROM reviews WHERE seller_id = $1 AND NOT is_hidden`, [sid]);
  return { kpi: kpi[0], daily, top_items: top, to_ship: toShip[0], inventory: inv, rating: rating[0], commission_rate_pct: pol.commission_rate_pct, ship_deadline_days: pol.seller_ship_deadline_days };
}
