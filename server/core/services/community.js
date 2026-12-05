// Notifications, seller reviews (purchase-verified) and want lists.
import { badRequest, conflict, forbidden, notFound, policyViolation } from '../http.js';

export async function notify(db, userId, { type, title, body = null, link = null }) {
  await db.query('INSERT INTO notifications (user_id, type, title, body, link) VALUES ($1,$2,$3,$4,$5)', [userId, type, title, body, link]);
}

export async function listNotifications({ db }, userId, { unreadOnly = false } = {}) {
  const { rows } = await db.query(
    `SELECT * FROM notifications WHERE user_id = $1 ${unreadOnly ? 'AND read_at IS NULL' : ''} ORDER BY created_at DESC LIMIT 50`, [userId]);
  const { rows: c } = await db.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]);
  return { unread: c[0].n, notifications: rows };
}

export async function markNotificationsRead({ db }, userId, ids) {
  if (ids?.length) await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND id = ANY($2) AND read_at IS NULL', [userId, ids]);
  else await db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [userId]);
}

// ── Reviews ─────────────────────────────────────────────────────────────────

/** Which sellers from this order the buyer may review right now, and why not otherwise. */
export async function reviewEligibility({ db, policies }, buyerId, orderId) {
  const pol = await policies.all();
  const { rows } = await db.query(
    `SELECT oi.seller_id, max(oi.seller_name_snapshot) AS seller_name, max(oi.delivered_at) AS delivered_at,
            bool_or(oi.status = 'delivered') AS any_delivered,
            (SELECT id FROM reviews r WHERE r.order_id = o.id AND r.seller_id = oi.seller_id) AS review_id
     FROM orders o JOIN order_items oi ON oi.order_id = o.id
     WHERE o.id = $1 AND o.buyer_id = $2 GROUP BY oi.seller_id, o.id`, [orderId, buyerId]);
  const now = Date.now();
  return rows.map((r) => {
    let reason = null;
    if (r.review_id) reason = 'You already reviewed this seller for this order.';
    else if (!r.any_delivered) reason = 'You can review this seller once your item is delivered.';
    else if (now - new Date(r.delivered_at).getTime() > pol.review_window_days * 864e5) reason = `The ${pol.review_window_days}-day review window has closed.`;
    return { seller_id: r.seller_id, seller_name: r.seller_name, can_review: !reason, reason, review_id: r.review_id };
  });
}

export async function createReview(deps, buyer, { order_id, seller_id, rating, comment }) {
  const { db, policies } = deps;
  const pol = await policies.all();
  const { rows: own } = await db.query('SELECT 1 FROM orders WHERE id = $1 AND buyer_id = $2', [order_id, buyer.id]);
  if (!own.length) throw forbidden('Only the buyer on this order can review its sellers.');
  const elig = (await reviewEligibility(deps, buyer.id, order_id)).find((e) => e.seller_id === seller_id);
  if (!elig) throw badRequest('That seller is not part of this order.');
  if (elig.review_id) throw conflict(elig.reason);
  if (!elig.can_review) throw policyViolation(elig.reason, 'review_window_days');
  if (comment.trim().length < pol.review_min_length) throw policyViolation(`Reviews need at least ${pol.review_min_length} characters.`, 'review_min_length');
  const { rows } = await db.query(
    `INSERT INTO reviews (order_id, seller_id, buyer_id, rating, comment) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
    [order_id, seller_id, buyer.id, rating, comment.trim()]);
  const { rows: s } = await db.query('SELECT user_id FROM seller_profiles WHERE id = $1', [seller_id]);
  await notify(db, s[0].user_id, { type: 'review', title: `New ${rating}-star review from ${buyer.display_name}`, body: comment.slice(0, 140), link: '#/sell/reviews' });
  return rows[0];
}

export async function sellerReviews({ db }, sellerId, { limit = 20, offset = 0 } = {}) {
  const { rows } = await db.query(
    `SELECT r.id, r.rating, r.comment, r.seller_reply, r.created_at, u.display_name AS buyer_name,
            (SELECT string_agg(DISTINCT oi.artist_snapshot || ' – ' || oi.title_snapshot, ', ') FROM order_items oi WHERE oi.order_id = r.order_id AND oi.seller_id = r.seller_id) AS items
     FROM reviews r JOIN users u ON u.id = r.buyer_id
     WHERE r.seller_id = $1 AND NOT r.is_hidden ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`, [sellerId, limit, offset]);
  return rows;
}

export async function replyToReview({ db }, seller, reviewId, reply) {
  const { rows } = await db.query('SELECT * FROM reviews WHERE id = $1', [reviewId]);
  const r = rows[0];
  if (!r) throw notFound('Review');
  if (r.seller_id !== seller.seller_id) throw forbidden('You can only reply to reviews of your shop.');
  if (r.seller_reply) throw conflict('You already replied to this review.');
  await db.query('UPDATE reviews SET seller_reply = $1 WHERE id = $2', [reply.trim(), reviewId]);
  await notify(db, r.buyer_id, { type: 'review_reply', title: `${seller.shop_name} replied to your review`, body: reply.slice(0, 140), link: `#/seller/${r.seller_id}` });
}

// ── Want list ───────────────────────────────────────────────────────────────

export async function listWants({ db }, userId) {
  const { rows } = await db.query(
    `SELECT w.*, (SELECT count(*)::int FROM products p WHERE p.status = 'active' AND p.quantity > 0
        AND p.search @@ to_tsquery('simple', regexp_replace(trim(regexp_replace(lower(w.query), '[^[:alnum:]]+', ' ', 'g')), ' +', ':* & ', 'g') || ':*')
        AND (w.format IS NULL OR p.format = w.format)
        AND (w.max_price_cents IS NULL OR p.price_cents <= w.max_price_cents)) AS matches
     FROM want_list w WHERE w.user_id = $1 ORDER BY w.created_at DESC`, [userId]);
  return rows;
}

export async function addWant({ db }, userId, { query, format, max_price_cents }) {
  if (!/[\p{L}\p{N}]/u.test(query)) throw badRequest('Want list searches need at least one letter or number.');
  const { rows: c } = await db.query('SELECT count(*)::int AS n FROM want_list WHERE user_id = $1', [userId]);
  if (c[0].n >= 25) throw badRequest('Your want list can hold 25 searches. Remove one to add another.');
  const { rows } = await db.query(
    'INSERT INTO want_list (user_id, query, format, max_price_cents) VALUES ($1,$2,$3,$4) RETURNING *',
    [userId, query.trim(), format || null, max_price_cents ?? null]);
  return rows[0];
}

export async function deleteWant({ db }, userId, id) {
  const { rows } = await db.query('DELETE FROM want_list WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
  if (!rows.length) throw notFound('Want list entry');
}
