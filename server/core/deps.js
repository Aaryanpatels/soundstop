// Builds the dependency bag shared by all services. Isomorphic.
import { createTokenService, createFirebaseVerifier } from './auth.js';
import { createPolicyStore } from './policies.js';
import { createStripe } from './services/payments.js';
import { createMusicBrainz } from './services/musicbrainz.js';

export function createDeps(db, config, overrides = {}) {
  return {
    db,
    config,
    tokens: createTokenService(config.jwtSecret, config.jwtTtl || '7d'),
    policies: createPolicyStore(db, { ttlMs: config.policyCacheMs ?? 5000 }),
    firebase: config.firebaseProjectId ? createFirebaseVerifier(config.firebaseProjectId) : null,
    stripe: config.stripeSecretKey ? createStripe(config.stripeSecretKey) : null,
    musicbrainz: config.musicbrainz === false ? null : createMusicBrainz({ userAgent: config.mbUserAgent }),
    onError: (err) => console.error('[api]', err),
    ...overrides,
  };
}
