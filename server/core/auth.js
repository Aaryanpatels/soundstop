// Authentication primitives built only on Web Crypto + jose, so they run in
// Node 20+ and in the browser preview alike.
import { SignJWT, jwtVerify, createRemoteJWKSet } from 'jose';

const enc = new TextEncoder();
const ITERATIONS = 120_000;
const toB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** PBKDF2-SHA256 password hash: pbkdf2$<iterations>$<salt>$<hash> */
export async function hashPassword(password, iterations = ITERATIONS) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, iterations);
  return `pbkdf2$${iterations}$${toB64(salt)}$${toB64(hash)}`;
}

export async function verifyPassword(password, stored) {
  if (!stored || !stored.startsWith('pbkdf2$')) return false;
  const [, it, saltB64, hashB64] = stored.split('$');
  const hash = new Uint8Array(await derive(password, fromB64(saltB64), Number(it)));
  const expected = fromB64(hashB64);
  if (hash.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i++) diff |= hash[i] ^ expected[i]; // constant time
  return diff === 0;
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
}

export function createTokenService(secret, ttl = '7d') {
  const key = enc.encode(secret);
  return {
    sign: (user) =>
      new SignJWT({ role: user.role, name: user.display_name })
        .setProtectedHeader({ alg: 'HS256' })
        .setSubject(String(user.id))
        .setIssuedAt()
        .setIssuer('soundstop')
        .setExpirationTime(ttl)
        .sign(key),
    verify: async (token) => {
      const { payload } = await jwtVerify(token, key, { issuer: 'soundstop' });
      return payload;
    },
  };
}

/**
 * Firebase Authentication ID-token verification (third-party identity provider).
 * Enabled when FIREBASE_PROJECT_ID is configured. Verifies the RS256 signature
 * against Google's published keys, plus issuer/audience/expiry, per
 * https://firebase.google.com/docs/auth/admin/verify-id-tokens
 */
export function createFirebaseVerifier(projectId) {
  if (!projectId) return null;
  const jwks = createRemoteJWKSet(new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'));
  return async (idToken) => {
    const { payload } = await jwtVerify(idToken, jwks, {
      issuer: `https://securetoken.google.com/${projectId}`,
      audience: projectId,
    });
    if (!payload.sub) throw new Error('Firebase token has no subject');
    return { uid: payload.sub, email: payload.email, name: payload.name, emailVerified: payload.email_verified };
  };
}
