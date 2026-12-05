// Node-side database factory.
//  - DATABASE_URL set  -> PostgreSQL via node-postgres (Docker Compose setup)
//  - otherwise         -> embedded PostgreSQL (PGlite) stored in ./data/pglite,
//                         so `npm start` works with zero installs.
import { pgliteAdapter, pgPoolAdapter } from './adapters.js';

export async function createDb({ url, dataDir, memory = false } = {}) {
  if (url) {
    const pg = (await import('pg')).default;
    // Return INT8 (COUNT, SUM) as JS numbers; values here stay far below 2^53.
    pg.types.setTypeParser(20, (v) => Number(v));
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    return pgPoolAdapter(pool);
  }
  const { PGlite } = await import('@electric-sql/pglite');
  if (!memory) (await import('node:fs')).mkdirSync(dataDir, { recursive: true });
  const pg = memory ? new PGlite() : new PGlite(dataDir);
  await pg.waitReady;
  return pgliteAdapter(pg);
}
