// Accounts: registration, sign-in (local + Firebase), profiles, addresses, seller profiles.
import { hashPassword, verifyPassword } from '../auth.js';
import { conflict, unauthorized, forbidden, notFound, badRequest } from '../http.js';

export const publicUser = (u) => u && ({
  id: u.id, email: u.email, display_name: u.display_name, role: u.role, status: u.status,
  created_at: u.created_at, seller_id: u.seller_id ?? null, shop_name: u.shop_name ?? null,
});

export async function loadUser(db, id) {
  const { rows } = await db.query(
    `SELECT u.*, s.id AS seller_id, s.shop_name FROM users u
     LEFT JOIN seller_profiles s ON s.user_id = u.id WHERE u.id = $1`, [id]);
  return rows[0] || null;
}

export async function register(deps, { email, password, display_name }) {
  const { db, tokens } = deps;
  const exists = await db.query('SELECT 1 FROM users WHERE lower(email) = lower($1)', [email]);
  if (exists.rows.length) throw conflict('An account with that email already exists. Sign in instead.');
  const hash = await hashPassword(password);
  const { rows } = await db.query(
    `INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3) RETURNING id`,
    [email.trim(), hash, display_name.trim()]);
  const user = await loadUser(db, rows[0].id);
  return { token: await tokens.sign(user), user: publicUser(user) };
}

// Simple per-email lockout to slow password guessing (in-memory; per process).
const attempts = new Map();
const LOCK_AFTER = 5, LOCK_MS = 5 * 60 * 1000;

export async function login(deps, { email, password }) {
  const { db, tokens } = deps;
  const key = email.toLowerCase();
  const a = attempts.get(key);
  if (a && a.count >= LOCK_AFTER && Date.now() - a.at < LOCK_MS) {
    throw unauthorized('Too many failed sign-in attempts. Wait 5 minutes and try again.');
  }
  const { rows } = await db.query('SELECT * FROM users WHERE lower(email) = lower($1)', [email]);
  const u = rows[0];
  const ok = u && (await verifyPassword(password, u.password_hash));
  if (!ok) {
    attempts.set(key, { count: (a && Date.now() - a.at < LOCK_MS ? a.count : 0) + 1, at: Date.now() });
    throw unauthorized('Email or password is incorrect.');
  }
  attempts.delete(key);
  if (u.status === 'suspended') throw forbidden(`This account is suspended: ${u.suspended_reason || 'contact support'}.`);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  const user = await loadUser(db, u.id);
  return { token: await tokens.sign(user), user: publicUser(user) };
}

/** Exchange a verified Firebase ID token for a SoundStop session; provisions the user on first sign-in. */
export async function firebaseLogin(deps, { idToken, display_name }) {
  const { db, tokens, firebase } = deps;
  if (!firebase) throw badRequest('Firebase sign-in is not configured on this server.');
  let fb;
  try { fb = await firebase(idToken); } catch { throw unauthorized('Firebase could not verify that sign-in. Try again.'); }
  let { rows } = await db.query('SELECT * FROM users WHERE firebase_uid = $1', [fb.uid]);
  let u = rows[0];
  if (!u && fb.email) {
    // Link to an existing local account with the same verified email.
    ({ rows } = await db.query('SELECT * FROM users WHERE lower(email) = lower($1)', [fb.email]));
    if (rows[0] && fb.emailVerified) {
      await db.query('UPDATE users SET firebase_uid = $1 WHERE id = $2', [fb.uid, rows[0].id]);
      u = rows[0];
    } else if (rows[0]) {
      throw conflict('An account with this email exists. Verify your email with Firebase or sign in with your password.');
    }
  }
  if (!u) {
    ({ rows } = await db.query(
      `INSERT INTO users (email, firebase_uid, display_name) VALUES ($1,$2,$3) RETURNING *`,
      [fb.email || `${fb.uid}@firebase.local`, fb.uid, (display_name || fb.name || fb.email?.split('@')[0] || 'Record collector').slice(0, 60)]));
    u = rows[0];
  }
  if (u.status === 'suspended') throw forbidden(`This account is suspended: ${u.suspended_reason || 'contact support'}.`);
  await db.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
  const user = await loadUser(db, u.id);
  return { token: await tokens.sign(user), user: publicUser(user) };
}

export async function updateProfile({ db }, userId, { display_name }) {
  await db.query('UPDATE users SET display_name = $1 WHERE id = $2', [display_name.trim(), userId]);
  return publicUser(await loadUser(db, userId));
}

// ── Addresses ───────────────────────────────────────────────────────────────
export async function listAddresses({ db }, userId) {
  const { rows } = await db.query('SELECT * FROM addresses WHERE user_id = $1 ORDER BY is_default DESC, id', [userId]);
  return rows;
}

export async function addAddress({ db }, userId, a) {
  return db.tx(async (tx) => {
    const { rows: existing } = await tx.query('SELECT count(*)::int AS n FROM addresses WHERE user_id = $1', [userId]);
    if (existing[0].n >= 10) throw badRequest('You can save up to 10 addresses.');
    const makeDefault = a.is_default || existing[0].n === 0;
    if (makeDefault) await tx.query('UPDATE addresses SET is_default = false WHERE user_id = $1', [userId]);
    const { rows } = await tx.query(
      `INSERT INTO addresses (user_id, full_name, line1, line2, city, state, postal_code, is_default)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [userId, a.full_name, a.line1, a.line2 || null, a.city, a.state.toUpperCase(), a.postal_code, makeDefault]);
    return rows[0];
  });
}

export async function deleteAddress({ db }, userId, id) {
  const { rows } = await db.query('DELETE FROM addresses WHERE id = $1 AND user_id = $2 RETURNING is_default', [id, userId]);
  if (!rows.length) throw notFound('Address');
  if (rows[0].is_default) {
    await db.query(`UPDATE addresses SET is_default = true WHERE id = (SELECT id FROM addresses WHERE user_id = $1 ORDER BY id LIMIT 1)`, [userId]);
  }
}

// ── Seller profiles ─────────────────────────────────────────────────────────
export async function becomeSeller(deps, user, { shop_name, bio, ships_from_state, handling_days }) {
  const { db, tokens } = deps;
  if (user.seller_id) throw conflict('You already have a seller profile.');
  const taken = await db.query('SELECT 1 FROM seller_profiles WHERE lower(shop_name) = lower($1)', [shop_name]);
  if (taken.rows.length) throw conflict('That shop name is taken. Try another.');
  await db.tx(async (tx) => {
    await tx.query(
      `INSERT INTO seller_profiles (user_id, shop_name, bio, ships_from_state, handling_days) VALUES ($1,$2,$3,$4,$5)`,
      [user.id, shop_name.trim(), bio || null, ships_from_state.toUpperCase(), handling_days ?? 2]);
    if (user.role === 'buyer') await tx.query(`UPDATE users SET role = 'seller' WHERE id = $1`, [user.id]);
  });
  const fresh = await loadUser(db, user.id);
  return { token: await tokens.sign(fresh), user: publicUser(fresh) };
}

export async function updateSeller({ db }, sellerId, patch) {
  const fields = [];
  const vals = [];
  for (const k of ['bio', 'ships_from_state', 'handling_days']) {
    if (patch[k] !== undefined) { vals.push(k === 'ships_from_state' ? patch[k].toUpperCase() : patch[k]); fields.push(`${k} = $${vals.length}`); }
  }
  if (!fields.length) throw badRequest('Nothing to update.');
  vals.push(sellerId);
  await db.query(`UPDATE seller_profiles SET ${fields.join(', ')} WHERE id = $${vals.length}`, vals);
}

export async function getSellerPublic({ db }, sellerId) {
  const { rows } = await db.query(
    `SELECT s.id, s.shop_name, s.bio, s.ships_from_state, s.handling_days, s.verified, s.created_at,
            u.status AS user_status,
            (SELECT round(avg(rating)::numeric, 2)::float FROM reviews r WHERE r.seller_id = s.id AND NOT r.is_hidden) AS rating_avg,
            (SELECT count(*)::int FROM reviews r WHERE r.seller_id = s.id AND NOT r.is_hidden) AS rating_count,
            (SELECT coalesce(sum(quantity), 0)::int FROM order_items oi WHERE oi.seller_id = s.id AND oi.status = 'delivered') AS sales_count,
            (SELECT count(*)::int FROM products p WHERE p.seller_id = s.id AND p.status = 'active') AS active_listings
     FROM seller_profiles s JOIN users u ON u.id = s.user_id WHERE s.id = $1`, [sellerId]);
  const s = rows[0];
  if (!s || s.user_status !== 'active') throw notFound('Seller');
  delete s.user_status;
  const { rows: dist } = await db.query(
    `SELECT rating, count(*)::int AS n FROM reviews WHERE seller_id = $1 AND NOT is_hidden GROUP BY rating`, [sellerId]);
  s.rating_distribution = Object.fromEntries([5, 4, 3, 2, 1].map((r) => [r, dist.find((d) => d.rating === r)?.n || 0]));
  return s;
}
