// npm run seed   -> load demo data if the database is empty
// npm run reset  -> wipe everything and load fresh demo data
import { config } from '../config.js';
import { createDb } from '../db/index.js';
import { migrate } from '../db/migrate.js';
import { seed, seedIfEmpty } from '../seed/seed.js';

const reset = process.argv.includes('--reset');
const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
if (reset) {
  await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  console.log('[db] schema dropped');
}
await migrate(db, { log: (m) => console.log(`[db] ${m}`) });
const t = Date.now();
if (reset) await seed(db, { log: (m) => console.log(`[seed] ${m}`) });
else if (!(await seedIfEmpty(db, { log: (m) => console.log(`[seed] ${m}`) }))) console.log('[seed] database already has data; use npm run reset to start over');
console.log(`[seed] done in ${Date.now() - t}ms`);
await db.close();
