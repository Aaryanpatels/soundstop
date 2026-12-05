// SoundStop server entry point.
import { config } from './config.js';
import { createDb } from './db/index.js';
import { migrate } from './db/migrate.js';
import { createDeps } from './core/deps.js';
import { createApp } from './app.js';
import { runJobs } from './core/jobs.js';
import { seedIfEmpty } from './seed/seed.js';

const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
await migrate(db, { log: (m) => console.log(`[db] ${m}`) });
if (config.autoSeed) {
  const seeded = await seedIfEmpty(db, { log: (m) => console.log(`[seed] ${m}`) });
  if (seeded) console.log('[seed] demo data loaded');
}

const deps = createDeps(db, config);
const app = createApp(deps);

const timer = setInterval(() => {
  runJobs(deps).then((r) => {
    if (r.expired || r.delivered || r.pruned) console.log('[jobs]', r);
  }).catch((e) => console.error('[jobs]', e));
}, config.jobsIntervalMs);

const server = app.listen(config.port, () => {
  console.log(`\n  SoundStop is running at ${config.publicUrl}`);
  console.log(`  Database: ${db.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : `embedded PostgreSQL (PGlite) in ${config.dataDir}`}`);
  console.log(`  Payments: ${deps.stripe ? 'Stripe test mode' : 'simulated card processor'} · Sign-in: ${deps.firebase ? 'Firebase + email' : 'email and password'}\n`);
});

const shutdown = async () => {
  clearInterval(timer);
  server.close();
  await db.close().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
