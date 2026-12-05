import request from 'supertest';
import { createDb } from '../server/db/index.js';
import { migrate } from '../server/db/migrate.js';
import { seed } from '../server/seed/seed.js';
import { createDeps } from '../server/core/deps.js';
import { createApp } from '../server/app.js';

/** Fresh in-memory database with demo data, plus an Express app and helpers. */
export async function setup({ musicbrainz } = {}) {
  const db = await createDb({ memory: true });
  await migrate(db);
  await seed(db);
  const deps = createDeps(db, { jwtSecret: 'test-secret', policyCacheMs: 0, musicbrainz: true }, {
    onError: (e) => console.error(e),
    musicbrainz: musicbrainz ?? (async () => ({ query: 'x', candidates: [] })),
  });
  const app = createApp(deps, { serveStatic: false, logRequests: false });
  const login = async (email, password = 'Demo1234') => {
    const res = await request(app).post('/api/auth/login').send({ email, password });
    if (res.status !== 200) throw new Error(`login failed for ${email}: ${res.status}`);
    return res.body.token;
  };
  const as = (token) => ({
    get: (u) => request(app).get(u).set('Authorization', `Bearer ${token}`),
    post: (u, b = {}) => request(app).post(u).set('Authorization', `Bearer ${token}`).send(b),
    put: (u, b = {}) => request(app).put(u).set('Authorization', `Bearer ${token}`).send(b),
    patch: (u, b = {}) => request(app).patch(u).set('Authorization', `Bearer ${token}`).send(b),
    delete: (u, b) => request(app).delete(u).set('Authorization', `Bearer ${token}`).send(b),
  });
  return { db, deps, app, login, as, request: () => request(app) };
}

export const CARD_OK = { number: '4242424242424242', exp_month: 12, exp_year: new Date().getFullYear() + 2, cvc: '123' };
export const card = (number) => ({ ...CARD_OK, number });

/** A live listing that the given buyer can purchase, from a seller other than `excludeSellerId`. */
export async function buyableProduct(db, { minQty = 1, excludeSellerId = 0 } = {}) {
  const { rows } = await db.query(
    `SELECT p.* FROM products p JOIN seller_profiles s ON s.id = p.seller_id WHERE p.status = 'active' AND p.quantity >= $1 AND p.seller_id <> $2 ORDER BY p.id LIMIT 1`,
    [minQty, excludeSellerId]);
  return rows[0];
}
