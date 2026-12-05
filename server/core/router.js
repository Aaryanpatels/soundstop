// A tiny framework-agnostic router. The same route table is mounted on Express
// (server) and on a fetch() shim (in-browser preview), so business logic never
// depends on a specific HTTP framework.
import { HttpError, notFound } from './http.js';

export class Router {
  constructor() { this.routes = []; }

  add(method, pattern, ...handlers) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/\/:(\w+)/g, (_, k) => { keys.push(k); return '/([^/]+)'; }) + '/?$');
    this.routes.push({ method, pattern, re, keys, handlers });
    return this;
  }
  get(p, ...h)    { return this.add('GET', p, ...h); }
  post(p, ...h)   { return this.add('POST', p, ...h); }
  put(p, ...h)    { return this.add('PUT', p, ...h); }
  patch(p, ...h)  { return this.add('PATCH', p, ...h); }
  delete(p, ...h) { return this.add('DELETE', p, ...h); }

  match(method, path) {
    let pathMatched = false;
    for (const r of this.routes) {
      const m = r.re.exec(path);
      if (!m) continue;
      pathMatched = true;
      if (r.method !== method) continue;
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
    return { route: null, pathMatched };
  }

  /**
   * Run a request through the matching route.
   * ctx: { method, path, query, body, headers, rawBody } plus anything the host adds.
   * Returns { status, body, headers }.
   */
  async handle(ctx, { before = [], onError } = {}) {
    try {
      const { route, params, pathMatched } = this.match(ctx.method, ctx.path);
      if (!route) {
        if (pathMatched) throw new HttpError(405, 'method_not_allowed', `${ctx.method} is not supported here.`);
        throw notFound('Endpoint');
      }
      ctx.params = params;
      for (const fn of [...before, ...route.handlers]) {
        const out = await fn(ctx);
        if (out !== undefined) {
          if (out && out.__reply) return { status: out.status, body: out.body, headers: out.headers || {} };
          return { status: 200, body: out, headers: {} };
        }
      }
      return { status: 204, body: null, headers: {} };
    } catch (err) {
      if (err instanceof HttpError) {
        return {
          status: err.status,
          body: { success: false, error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } },
          headers: {},
        };
      }
      // zod validation errors
      if (err && err.name === 'ZodError') {
        const details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
        return { status: 400, body: { success: false, error: { code: 'invalid_input', message: details[0]?.message ? `${details[0].field ? details[0].field + ': ' : ''}${details[0].message}` : 'Invalid input.', details } }, headers: {} };
      }
      onError?.(err, ctx);
      return { status: 500, body: { success: false, error: { code: 'internal', message: 'Something went wrong on our side. Try again in a moment.' } }, headers: {} };
    }
  }
}
