// Express host for the framework-agnostic API.
import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { createApi } from './core/api.js';

const here = dirname(fileURLToPath(import.meta.url));

export function createApp(deps, { serveStatic = true, logRequests = true } = {}) {
  const app = express();
  const api = createApi(deps);
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (a small, dependency-free subset of helmet).
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: https://coverartarchive.org https://*.archive.org; " +
      "script-src 'self' https://www.gstatic.com; connect-src 'self' https://*.googleapis.com https://*.firebaseapp.com; " +
      "style-src 'self' 'unsafe-inline'; font-src 'self'; frame-src https://*.firebaseapp.com; frame-ancestors 'none'");
    next();
  });

  if (logRequests) {
    app.use('/api', (req, res, next) => {
      const t = Date.now();
      res.on('finish', () => console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - t}ms`));
      next();
    });
  }

  // CORS for API clients such as Postman or a separately hosted front end.
  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, Stripe-Signature');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  // Stripe needs the exact raw body to verify signatures.
  app.use('/api/webhooks/stripe', express.raw({ type: '*/*', limit: '1mb' }));
  app.use('/api', express.json({ limit: '200kb' }));
  app.use('/api', (err, req, res, next) => {
    if (err?.type === 'entity.parse.failed') return res.status(400).json({ success: false, error: { code: 'invalid_json', message: 'Request body is not valid JSON.' } });
    next(err);
  });

  app.all(/^\/api(\/.*)?$/, async (req, res) => {
    const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : undefined;
    const out = await api.handle({
      method: req.method,
      path: req.path,
      query: req.query,
      body: raw ? undefined : req.body,
      rawBody: raw,
      headers: req.headers,
    });
    for (const [k, v] of Object.entries(out.headers || {})) res.setHeader(k, v);
    if (out.status === 204 || out.body == null) return res.status(out.status).end();
    res.status(out.status).json(out.body);
  });

  if (serveStatic) {
    app.use(express.static(join(here, '..', 'public'), { maxAge: '1h', index: 'index.html' }));
    app.get(/^(?!\/api).*/, (req, res) => res.sendFile(join(here, '..', 'public', 'index.html')));
  }
  return app;
}
