// Server configuration from environment variables (see .env.example).
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';

// Minimal .env loader so no extra dependency is needed.
const envPath = resolve(process.cwd(), '.env');
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const env = process.env;
const port = Number(env.PORT || 5000);

if (!env.JWT_SECRET && env.NODE_ENV === 'production') {
  throw new Error('JWT_SECRET must be set in production.');
}

export const config = {
  port,
  publicUrl: env.PUBLIC_URL || `http://localhost:${port}`,
  databaseUrl: env.DATABASE_URL || null,
  dataDir: env.PGLITE_DIR || resolve(process.cwd(), 'data/pglite'),
  jwtSecret: env.JWT_SECRET || 'dev-only-' + randomBytes(16).toString('hex'),
  jwtTtl: env.JWT_TTL || '7d',
  stripeSecretKey: env.STRIPE_SECRET_KEY || null,
  stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET || null,
  firebaseProjectId: env.FIREBASE_PROJECT_ID || null,
  firebaseWeb: env.FIREBASE_API_KEY && env.FIREBASE_PROJECT_ID
    ? { apiKey: env.FIREBASE_API_KEY, authDomain: env.FIREBASE_AUTH_DOMAIN || `${env.FIREBASE_PROJECT_ID}.firebaseapp.com`, projectId: env.FIREBASE_PROJECT_ID }
    : null,
  musicbrainz: env.MUSICBRAINZ_LOOKUP !== 'off',
  mbUserAgent: env.MB_USER_AGENT || 'SoundStop/1.0 (software engineering class project)',
  jobsIntervalMs: Number(env.JOBS_INTERVAL_MS || 30000),
  autoSeed: env.AUTO_SEED !== 'false',
};
