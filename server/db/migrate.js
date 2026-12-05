// Isomorphic migration runner. Works with any adapter that exposes
// query(text, params) and exec(sqlScript).
import m001 from './migrations/001_init.js';

export const MIGRATIONS = [{ name: '001_init', sql: m001 }];

export async function migrate(db, { log = () => {} } = {}) {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const { rows } = await db.query('SELECT name FROM schema_migrations');
  const applied = new Set(rows.map((r) => r.name));
  let count = 0;
  for (const m of MIGRATIONS) {
    if (applied.has(m.name)) continue;
    await db.tx(async (tx) => {
      await tx.exec(m.sql);
      await tx.query('INSERT INTO schema_migrations (name) VALUES ($1)', [m.name]);
    });
    log(`applied migration ${m.name}`);
    count++;
  }
  return count;
}
